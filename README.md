# Music Creator

Music Creator is a local-first music workstation for Apple Silicon. The Hono API runs on Bun, the React interface runs through Vite, and ACE-Step performs generation through PyTorch MPS. Prompts, references, tracks, and diagnostics stay in the local data directory.

## Quick start

Requirements: macOS 13 or newer on Apple Silicon, Bun, Git, uv, FFmpeg, and enough free disk for the local model runtime.

```bash
bun install --frozen-lockfile
bun run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173), select **Models**, then install and start ACE-Step. Installation clones the pinned runtime and downloads substantial Python and model assets, so keep the Mac connected to power and leave ample disk space.

Run the complete fake-engine release gate with:

```bash
bun run verify
```

The real MPS smoke test is intentionally separate:

```bash
MUSIC_CREATOR_REAL_MODEL_TEST=1 bun run smoke:real
```

It creates a named catalogue conversation containing two 10-second tracks. It does not run as part of normal verification.

## Documentation

- [Local setup](docs/local-setup.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Data and privacy](docs/data-and-privacy.md)

## Main commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | Start the API and Vite development server |
| `bun run typecheck` | Type-check every workspace |
| `bun run test` | Run unit and integration tests |
| `bun run build` | Build the Bun server and Vite client |
| `bun run verify` | Run the full automated local release gate |
| `bun run smoke:real` | Print the opt-in notice without loading a model |
| `MUSIC_CREATOR_REAL_MODEL_TEST=1 bun run smoke:real` | Run two guarded MPS renders |
