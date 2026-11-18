# Getting your voice into the service

The service needs exactly two files before it will accept a cover job:

| File | What it is |
| --- | --- |
| `spectra.pth` | the trained RVC model (`G_*.pth` from the training run) |
| `spectra.index` | the retrieval index built from the same run (`added_*.index`) |

They are referenced as `AUDIO_VOICE_MODEL` and `AUDIO_VOICE_INDEX`. Until both
exist and load, `POST /jobs` answers `503` rather than queueing work that cannot
finish.

## How much audio

RVC works from pretrained weights, so it learns a voice from far less than a
from-scratch model would — but not from one voice note.

| Situation | Result |
| --- | --- |
| ~2-3 min | a shaky model: recognisable timbre, unstable pitch on sustained notes |
| 10-15 min, clean | the reliable target; this is what the project's own guidance assumes |
| 20 min+ | diminishing returns; quality of the audio matters more than quantity |

The 2:34 already uploaded is **speech**, and it is 3-6x short of the target. It
is useful for proving the machinery and for a rough first model, nothing more.

## Recording

The model can only sing what is in the recordings. Talk-trained models do sing,
but they smear on held notes.

1. **Sing, don't talk.** Different songs, different keys — low chest voice, high
   mixed voice, something fast, something sustained. A single song sung twice is
   a narrow dataset.
2. **No backing music, no reverb, no effects.** A capella into the phone. Music
   in the recording gets learned as part of the voice.
3. **Quiet room.** A duvet or wardrobe absorbs reflections better than an empty
   room. Keep the phone 20-30 cm away and the distance constant.
4. **Watch the level.** The uploaded clip peaked at 1.259 with 0.03% of samples
   pinned; not fatal, but clipping cannot be undone. Sit a little further back
   or lower the input until the meter peaks around -6 dB.
5. **Short takes, many of them.** 30-60 s clips, sent as separate files. Several
   takes beat one continuous 15-minute performance, and one bad take is easier
   to discard.
6. **Include some speech too** — 1-2 min of normal talking helps the model
   handle consonants between sung phrases.

Send the files however is easiest; they land in `data/audio/voice/raw/`, which
git never sees. I will measure them (level, clipping, silence, pitch range)
before anything is trained.

## Training

Training needs a GPU, so it happens on a free hosted runtime, not on this
one-core VPS. As of 2026, Google Colab's free tier restricts the RVC WebUI
notebook; the route that still works is the command-line notebook on Kaggle,
which gives 30 free GPU hours a week.

1. Open <https://github.com/juksentang/RVC-Retrieval-based-Voice-Conversion-Colab>
   and pick **`RVC_CLI.ipynb` → Open in Kaggle**.
2. Upload your recordings as a zip when the notebook asks for a dataset.
3. Answer its prompts with:

   | Setting | Value | Why |
   | --- | --- | --- |
   | target sample rate | `40k` | matches the Space's output; 48k buys nothing here |
   | version | `v2` | current default, better with small datasets |
   | pitch guidance | **on** | required for singing; off gives a speaking voice |
   | pitch algorithm | `rmvpe` | the project's recommendation for quality |
   | epochs | 100-150 | the default of 20 is aimed at noisy data; watch `loss/g/total` and stop when it stops falling |
   | batch size | as high as VRAM allows | the notebook lowers it if you run out |

4. When it finishes, download `G_*.pth` **and** `added_*.index`. Both are needed —
   the index is what keeps the timbre from drifting between notes.

Expect roughly 40-90 minutes of GPU time for 15 minutes of clean audio.

## After the run

Send me the two files and the training log's final loss line. Then:

```bash
AUDIO_VOICE_MODEL=/home/ubuntu/voices/spectra.pth
AUDIO_VOICE_INDEX=/home/ubuntu/voices/spectra.index
```

and the first real cover runs end to end:

| Stage | Measured on this VPS |
| --- | --- |
| normalise | under a second |
| Demucs separation | ~68 s per 12 s of audio, so ~17 min for a 3-minute song |
| voice conversion (Space) | ~15 s per 12 s of audio, when GPU quota is available |
| mix + mp3 | about a second |

## The Hugging Face token

The Space runs on ZeroGPU, and anonymous calls get a small shared allowance that
is already spent — further anonymous runs fail with *"You have exceeded your
ZeroGPU runs limit"*. A free account token raises that quota:

```bash
AUDIO_HF_TOKEN=hf_...
```

The service passes it to `gradio_client` as `HF_TOKEN`. Even with a token, treat
conversion as best-effort: retries back off, and a quota refusal fails
immediately instead of burning attempts.
