# Data and privacy

Music Creator is local-first. The application API binds to loopback by default, model inference runs through a loopback ACE-Step process, and normal creation does not send prompts or audio to an inference service.

## What remains local

The managed data root contains:

- Conversation titles, prompts, optional lyrics, generation settings, job states, and catalogue metadata in SQLite.
- Original reference uploads and normalised reference WAV files.
- Generated WAV masters and MP3 playback copies.
- The ACE-Step source checkout, Python environment, dependencies, and downloaded model weights.
- Checksum-pinned MAEST 519 and Discogs-EffNet assets used for local audio description.
- Redacted application diagnostics and raw ACE-Step process logs.
- Installation provenance, progress, health-check time, byte count, and benchmark results.

The default root is `./data`. Set `MUSIC_CREATOR_DATA_DIR` before first start to use another local directory or volume.

## When the network is used

The application needs network access during setup, not during normal local generation:

1. The installer clones `https://github.com/ace-step/ACE-Step-1.5.git` at tag `v0.1.8`.
2. It verifies pinned commit `dce621408bee8c31b4fcf4811682eb9359e1bc94` before dependency installation.
3. `uv sync` resolves and downloads the pinned Python environment from the package sources declared by ACE-Step.
4. The first model start can contact the model host used by ACE-Step, typically Hugging Face, to download missing model weights.
5. The first audio description downloads pinned semantic model assets from the
   Essentia model host. Uploaded audio remains local and is analysed by a
   short-lived local worker.

After dependencies and weights are present, generation requests, samples, plans, outputs, and playback remain on the Mac. No telemetry or cloud inference integration is configured by this repository.

## Stored provenance

The local model-installation record includes the engine and model IDs, display name, repository URL, Git ref, exact commit, license, Python version, device, planner backend, selected music and planner models, fallback IDs, managed local path, bytes on disk, install status, progress history, last health check, and benchmark result when available.

This record lets the UI explain which local code and model configuration produced a track without sending that information elsewhere.

## Diagnostics and redaction

Application diagnostics are bounded and rotated. Structured diagnostic context redacts prompt, lyrics, token, authorisation, cookie, password, and secret fields. Absolute user paths and embedded bearer tokens are also redacted.

`ace-step.log` is worker output from the third-party runtime and does not pass through the application redactor. Review it before sharing. Generated smoke result files include local output paths and should also be reviewed before sharing.

## Trash and permanent deletion

Moving a track to Trash is a reversible database update. Its WAV and MP3 remain in the managed track directory until permanent deletion.

Permanent track deletion proceeds in this order:

1. The track must already be in Trash.
2. The application marks the row as deleting.
3. It resolves the expected track directory from the track ID.
4. It rejects stored WAV or MP3 paths outside the managed data root or outside that track's directory.
5. It removes the WAV and MP3.
6. It removes the now-empty track directory.
7. It deletes the database row only after filesystem cleanup succeeds.

If cleanup fails, the track is retained with a local diagnostic ID so deletion can be retried. Permanent track deletion does not automatically delete the originating conversation, prompt, shared reference upload, model runtime, or diagnostic logs. Those are separate local records or storage categories.

Use **Settings > Storage** to remove Trash, temporary staging and engine outputs, or diagnostic logs. Back up the data root before any manual filesystem deletion because the SQLite records and managed media paths are linked.
