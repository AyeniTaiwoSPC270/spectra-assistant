import { Component, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";

const EXPRESSION = {
  neutral: null,
  happy: "happy",
  sad: "sad",
  angry: "angry",
  surprised: "surprised",
  thinking: "relaxed",
};
const EXPRESSION_KEYS = ["happy", "sad", "angry", "surprised", "relaxed"];
const IDLE_GAZE_SECONDS = 5;

/* One parse per source: remounting the page reuses the scene instead of downloading 19 MB again. */
const modelCache = new Map();

function loadVrm(src, onProgress) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  return new Promise((resolve, reject) => {
    loader.load(
      src,
      (gltf) => {
        const vrm = gltf.userData.vrm;
        if (!vrm) {
          reject(new Error("That file is not a VRM model."));
          return;
        }
        VRMUtils.removeUnnecessaryVertices(gltf.scene);
        VRMUtils.removeUnnecessaryJoints(gltf.scene);
        resolve({ gltf, vrm });
      },
      (event) => {
        if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
      },
      () => reject(new Error("The model could not be downloaded.")),
    );
  });
}

function useVrm(src) {
  const [state, setState] = useState({ status: "loading", progress: 0, model: null });
  useEffect(() => {
    let active = true;
    const cached = modelCache.get(src);
    if (cached) {
      cached.then(
        (model) => active && setState({ status: "ready", progress: 1, model }),
        () => active && setState({ status: "error", progress: 0, model: null }),
      );
      return () => {
        active = false;
      };
    }
    const promise = loadVrm(src, (progress) => {
      if (active) setState((current) => (current.status === "loading" ? { ...current, progress } : current));
    });
    modelCache.set(src, promise);
    promise.then(
      (model) => active && setState({ status: "ready", progress: 1, model }),
      () => {
        modelCache.delete(src);
        if (active) setState({ status: "error", progress: 0, model: null });
      },
    );
    return () => {
      active = false;
    };
  }, [src]);
  return state;
}

class AvatarErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function VRMModel({ gltf, vrm, emotion, audioElement, audioContext, reaction }) {
  const analyser = useMemo(() => ({ current: null, samples: null, level: 0 }), []);
  const lookTarget = useMemo(() => new THREE.Object3D(), []);
  const gaze = useRef({ pointer: [0, 0], movedAt: 0, reaction, nodAt: null });

  useEffect(() => {
    if (vrm.lookAt) vrm.lookAt.target = lookTarget;
    return () => {
      if (vrm.lookAt) vrm.lookAt.target = null;
    };
  }, [vrm, lookTarget]);

  /* The mouth follows the sound itself, so the audio graph is only built once the
   * context is running: a suspended one would swallow the voice as well as the data. */
  useEffect(() => {
    if (!audioElement || !audioContext) return undefined;
    const connect = () => {
      if (analyser.current) return;
      try {
        const source = audioContext.createMediaElementSource(audioElement);
        const node = audioContext.createAnalyser();
        node.fftSize = 256;
        node.smoothingTimeConstant = 0.6;
        source.connect(node);
        node.connect(audioContext.destination);
        analyser.current = node;
        analyser.samples = new Uint8Array(node.fftSize);
      } catch {
        analyser.current = null;
      }
    };
    const attach = () => {
      if (analyser.current) return;
      if (audioContext.state === "running") connect();
      else audioContext.resume().then(() => audioContext.state === "running" && connect()).catch(() => {});
    };
    attach();
    audioElement.addEventListener("play", attach);
    return () => audioElement.removeEventListener("play", attach);
  }, [audioElement, audioContext, analyser]);

