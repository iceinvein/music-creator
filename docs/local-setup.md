# Local setup

## Supported machine

The real inference path targets an Apple Silicon Mac running macOS 13 or newer. The web and fake-engine development paths can run without ACE-Step, but a real render requires PyTorch MPS.

Check the architecture first:

```bash
uname -m
```

The expected result is `arm64`.

## Install prerequisites

Install Bun using the [official Bun instructions](https://bun.com/docs/installation), then verify it:

```bash
curl -fsSL https://bun.com/install | bash
bun --version
```

Install Git, uv, and FFmpeg. Homebrew is the shortest macOS path:

```bash
brew install git uv ffmpeg
uv python install 3.12
```

The project pins Python 3.12 for ACE-Step. uv can install and manage that Python version. See the [official uv installation guide](https://docs.astral.sh/uv/getting-started/installation/) if Homebrew is not available.

Confirm every executable:

```bash
git --version
uv --version
uv python find 3.12
ffmpeg -version
ffprobe -version
```

## Install JavaScript dependencies

From the repository root:

```bash
bun install --frozen-lockfile
```

## Start development mode

```bash
bun run dev
```

The services bind only to loopback by default:

- Web interface: `http://127.0.0.1:5173`
- Music Creator API: `http://127.0.0.1:3001`
- Managed ACE-Step API: `http://127.0.0.1:8001`

Open the web interface, go to **Models**, and choose **Install model**. The installer performs these bounded steps:

1. Checks Git, uv, FFmpeg, and FFprobe.
2. Clones ACE-Step tag `v0.1.8` from GitHub.
3. Verifies commit `dce621408bee8c31b4fcf4811682eb9359e1bc94`.
4. Runs `uv sync` with Python 3.12 inside the managed runtime.
5. Records the pinned manifest, progress, status, and installed byte count locally.

Choose **Start model** after installation. The first start can download model weights and take considerably longer than later starts.

Audio description uses a separate, short-lived semantic worker. The first
**Describe** request downloads checksum-pinned MAEST 519 and Discogs-EffNet
assets into `data/runtime/semantic-analysis-v1/`. It does not start ACE-Step.
The worker exits after each description so its memory is returned to macOS.
MAEST and Discogs-EffNet provide style, instrument, and mood tags; Essentia
provides tempo, key, and duration measurements.

Essentia is AGPL-3.0-or-later unless separately licensed. The published model
assets are CC BY-NC-SA 4.0 unless separately licensed. Obtain appropriate
commercial licenses before distributing or commercially operating this path.

## Verify MPS

After the managed runtime is installed, verify PyTorch directly:

```bash
data/runtime/ace-step-v0.1.8/.venv/bin/python -c 'import torch; print(torch.backends.mps.is_built(), torch.backends.mps.is_available())'
```

The expected result is `True True`. The Models page must also report MPS available and show ACE-Step as ready before a real generation.

The default local pair is:

- Music model: `acestep-v15-turbo`
- Planner: `acestep-5Hz-lm-1.7B`
- Planner backend: `pt`
- Device: `mps`

The manifest also records `acestep-v15-sft` and `acestep-5Hz-lm-0.6B` as fallback candidates. Use a smaller compatible pair if the setup benchmark reports insufficient memory.

## Data location

The default data root is the repository's `data/` directory. Override it before starting the API if another managed volume is preferred:

```bash
MUSIC_CREATOR_DATA_DIR=/absolute/path/to/music-creator-data bun run dev
```

Important locations inside the data root:

| Path | Contents |
| --- | --- |
| `music-creator.sqlite` | Conversations, generation requests, jobs, catalogue metadata, and installation provenance |
| `runtime/` | ACE-Step plus downloaded semantic-analysis models and dependencies |
| `references/originals/` | Deduplicated original reference uploads |
| `references/normalised/` | Normalised reference WAV files |
| `tracks/<track-id>/master.wav` | Catalogue masters |
| `tracks/<track-id>/playback.mp3` | Local playback copies |
| `staging/` | Temporary finalisation work |
| `engine-output/` | Temporary ACE-Step outputs |
| `logs/app.log` | Redacted JSON-lines application diagnostics |
| `logs/ace-step.log` | ACE-Step process output |

## Production-local build and start

Build all workspaces:

```bash
bun run build
```

Start the built API in one terminal:

```bash
bun run start:server
```

Start Vite preview in a second terminal:

```bash
bun run start:web
```

Open `http://127.0.0.1:4173`. The preview server proxies `/api` to the loopback API on port 3001.

## Verification commands

Fast local checks:

```bash
bun run typecheck
bun run test
bun run build
```

Complete automated release verification:

```bash
bun run verify
```

`verify` uses the fake engine for browser coverage and never loads the real model.

The real smoke test is separately guarded:

```bash
MUSIC_CREATOR_REAL_MODEL_TEST=1 bun run smoke:real
```

The command checks installation state, MPS, disk, and reclaimable memory before starting ACE-Step. It renders a 10-second instrumental, uploads that generated WAV as a local reference, and renders a second 10-second Inspired By track. Each render has a 20-minute timeout. Results are written to a named catalogue conversation and `data/logs/mps-smoke-*.json`.

Run only the non-loading preflight when checking a machine after a memory-pressure incident:

```bash
MUSIC_CREATOR_REAL_MODEL_TEST=1 \
MUSIC_CREATOR_REAL_MODEL_PREFLIGHT_ONLY=1 \
bun run smoke:real
```

If less than 6 GiB of reclaimable memory is detected, the command stops before loading the model. The risk can be accepted explicitly, although closing other applications is safer:

```bash
MUSIC_CREATOR_REAL_MODEL_TEST=1 \
MUSIC_CREATOR_REAL_MODEL_ALLOW_LOW_MEMORY=1 \
bun run smoke:real
```

Useful server overrides:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MUSIC_CREATOR_DATA_DIR` | `./data` | Managed local data root |
| `MUSIC_CREATOR_HOST` | `127.0.0.1` | API bind address |
| `MUSIC_CREATOR_PORT` | `3001` | API port |
| `MUSIC_CREATOR_ENGINE` | `ace-step` | `ace-step` or test-only `fake` engine |
| `MUSIC_CREATOR_SMOKE_PORT` | `3101` | API port owned by the real smoke command |
| `MUSIC_CREATOR_SMOKE_BASE_URL` | unset | Connect smoke test to an already-running API instead of starting one |
