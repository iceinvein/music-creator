# Troubleshooting

Start with the Models page. It reports prerequisites, installation state, MPS availability, disk space, and the most recent benchmark. Copy any diagnostic ID before retrying because it links the UI error to the local application log.

## Model unavailable

Symptoms: `MODEL_UNAVAILABLE`, the engine badge says not configured, or generation stops before planning.

1. Open **Models**.
2. Confirm installation status is **Ready**.
3. Choose **Start model** and wait for both the music model and planner to initialise.
4. Check `data/logs/ace-step.log` if startup exits.
5. Retry the saved generation after health is ready.

## MPS unavailable

Symptoms: the Models page reports MPS unavailable, PyTorch uses CPU, or startup reports an unsupported accelerator.

Confirm Apple Silicon and PyTorch MPS:

```bash
uname -m
data/runtime/ace-step-v0.1.8/.venv/bin/python -c 'import torch; print(torch.backends.mps.is_built(), torch.backends.mps.is_available())'
```

Both PyTorch values must be true. Restart the Mac after an OS or developer-tools update. This project does not treat a CPU fallback as a successful real-engine smoke test.

## Insufficient memory

Symptoms: `INSUFFICIENT_MEMORY`, severe memory pressure, the ACE-Step process is killed, or the machine becomes unresponsive while models load.

1. Stop the API with `Ctrl+C` so its managed ACE-Step child is terminated.
2. Close memory-heavy applications and wait for memory pressure to recover.
3. Use the setup benchmark and choose its recommended smaller compatible pair.
4. Prefer the recorded fallback planner `acestep-5Hz-lm-0.6B` when supported by the installed runtime.
5. Do not set `MUSIC_CREATOR_REAL_MODEL_ALLOW_LOW_MEMORY=1` unless the risk is understood.

The smoke command samples ACE-Step resident memory and records the peak in `data/logs/mps-smoke-*.json` when macOS process statistics are available.

## Worker start timeout

Symptoms: `ENGINE_START_TIMEOUT` after two minutes or `ENGINE_START_FAILED`.

Inspect the end of the worker log:

```bash
tail -n 200 data/logs/ace-step.log
```

Confirm the pinned executable exists:

```bash
test -x data/runtime/ace-step-v0.1.8/.venv/bin/acestep-api
```

Also check disk space, model-download progress, and whether another process already owns port 8001:

```bash
lsof -nP -iTCP:8001 -sTCP:LISTEN
```

## Malformed or unsupported sample

Symptoms: `INVALID_AUDIO`, `UNSUPPORTED_AUDIO`, or `REFERENCE_FILE_REQUIRED`.

Use a non-empty WAV, MP3, FLAC, M4A, or AAC file that local FFprobe can read. Inspect it directly:

```bash
ffprobe -v error -show_streams -show_format /path/to/sample.wav
```

Re-export a corrupt or unusual file as PCM WAV, then upload the new copy.

## Audio description fails

Symptoms: `ANALYSIS_MODEL_DOWNLOAD_FAILED`,
`ANALYSIS_MODEL_CHECKSUM_FAILED`, `ANALYSIS_WORKER_UNAVAILABLE`, or
`ANALYSIS_WORKER_FAILED`.

Audio description is independent from ACE-Step, so the Models page does not
need to show ACE-Step as running. Confirm `uv` and Python 3.12 are available,
then retry while online so the pinned semantic model assets can be installed:

```bash
uv --version
uv python find 3.12
```

Structured completion and failure events are written to `data/logs/app.log`
as `analysis.semantic.completed` and `analysis.semantic.failed`. The semantic
Python worker is created for one description and exits when that job completes
or is cancelled. It should not remain as a resident model process.

## FFmpeg missing or failing

Symptoms: a prerequisite is missing, `MEDIA_COMMAND_FAILED`, generation reaches encoding but never enters the catalogue, or reference normalisation fails.

```bash
brew install ffmpeg
ffmpeg -version
ffprobe -version
```

## Disk full

Symptoms: `DISK_FULL`, SQLite write failures, failed model downloads, or finalisation failures.

Check the managed data volume:

```bash
df -h data
du -sh data/*
```

Use **Settings > Storage** to clear logs, temporary outputs, or Trash. Keep several GiB free for model downloads, WAV masters, MP3 encoding, and staging. The real smoke command requires at least 5 GiB free before model startup.

## Application restarted

Symptoms: `APPLICATION_RESTARTED` on a generation that was active when the API stopped.

The request is retained locally and the interrupted job is marked failed during recovery. Open the conversation and choose **Retry**. A new attempt is linked to the original; the failed record remains available for diagnostics.

## Log locations

- `data/logs/app.log`: bounded JSON-lines application diagnostics with prompt, lyrics, tokens, secrets, and absolute user paths redacted.
- `data/logs/app.log.1` through `.4`: rotated application logs when present.
- `data/logs/ace-step.log`: stdout and stderr from the managed ACE-Step process.
- `data/logs/mps-smoke-*.json`: successful real-engine smoke results.

If `MUSIC_CREATOR_DATA_DIR` is set, replace `data` with that absolute data root. Search `app.log` for the diagnostic ID shown in the UI:

```bash
rg 'YOUR-DIAGNOSTIC-ID' data/logs/app.log*
```