  useFrame((state, delta) => {
    vrm.update(delta);
    const clock = state.clock.elapsedTime;
    const humanoid = vrm.humanoid;
    const manager = vrm.expressionManager;
    const track = gaze.current;

    if (track.pointer[0] !== state.pointer.x || track.pointer[1] !== state.pointer.y) {
      track.pointer = [state.pointer.x, state.pointer.y];
      track.movedAt = clock;
    }
    if (track.reaction !== reaction) {
      track.reaction = reaction;
      track.nodAt = clock;
    }
    const idle = clock - track.movedAt > IDLE_GAZE_SECONDS;

    /* Aim the eyes at the cursor, or at the viewer once it has been still for a while. */
    const aim = state.camera.position.clone();
    if (!idle) {
      aim.lerp(
        new THREE.Vector3(state.pointer.x, state.pointer.y, 0.5)
          .unproject(state.camera)
          .sub(state.camera.position)
          .normalize()
          .multiplyScalar(2)
          .add(state.camera.position),
        1,
      );
    } else {
      aim.y += 0.1;
    }
    lookTarget.position.lerp(aim, 1 - Math.pow(0.0015, delta));

    if (humanoid) {
      /* Normalized bones are identity at the humanoid rest (T) pose, so these are offsets from it. */
      const pose = (name, x, y, z) => {
        const node = humanoid.getNormalizedBoneNode(name);
        if (node) node.rotation.set(x, y, z);
      };
      const breathe = Math.sin(clock * 1.1);
      const shift = Math.sin(clock * 0.42);
      const yaw = idle ? 0 : THREE.MathUtils.clamp(state.pointer.x, -1, 1) * 0.2;
      const pitch = idle ? 0 : -THREE.MathUtils.clamp(state.pointer.y, -1, 1) * 0.12;
      let nod = 0;
      if (track.nodAt !== null) {
        const since = clock - track.nodAt;
        if (since > 0.9) track.nodAt = null;
        else nod = Math.sin((since / 0.9) * Math.PI * 2) * 0.06 * (1 - since / 0.9);
      }
      pose("hips", 0, shift * 0.02, shift * 0.015);
      pose("leftUpperArm", -0.08, 0, -1.18 + breathe * 0.02);
      pose("rightUpperArm", -0.08, 0, 1.18 - breathe * 0.02);
      pose("leftLowerArm", 0, 0, -0.22);
      pose("rightLowerArm", 0, 0, 0.22);
      pose("chest", Math.sin(clock * 1.5) * 0.012, yaw * 0.25, -shift * 0.012);
      pose("head", pitch + nod + Math.sin(clock * 0.6) * 0.015, yaw + Math.sin(clock * 0.33) * 0.05, Math.sin(clock * 0.45) * 0.015);
    }

    if (!manager) return;
    const selected = EXPRESSION[emotion?.emotion?.label] || null;
    for (const key of EXPRESSION_KEYS) if (manager.expressionMap[key]) manager.setValue(key, 0);
    if (selected && manager.expressionMap[selected])
      manager.setValue(selected, Math.max(0, Math.min(1, Number(emotion?.emotion?.intensity) || 0)));
    let mouth = 0;
    if (analyser.current && analyser.samples) {
      analyser.current.getByteTimeDomainData(analyser.samples);
      let sum = 0;
      for (const value of analyser.samples) {
        const sample = (value - 128) / 128;
        sum += sample * sample;
      }
      mouth = Math.min(1, Math.sqrt(sum / analyser.samples.length) * 4);
    }
    analyser.level = analyser.level * 0.65 + mouth * 0.35;
    if (manager.expressionMap.aa) manager.setValue("aa", Math.min(1, analyser.level * 1.5));
    if (manager.expressionMap.blink) {
      const phase = clock % 3.7;
      const blink = phase > 3.5 && phase < 3.62 ? Math.sin(((phase - 3.5) / 0.12) * Math.PI) : 0;
      manager.setValue("blink", blink);
    }
  });

  return (
    <>
      <primitive object={lookTarget} position={[0, 0.4, 2]} />
      <primitive object={gltf.scene} position={[0, -1.35, 0]} />
    </>
  );
}

function AvatarProgress({ progress }) {
  const percent = Math.round(Math.min(1, Math.max(0, progress || 0)) * 100);
  return (
    <div className="spectra-avatar-fallback avatar-loading" role="status">
      <span className="avatar-orb" aria-hidden="true" />
      <div>
        <strong>Bringing her in…</strong>
        <small>The model is 19 MB, so the first visit takes a moment. {percent}%</small>
        <div
          className="avatar-progress"
          role="progressbar"
          aria-label="Avatar model download"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
      </div>
    </div>
  );
}

/* The canvas keeps its first camera position, so the framing is moved here when the stage grows. */
function CameraFraming({ fullscreen }) {
  const { camera } = useThree();
  useEffect(() => {
    camera.position.set(0, fullscreen ? 0.05 : 0.02, fullscreen ? 1.75 : 2.3);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
  }, [camera, fullscreen]);
  return null;
}

function AvatarStage({ src, emotion, audioElement, audioContext, reaction, fullscreen }) {
  const { status, progress, model } = useVrm(src);
  const unavailable = (
    <div className="spectra-avatar-fallback" role="status">
      <span className="avatar-orb" aria-hidden="true" />
      <strong>Avatar unavailable</strong>
      <small>Chat continues in text mode while the VRM model is missing or cannot load.</small>
    </div>
  );
  if (status === "loading") return <AvatarProgress progress={progress} />;
  if (status === "error" || !model) return unavailable;
  return (
    <div className="spectra-avatar" aria-label="Spectra avatar">
      <AvatarErrorBoundary fallback={unavailable}>
        <Canvas camera={{ position: [0, 0.02, 2.3], fov: 30 }} dpr={[1, 1.5]}>
          <CameraFraming fullscreen={fullscreen} />
          <ambientLight intensity={1.1} />
          <directionalLight position={[2, 4, 3]} intensity={1.6} />
          <VRMModel
            gltf={model.gltf}
            vrm={model.vrm}
            emotion={emotion}
            audioElement={audioElement}
            audioContext={audioContext}
            reaction={reaction}
          />
        </Canvas>
      </AvatarErrorBoundary>
    </div>
  );
}

export function SpectraAvatar({
  src = import.meta.env.VITE_SPECTRA_VRM_URL,
  emotion = null,
  audioElement = null,
  audioContext = null,
  reaction = 0,
  fullscreen = false,
}) {
  if (!src)
    return (
      <div className="spectra-avatar-fallback" role="img" aria-label="3D avatar not configured">
        <span className="avatar-orb" aria-hidden="true" />
        <strong>Text companion</strong>
        <small>Provide a VRM model and set VITE_SPECTRA_VRM_URL to enable the avatar.</small>
      </div>
    );
  return (
    <AvatarStage
      src={src}
      emotion={emotion}
      audioElement={audioElement}
      audioContext={audioContext}
      reaction={reaction}
      fullscreen={fullscreen}
    />
  );
}
