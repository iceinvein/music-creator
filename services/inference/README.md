# Local ACE-Step Runtime

The Bun server owns installation and lifecycle management for the local ACE-Step REST worker. The source revision and selected model combination are pinned in `ace-step.lock.json`.

The installer requires `git`, `uv`, `ffmpeg`, and `ffprobe`. It clones the pinned tag, verifies the full commit SHA before dependency installation, and runs `uv sync` with Python 3.12. It never replaces a non-empty runtime directory automatically.

The worker binds only to `127.0.0.1:8001`. The product configuration intentionally uses the PyTorch LM backend on MPS. The default is ACE-Step Turbo with the 1.7B planner because the XL SFT plus 4B pair caused unsafe unified-memory pressure on the target 48 GB Mac. Model downloads remain under the configured application data directory.

Useful upstream references:

- https://github.com/ace-step/ACE-Step-1.5/tree/v0.1.8
- https://github.com/ace-step/ACE-Step-1.5/blob/v0.1.8/docs/en/API.md
