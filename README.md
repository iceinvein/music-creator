# Music Creator

Music Creator is a local-first music workstation for Apple Silicon. It keeps
the creative workflow in one chat: write a prompt, attach and describe audio,
continue from that analysis, generate with ACE-Step, and catalogue the result.

The Hono API runs on Bun, the React interface is served through Vite, semantic
audio analysis runs in a short-lived Python worker, and ACE-Step performs music
generation through PyTorch MPS. Prompts, references, tracks, and diagnostics
remain in the configured local data directory.

## What it does

- Creates instrumental tracks or songs from an editable text prompt.
- Supports Inspired By and Remix generation from WAV, MP3, FLAC, M4A, or AAC
  reference audio.
- Describes attached music with estimated style, mood, instruments, tempo, key,
  and duration without starting ACE-Step.
- Turns analysis into a generation-ready **Create from this** brief with
  arrangement, instrumentation, energy, tempo, key, and originality guidance.
- Keeps conversations, generated masters, playback files, and catalogue
  metadata on the Mac.
- Provides structured, redacted application diagnostics and bounded worker
  logs for local troubleshooting.

## Runtime architecture

| Task | Local implementation | Lifecycle |
| --- | --- | --- |
| Web interface | React, Vite, and Hono RPC types | Runs in the browser |
| Application API | Hono on Bun | Long-running loopback service |
| Audio description | MAEST 519, Discogs-EffNet, and Essentia | One short-lived worker per description |
| Music generation | ACE-Step 1.5 with PyTorch MPS | Managed loopback process with idle shutdown |

Audio description and music generation are deliberately separate. A
**Describe audio** request does not start ACE-Step or extend its idle timer. The
analysis worker exits after success or cancellation so its memory can be
returned to macOS. ACE-Step is used only for planning and generation and stops
automatically after three idle minutes.

In local testing, a 60-second semantic analysis completed in about four seconds
with roughly 4.5 GB peak memory. The selected ACE-Step configuration can use
tens of GB of unified memory and has reached about 29 GB locally. Results vary
by model selection, audio, hardware, and other active applications.

## Quick start

Requirements:

- Apple Silicon Mac running macOS 13 or newer
- Bun
- Git
- uv and Python 3.12
- FFmpeg and FFprobe
- Enough free disk and unified memory for the selected local models

Install the prerequisites with Homebrew if needed:

```bash
brew install git uv ffmpeg
uv python install 3.12
```

Install dependencies and start the development services:

```bash
bun install --frozen-lockfile
bun run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173).

For generation, open **Models**, install ACE-Step, then choose **Start model**.
Installation clones and verifies the pinned runtime before downloading its
Python and model assets. Keep the Mac connected to power and leave ample disk
space for the first setup.

Audio description does not require ACE-Step to be running. The first
**Describe audio** request downloads checksum-pinned semantic model assets into
`data/runtime/semantic-analysis-v1/`; later descriptions reuse those assets.

## Create from attached audio

1. Attach a supported music file in the chat composer.
2. Choose **Describe audio**. Music Creator analyses a middle 60-second excerpt
   for long files and returns the result in the same conversation.
3. Choose **Create from this** to open Inspired By mode with the reference,
   detected tempo and key, and an editable creative brief.
4. Review the brief and choose **Generate from audio**.
5. Choose **Remix this** instead when the source structure should be preserved
   more directly.

The visible analysis remains factual. The creation brief is a separate,
model-oriented prompt that turns detected attributes into musical direction.
After a generation is successfully queued, the composer clears its text. If
validation or submission fails, the text is retained for correction and retry.

## Verification

Run the complete fake-engine release gate with:

```bash
bun run verify
```

This covers type checking, unit and integration tests, production builds, and
browser tests without loading ACE-Step.

The real MPS smoke test is intentionally separate:

```bash
MUSIC_CREATOR_REAL_MODEL_TEST=1 bun run smoke:real
```

It creates a named catalogue conversation containing two 10-second tracks. It
does not run as part of normal verification.

## Main commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | Start the Bun API and Vite development server |
| `bun run typecheck` | Type-check every workspace |
| `bun run test` | Run unit and integration tests |
| `bun run check` | Run type checks plus application and analysis-evaluation tests |
| `bun run build` | Build the Bun server and Vite client |
| `bun run verify` | Run the complete fake-engine local release gate |
| `bun run smoke:real` | Print the guarded real-model test notice |
| `MUSIC_CREATOR_REAL_MODEL_TEST=1 bun run smoke:real` | Run two guarded MPS renders |

## Data, networking, and licensing

The default data root is `./data`. Set `MUSIC_CREATOR_DATA_DIR` before startup
to use another managed directory. Normal prompts, analysis, generation, and
playback remain local. Network access is needed for initial JavaScript,
ACE-Step, Python, and semantic-model installation.

Essentia is AGPL-3.0-or-later unless separately licensed. The published MAEST
and Discogs-EffNet model assets are CC BY-NC-SA 4.0 unless separately licensed.
Obtain appropriate commercial licenses before distributing or commercially
operating this analysis path.

## Documentation

- [Local setup](docs/local-setup.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Data and privacy](docs/data-and-privacy.md)
- [Music analysis evaluation](evaluation/music-analysis/README.md)
