# spectra-audio-service

A small local HTTP service that turns a song into a cover sung in Spectra's
trained voice, and (later) turns a hummed melody into generated accompaniment.

It runs on the same VPS as the bot, binds to `127.0.0.1`, has no auth, and keeps
its jobs and audio on disk.

## Why it is shaped this way

The original spec assumed three public Hugging Face Spaces (MusicGen, Demucs,
RVC) stitched in a line. Probing them on 2026-11-17 found:

| Space | State |
| --- | --- |
| `facebook/MusicGen` | endpoint declares `texts: str` + one file, but the handler iterates both, so every API call dies with `Internal Gradio error` |
| `artificialguybr/musicgen-songstarter-demo` | `CONFIG_ERROR` |
| `fffiloni/Image-to-MusicGen`, `reach-vb/musicgen-prompt-upsampling`, `r3gm/RVC_HFv2` | `PAUSED` |
| 22 of 25 Demucs Spaces | `RUNTIME_ERROR` |
| `kajise/Demucs_v4-FT_2s` | runs, but writes results outside its allowed paths, so the file download is `403 File not allowed` |
| `nakas/demucs_playground` | alive, but speaks the Gradio 3 websocket protocol the current client refuses |
| `sanchit-gandhi/musicgen-streaming` | generates anonymously (10 s of audio in 10.9 s) but returns an HLS playlist whose segments never reach the client |
| `r3gm/rvc_zero` | **alive** and usable |

So separation runs here, on CPU, and only voice conversion is delegated to a
Space. Demucs `htdemucs` on this box's single core does 12 s of audio in 68 s
(about 5.7x realtime, roughly 17 minutes for a 3-minute song), which is fine for
a job that reports back in chat.

The chain is a fork, not a sequence — the voice is converted once and mixed back
over the original instrumental, never counted twice:

```
song ─▶ ffmpeg ─▶ Demucs ─┬─▶ vocals ─▶ RVC Space ─┐
                          └─▶ instrumental ────────┴─▶ mix ─▶ mp3
```

## Endpoints

| Method | Path | Meaning |
| --- | --- | --- |
| `POST` | `/jobs` | multipart upload (`file`); returns `202` with the job |
| `GET` | `/jobs/{id}` | `queued` / `running` / `succeeded` / `failed`, plus `stage`, `error`, `result_url` |
| `GET` | `/jobs/{id}/result` | the finished mp3; `409` until the job succeeds |
| `GET` | `/healthz` | queue depth and whether a voice model is configured |

Job state lives in `<data_dir>/jobs.db`; each job's files live in
`<data_dir>/<job_id>/`.

## Running it

```bash
cd audio-service
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch==2.5.1 torchaudio==2.5.1
.venv/bin/pip install -r requirements-media.txt

cp env.example .env      # then fill in the voice paths, if you have them
set -a && . ./.env && set +a
.venv/bin/python -m audio_service
```

`ffmpeg` must be on `PATH`. Pins in `requirements-media.txt` are explained in the
file: `torchaudio >= 2.6` needs TorchCodec (which needs ffmpeg shared libraries
a normal install lacks), and `demucs 4.1` needs a Rust toolchain for `sphn`.

## Checks

```bash
cd audio-service
.venv/bin/python -m pytest -q
```

The tests never touch the network or Demucs: the pipeline, the Space client and
the media commands are all injected fakes.

## What is not here yet

- **The trained voice.** Covers require `AUDIO_VOICE_MODEL` (`.pth`) and
  `AUDIO_VOICE_INDEX` (`.index`) produced by an RVC training run over 10-20
  minutes of clean sung/hummed audio. Until those exist, `POST /jobs` answers
  `503` instead of queueing work that cannot finish.
- **Generation.** `r3gm/rvc_zero` handles voice conversion for free, but no
  public Space can do melody-conditioned MusicGen right now. That step needs a
  Space we own, and slots in as another converter beside `spaces.py`.
- **Spectra wiring.** The bot does not call this service yet.
