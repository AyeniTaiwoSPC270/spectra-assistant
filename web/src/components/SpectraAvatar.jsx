import { Component, useEffect, useMemo } from "react";
import { Canvas, useFrame, useLoader } from "@react-three/fiber";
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

function VRMModel({ src, emotion, audioElement }) {
  const gltf = useLoader(GLTFLoader, src, (loader) => {
    loader.register((parser) => new VRMLoaderPlugin(parser));
  });
  const vrm = gltf.userData.vrm;
  const analyser = useMemo(() => ({ current: null, buffer: null }), []);

  useEffect(() => {
    if (!vrm) return undefined;
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.removeUnnecessaryJoints(gltf.scene);
    let audioContext;
    let source;
    const attachAudio = () => {
      if (!audioElement || analyser.current) return;
      try {
        audioContext = new AudioContext();
        source = audioContext.createMediaElementSource(audioElement);
        const node = audioContext.createAnalyser();
        node.fftSize = 256;
        source.connect(node);
        node.connect(audioContext.destination);
        analyser.current = node;
        analyser.buffer = new Uint8Array(node.frequencyBinCount);
      } catch {
        analyser.current = null;
      }
    };
    attachAudio();
    const resumeAudio = () => audioContext?.resume().catch(() => {});
    audioElement?.addEventListener("play", resumeAudio);
    return () => {
      audioElement?.removeEventListener("play", resumeAudio);
      source?.disconnect();
      audioContext?.close().catch(() => {});
      VRMUtils.deepDispose(gltf.scene);
    };
  }, [gltf, vrm, audioElement, analyser]);

  useFrame((state, delta) => {
    vrm?.update(delta);
    const manager = vrm?.expressionManager;
    if (!manager) return;
    const selected = EXPRESSION[emotion?.emotion?.label] || null;
    for (const key of ["happy", "sad", "angry", "surprised", "relaxed"]) manager.setValue(key, 0);
    if (selected) manager.setValue(selected, Math.max(0, Math.min(1, Number(emotion?.emotion?.intensity) || 0)));
    let mouth = 0;
    if (analyser.current && analyser.buffer) {
      analyser.current.getByteFrequencyData(analyser.buffer);
      mouth = analyser.buffer.reduce((sum, value) => sum + value, 0) / analyser.buffer.length / 255;
    }
    manager.setValue("aa", mouth);
    if (vrm.humanoid) {
      const head = vrm.humanoid.getNormalizedBoneNode("head");
      if (head) head.rotation.y = Math.sin(state.clock.elapsedTime * 0.35) * 0.035;
    }
  });

  return <primitive object={gltf.scene} position={[0, -1.1, 0]} />;
}

export function SpectraAvatar({ src = import.meta.env.VITE_SPECTRA_VRM_URL, emotion = null, audioElement = null }) {
  if (!src)
    return (
      <div className="spectra-avatar-fallback" role="img" aria-label="3D avatar not configured">
        <span className="avatar-orb" aria-hidden="true" />
        <strong>Text companion</strong>
        <small>Provide a VRM model and set VITE_SPECTRA_VRM_URL to enable the avatar.</small>
      </div>
    );
  const fallback = (
    <div className="spectra-avatar-fallback" role="status">
      <span className="avatar-orb" aria-hidden="true" />
      <strong>Avatar unavailable</strong>
      <small>Chat continues in text mode while the VRM model is missing or cannot load.</small>
    </div>
  );
  return (
    <div className="spectra-avatar" aria-label="Spectra avatar">
      <AvatarErrorBoundary fallback={fallback}>
        <Canvas camera={{ position: [0, 0.15, 2.6], fov: 34 }} dpr={[1, 1.5]}>
          <ambientLight intensity={1.1} />
          <directionalLight position={[2, 4, 3]} intensity={1.6} />
          <VRMModel src={src} emotion={emotion} audioElement={audioElement} />
        </Canvas>
      </AvatarErrorBoundary>
    </div>
  );
}
