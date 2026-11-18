# Getting your voice into the service

The service needs exactly two files before it will accept a cover job:

| File | What it is |
| --- | --- |
| `spectra.pth` | the trained RVC model — `assets/weights/<model>.pth` from the run (ships as `lulu.pth`), **not** the `G_*.pth` checkpoint |
| `spectra.index` | the retrieval index built from the same run (`added_IVF*_Flat_nprobe_*_<model>_v2.index`) |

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

The 12:14 upload measures as a usable singing dataset: median pitch 120 Hz
(p10 95, p90 172), 209 held notes of 0.4 s or more, longest 1.34 s, no gaps over
a second, 23.6% silence and only 0.005% clipped samples. That clears the target
outright — no more recording needed before the first model.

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
4. **Watch the level.** The 12:14 upload peaked at 1.0 with 0.005% of samples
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
which gives 30 free GPU hours a week. The notebook clones the WebUI into
`/kaggle/temp/Retrieval-based-Voice-Conversion-WebUI` and runs every step as a
CLI call, so there is nothing to click inside a UI — you set the cell values and
run the cells top to bottom.

### 1. The dataset

The recordings are 48 kHz Opus. RVC's preprocess may not decode Opus, so the
zip to upload holds 44.1 kHz mono 16-bit WAV instead:

| File | Contents |
| --- | --- |
| `spectra-dataset.zip` | `spectra-voice.wav` — 733.6 s of the 12:14 upload, converted |

On Kaggle: **Datasets → New Dataset**, drop the zip in, name the dataset
`spectra`, create it. Note the slug in the URL (`/datasets/<user>/spectra`) — the
slug is what goes into `DATASET` below.

**Point `DATASET` at the folder, not the zip, and copy the path Kaggle prints.**
Two things bite here, both of them this guide's fault the first time round:

1. Kaggle unpacks an uploaded zip when the dataset is created, so a
   `spectra-dataset.zip` never appears under `/kaggle/input` — only
   `spectra-voice.wav` does. The prepare cell's `if DATASET.endswith(".zip")`
   branch is then dead, and the folder path is what works.
2. The mount root is **not** `/kaggle/input/<slug>`. Newer accounts use
   `/kaggle/input/datasets/<owner>/<slug>/`, so a path built from the dataset
   name alone fails with
   `FileNotFoundError: [Errno 2] No such file or directory: '/kaggle/input/spectra'`.

Never guess it. Run this once and copy the folder that directly holds the wav:

```python
import os
for root, dirs, files in os.walk("/kaggle/input"):
    if files:
        print(root, files[:5])
```

which prints, for this dataset:

```
/kaggle/input/datasets/ayenitaiwo/spectra ['spectra-voice.wav']
```

So `DATASET = "/kaggle/input/datasets/ayenitaiwo/spectra"`. The wav has to sit at
the top level of whatever folder you name — no `DATA_DIR/dataset/…` nesting, or
preprocessing chunks nothing useful.

Add Input is per-session: after a restart the dataset can come back unmounted and
`os.listdir("/kaggle/input")` returns `[]`. Re-add it from the sidebar and re-run;
`/kaggle/temp` (venv, models) survives, so nothing earlier needs repeating.

### 2. The notebook

Open <https://github.com/juksentang/RVC-Retrieval-based-Voice-Conversion-Colab>,
click **`RVC_CLI.ipynb`**, then the **Open in Kaggle** badge at the top of the
file.

On the Kaggle page:

1. **Settings** panel (right sidebar) → **Accelerator** → `GPU T4 x2`.
2. Same panel → **Internet** → **On** (needs a phone-verified account; the
   install cell downloads torch and the pretrained models).
3. **Add Input** (right sidebar) → **Your Datasets** → `spectra`.
4. **Run All**.

### 3. The cell values

Only one cell needs editing. Every training default already matches what this
voice needs.

| Cell (`# @title`) | Value |
| --- | --- |
| *准备数据集 / Prepare the dataset* | `DATASET = "/kaggle/input/datasets/ayenitaiwo/spectra"` — the folder the `os.walk` listing prints, never a `.zip` (see above) |
the rest are correct as shipped:

| Cell | Already set | Why it is right |
| --- | --- | --- |
| *音频预处理 / Preprocess* | `SAMPLERATE = "40k"` | matches the Space's output; 48k buys nothing |
| *提取音高与特征 / Extract* | `VERSION = "v2"`, `ALGO = "rmvpe_gpu"` | `rmvpe_gpu` is the quality pitch tracker and needs the GPU |
| *训练模型 / Train* | `BATCHSIZE = 8`, `MODELEPOCH = 200`, `EPOCHSAVE = 10`, `ONLYLATEST = True`, `SAVEWEIGHTS = True` | 200 epochs for 12 min of audio; `SAVEWEIGHTS` is what produces the small `.pth` the service loads |

The model is named by `MODELNAME`, which ships as `lulu`. That name is used by
the preprocess, extract, index, train and backup cells alike, so leave it alone
— or change it in all of them. The output files are then `lulu.pth` and
`added_IVF*_nprobe_*_lulu_v2.index`.

The index cell runs `train/train_index.py` and writes
`added_IVF*_Flat_nprobe_*_lulu_v2.index` into both `logs/lulu` and
`assets/indices/`. Leave its defaults alone.

First run, so skip *恢复备份的模型 / Restore a backed-up model* too — it copies a
model you do not have yet and stops with a missing file.

Skip the *转换音频 / Convert* cell (its `INPUT` points at a Drive path that does
not exist on Kaggle) and run *备份模型 / Back up*: `/kaggle/temp` is not saved,
so nothing survives the session unless that cell copies it out. Its defaults
write to `/kaggle/working/RVC_backup/lulu` with `MODELEPOCH = 2333333`, which
skips retraining and just exports the finished model, weights and index.

### 4. Getting the files out

Either **Save Version** (top right → *Save & Run All*) and download the output
artefacts, or open the `/kaggle/working/RVC_backup/lulu` folder in the file browser
and download from there. You want two files:

| File | Size |
| --- | --- | --- |
| `lulu.pth` | ~55 MB — the inference model (copied from `assets/weights/`) |
| `added_IVF*_Flat_nprobe_*_lulu_v2.index` | a few MB — keeps timbre from drifting between notes |
| `G_2333333.pth`, `D_2333333.pth`, `config.json`, `total_*.npy` | large — not needed by the service; ignore them |

Do not send `G_*.pth`: it is the multi-hundred-MB training checkpoint and the
service will not load it.

Expect roughly 40-90 minutes of GPU time for 12 minutes of audio, well inside
the 12-hour session and the 30-hour weekly quota.

## After the run

Send me the two files and the training log's final loss line, and I put them in
`~/voices/` on the VPS. Then:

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

The service passes it to `gradio_client` as the client's `token` argument. Even with a token, treat
conversion as best-effort: retries back off, and a quota refusal fails
immediately instead of burning attempts.
