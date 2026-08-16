# Local Music Creator Design

Date: 2026-07-26

Status: Approved for implementation planning

## Summary

Build a single-user, local-first music creation application for Apple Silicon. The product uses a conversational web interface to create, remix, play, organise, and export complete tracks up to ten minutes long.

The application backend runs on Bun. Music inference runs in an isolated ACE-Step 1.5 worker using Apple MPS and Metal. The first target machine is an M5 Pro with 18 CPU cores, 20 GPU cores, and 48 GB unified memory.

The product supports:

- New instrumental music from text
- New vocal songs from text and optional lyrics
- Music inspired by an uploaded reference without intentionally preserving its composition
- Remix or cover generation that follows more of the source structure, rhythm, or melody
- Live chat and generation-status updates
- Persistent conversations and recoverable generation jobs
- A searchable music catalogue
- Playback in chat, catalogue, and a global player
- WAV and MP3 downloads

## Product Goals

1. Generate complete musical pieces instead of 30-second samples.
2. Make uploaded-audio conditioning a primary workflow, not a secondary option.
3. Keep prompts, samples, weights, generated audio, and metadata local.
4. Make long-running inference understandable and resilient through streamed progress and durable jobs.
5. Provide one coherent path from an idea, through generation, to playback and organisation.
6. Keep the model runtime replaceable without changing the product API or user interface.

## V1 Non-Goals

- Multi-user accounts or authentication
- Cloud inference or cloud storage
- Progressive playback before the model completes a render
- Stem separation
- DAW project export
- LoRA training
- Native desktop packaging
- Collaborative catalogue sharing
- Tracks longer than ten minutes

The engine adapter may expose capabilities for future features, but the v1 interface will not present unfinished controls.

## Experience Principles

- Conversation first: basic creation should require only a prompt and optional sample.
- Controls on demand: common controls live in composer chips, while detailed parameters use a slide-over panel.
- Honest progress: show actual job stages and elapsed time, not fabricated percentages.
- Local clarity: always show which local engine and model are active.
- Durable by default: refreshing or closing the browser must not discard active work.
- One music context: the same track metadata and player behavior appear in chat and catalogue.

## Approved Visual Direction

The application uses the approved Studio rail layout:

- A compact left rail for new tracks, catalogue, models, settings, and recent conversations
- A spacious central conversation timeline
- A persistent player spanning the bottom of the application
- A slide-over generation panel for advanced controls

The application is dark-only. There is no light-mode toggle or unused light-theme token set.

The visual system is inspired by Linear's calm, high-density dark interface:

- Warm graphite rather than blue-black backgrounds
- A dimmer navigation rail so content remains dominant
- Fine borders and restrained elevation
- High-contrast primary text and quiet metadata
- Violet used selectively for active state, generation status, and playback

Initial palette:

| Token | Value | Use |
| --- | --- | --- |
| Canvas | `#101011` | Main background |
| Sidebar | `#131315` | Navigation rail |
| Surface | `#18181A` | Cards and global player |
| Elevated | `#1D1D20` | Active and raised elements |
| Border | `#2D2D33` | Dividers and component outlines |
| Text | `#F0EFF4` | Primary text |
| Muted | `#85838D` | Secondary text |
| Accent | `#8C82FF` | Active state and progress |

Inter Display is the preferred heading face and Inter is the body and control face. A system monospace face is used only for timecodes, seeds, and model data.

The product-specific signature is a continuous signal ribbon. A generated waveform appears inside the assistant track card and visually continues into the global player. Motion is limited to the active playhead, generation pulse, panel transitions, and playback state. Reduced-motion preferences disable nonessential animation.

## System Architecture

```text
React web application
        |
        | HTTP, multipart uploads, Server-Sent Events
        v
Bun application server
        |
        +-- SQLite database
        +-- Local media store
        +-- Persistent job runner
        +-- Audio normalisation and encoding
        +-- Model engine adapter
                    |
                    | Local HTTP
                    v
          ACE-Step Python worker
                    |
                    v
              Apple MPS / Metal
```

### Technology Decisions

The repository is a Bun workspace with:

- `apps/web`: Vite, React, TypeScript, Tailwind CSS, shadcn with Base UI primitives, React Router, and TanStack Query
- `apps/server`: Bun, Hono, route-local Zod validation, Drizzle ORM, and Bun's SQLite driver
- `services/inference`: Python 3.12 managed with `uv`, the ACE-Step 1.5 runtime, and a small local HTTP adapter
- Hono RPC: the server exports its chained `AppType`, and the web client consumes it with `hc<AppType>`
- `packages/domain`: framework-independent job, conversation, catalogue, media, and event types and rules

FFmpeg and FFprobe are required local runtime dependencies. The first-run setup checks for them and provides an actionable installation command when either is missing.

### Bun Application Server

The Bun service is the product backend. It owns:

- HTTP routes and request validation
- Conversations and messages
- Reference uploads
- Generation requests and cancellation
- Durable job state
- Streamed product events
- Catalogue queries and mutations
- Media file management
- Audio range responses
- Model-worker lifecycle and health
- Recovery after application restarts

Hono handles HTTP routing and middleware. Drizzle owns schema migrations and typed SQLite access. Business logic remains outside route handlers and database repositories.

### React Web Application

The web client uses React, TypeScript, Tailwind CSS, and shadcn components built on Base UI primitives. It owns:

- Routing and application shell
- Conversation rendering
- Generation controls
- SSE connection and reconnection
- Catalogue search and filters
- Global playback state
- Responsive rail, sheets, and dialogs
- Accessible keyboard and focus behavior

The browser never calls the inference worker directly.

### ACE-Step Worker

The Python worker is an inference sidecar, not the product backend. It owns:

- Loading ACE-Step checkpoints
- Music-LM composition planning
- Reference-audio conditioning
- Source-audio remix and cover generation
- Instrumental and vocal synthesis
- MPS device execution
- Model-specific validation
- Cancellation checks where supported by the model runtime

The first implementation uses the official ACE-Step 1.5 Python runtime because it offers the broadest feature coverage on MPS. The native C++ and Metal server can be added later as a second engine.

### Engine Adapter

All product code depends on a semantic engine interface:

```ts
interface MusicEngine {
  capabilities(): Promise<EngineCapabilities>;
  health(): Promise<EngineHealth>;
  generate(request: EngineGenerationRequest): Promise<EngineJob>;
  status(engineJobId: string): Promise<EngineJobStatus>;
  cancel(engineJobId: string): Promise<void>;
}
```

Product modes map to engine-specific inputs inside the adapter. ACE-Step field names do not leak into database records, client state, or route contracts.

## Model Selection and Setup

The preferred quality target is ACE-Step 1.5 XL SFT with the largest music planner that runs reliably on the target Mac, aiming for the 4B planner.

First-run setup performs:

1. MPS capability detection
2. Unified-memory and free-disk checks
3. Model manifest and licence display
4. Checkpoint download with resumable progress
5. File-integrity verification
6. Worker startup and health check
7. A short test render
8. Benchmark recording

If the preferred combination is unstable or too slow, setup recommends a smaller compatible DiT or planner. The selected engine, model, expected memory use, and last benchmark remain visible in Models and Settings.

## Generation Modes

### Create

Creates a new composition from:

- Prompt
- Instrumental or song mode
- Duration
- Optional lyrics
- Optional BPM, key, time signature, language, seed, and quality controls

### Inspired By

Uses a reference as a style guide. The intended product behavior is:

- Learn mood, texture, instrumentation, tempo, production character, and energy
- Produce a new composition
- Avoid intentionally preserving the source melody or structure

The interface describes this distinction in plain language before generation.

### Remix or Cover

Uses source audio more directly:

- Preserves more structure, rhythm, or melody
- Exposes a source-influence control
- Uses the source duration when required by the engine
- Records the source relationship in track provenance

This mode is visually and semantically separate from Inspired By.

## Generation Request

The product-level request contains:

```ts
type GenerationRequest = {
  conversationId: string;
  prompt: string;
  mode: "create" | "inspired" | "remix";
  composition: "instrumental" | "song";
  durationSeconds: number;
  referenceId?: string;
  lyrics?: string;
  lyricsMode?: "none" | "written" | "automatic";
  language?: string;
  bpm?: number;
  key?: string;
  timeSignature?: string;
  seed?: number;
  sourceInfluence?: number;
  quality: "draft" | "balanced" | "high";
  engineId?: string;
  modelId?: string;
};
```

Validation rules:

- Duration is between 10 and 600 seconds.
- Reference audio is required for Inspired By and Remix.
- Source influence is accepted only for Remix.
- Instrumental mode sends the engine's explicit no-vocal instruction.
- Written lyrics are accepted only for Song.
- Unsupported controls return field-specific errors before a job is created.

## Generation Data Flow

1. The user sends a prompt with composer controls and an optional reference.
2. The client uploads a new reference first and receives a reference ID.
3. Bun validates the request and creates the user message, assistant placeholder, event stream, and queued job in one transaction.
4. The job runner claims the oldest compatible queued job.
5. The engine adapter sends a semantic request to ACE-Step.
6. The local music LM expands the request into a composition blueprint.
7. Bun streams a concise blueprint summary and real job-stage events.
8. ACE-Step generates the requested duration directly, up to ten minutes.
9. The worker writes a lossless result into a job-specific staging directory.
10. Bun validates the audio, computes metadata, stores WAV, creates MP3, and moves both into the managed media library.
11. Bun creates the track record and marks the assistant message and job complete in one transaction.
12. The client replaces the in-progress assistant state with a playable track card.

Staging files are removed after success. Failed staging files are retained for a bounded diagnostic period and then cleaned automatically.

## Job Lifecycle

```text
queued
  -> loading_model
  -> planning
  -> generating
  -> encoding
  -> cataloguing
  -> completed
```

Terminal alternatives are `failed` and `cancelled`.

Rules:

- One active high-quality generation runs by default.
- Jobs continue without an attached browser.
- Queued jobs survive Bun restarts.
- A job interrupted by application or worker failure becomes retryable.
- Retry creates a new attempt while preserving the original job history.
- Cancellation is immediate while queued and best-effort after inference starts.
- Job transitions are idempotent and validated by the domain layer.

## Streaming Contract

Server-Sent Events provide ChatGPT-like live updates without claiming that audio itself is streamed.

Event types:

- `message.created`
- `job.queued`
- `job.stage_changed`
- `job.progress`
- `job.plan_ready`
- `job.completed`
- `job.failed`
- `job.cancelled`
- `track.created`
- `heartbeat`

Every event has a conversation-scoped increasing sequence number. The browser reconnects with the last received event ID. Bun replays missed events from SQLite before switching to live delivery.

Progress events may contain stage-local counts or elapsed time. A percentage appears only when the worker reports a meaningful bounded value.

## Chat Experience

The default composer contains:

- Prompt field
- Add sample
- Mode chip
- Duration chip
- Instrumental or Song chip
- Send or Cancel action

Advanced controls appear in a slide-over panel:

- BPM
- Key
- Time signature
- Vocal language
- Lyrics mode and lyrics
- Seed
- Quality
- Engine and model
- Source influence for Remix

Completed assistant messages contain a track card with:

- Title and duration
- Genre, BPM, and key when available
- Waveform and seekable play control
- Favourite
- Download WAV
- Download MP3
- Open in catalogue
- Create variation
- Continue in this style
- Remix this track
- Generation and provenance details

## Global Playback

One track can play at a time. Playback continues across chat and catalogue routes.

The global player contains:

- Track artwork or generated placeholder
- Track title and conversation
- Previous, play or pause, and next
- Current time and duration
- Seek bar
- Volume

The Bun media endpoint supports `Range` requests, correct MIME types, content length, cache validation, and partial responses. Downloads use separate content-disposition endpoints.

## Catalogue

The catalogue supports:

- Text search
- Sort by newest, oldest, title, duration, and recently played
- Filter by favourite
- Filter by genre or tag
- Filter by instrumental or song
- Filter by Create, Inspired By, or Remix
- Filter by reference
- Filter by duration range

Track detail shows:

- Waveform and full player controls
- Prompt and composition blueprint
- Model, seed, and generation settings
- Source and reference relationships
- Originating conversation
- Previous attempts and variations
- File formats and sizes
- Created and last-played timestamps

Deleting a track moves it to a recoverable trash state. Permanently deleting from trash removes the database record and managed media files after explicit confirmation.

## Data Model

### conversations

- `id`
- `title`
- `created_at`
- `updated_at`
- `archived_at`

### messages

- `id`
- `conversation_id`
- `role`
- `content`
- `status`
- `created_at`
- `updated_at`

### references

- `id`
- `original_name`
- `mime_type`
- `sha256`
- `duration_seconds`
- `original_path`
- `normalised_path`
- `created_at`
- `trashed_at`

### generation_jobs

- `id`
- `conversation_id`
- `assistant_message_id`
- `attempt_of_job_id`
- `status`
- `stage`
- `mode`
- `request_json`
- `engine_id`
- `engine_job_id`
- `progress_json`
- `error_code`
- `error_message`
- `created_at`
- `started_at`
- `finished_at`
- `cancel_requested_at`

### generation_events

- `id`
- `conversation_id`
- `job_id`
- `sequence`
- `type`
- `payload_json`
- `created_at`

### tracks

- `id`
- `job_id`
- `title`
- `wav_path`
- `mp3_path`
- `duration_seconds`
- `genre`
- `bpm`
- `key`
- `time_signature`
- `composition_type`
- `generation_mode`
- `reference_id`
- `seed`
- `engine_id`
- `model_id`
- `parameters_json`
- `is_favourite`
- `play_count`
- `last_played_at`
- `created_at`
- `trashed_at`

### tags and track_tags

Tags are normalised records with a many-to-many track relationship.

### model_installations

- `id`
- `engine_id`
- `model_id`
- `manifest_json`
- `install_status`
- `local_path`
- `bytes_on_disk`
- `last_health_check_at`
- `benchmark_json`
- `created_at`
- `updated_at`

## API Surface

Representative routes:

```text
GET    /api/health
GET    /api/setup
POST   /api/setup/models/:modelId/install
POST   /api/setup/benchmark

GET    /api/conversations
POST   /api/conversations
GET    /api/conversations/:id
DELETE /api/conversations/:id

POST   /api/references
GET    /api/references/:id

POST   /api/generations
GET    /api/generations/:id
POST   /api/generations/:id/cancel
POST   /api/generations/:id/retry
GET    /api/conversations/:id/events

GET    /api/tracks
GET    /api/tracks/:id
PATCH  /api/tracks/:id
DELETE /api/tracks/:id
POST   /api/tracks/:id/restore
DELETE /api/trash/tracks/:id
GET    /api/tracks/:id/audio/:format
GET    /api/tracks/:id/download/:format
```

Route handlers validate input, invoke application services, and translate domain errors. They do not perform database queries or model calls directly.

## File Storage

Default application data lives under a configurable project-independent data directory:

```text
data/
  database.sqlite
  references/
    originals/
    normalised/
  tracks/
    <track-id>/
      master.wav
      playback.mp3
  staging/
    <job-id>/
  logs/
```

Database paths for managed media are stored relative to the configured data root, allowing the library to move as a unit. Startup rejects any managed path that resolves outside that root.

## Audio Handling

- Accept WAV, MP3, M4A, AAC, and FLAC uploads.
- Use FFmpeg and FFprobe for validation, metadata, normalisation, and MP3 output.
- Preserve the uploaded original.
- Create a normalised inference copy in the format expected by the active engine.
- Store generated WAV as the catalogue master.
- Create MP3 for lightweight playback and download.
- Reject malformed, unsupported, or empty files with specific guidance.
- Deduplicate references by SHA-256 while preserving user-visible attachment records.

## Failure Handling

User-facing failures include an error code, plain-language cause, and next action.

Examples:

- Model unavailable: open Models or retry after installation.
- Insufficient memory: retry with the recommended smaller model or lower quality.
- Worker stopped: restart worker and retry the job.
- Invalid reference: replace the file with a supported audio format.
- Disk full: open storage settings before retrying.
- Encoding failed: retain the lossless staging result and retry encoding.
- Event stream disconnected: reconnect automatically and replay missed events.

Sensitive worker traces stay in local logs. The UI presents a short diagnostic ID and an optional copy-details action.

## Privacy and Provenance

- No network call is required after model installation.
- Analytics and telemetry are absent by default.
- Samples and outputs are never uploaded by the application.
- The app records which reference was used and whether the mode was Inspired By or Remix.
- The upload flow asks the user to confirm they have permission to use the source.
- Upstream model licences and checkpoint terms are shown before installation.
- Exported metadata may include prompt, model, seed, and reference provenance when the user enables it.

## Responsive and Accessible Behavior

- The rail collapses to a drawer on narrow screens.
- Advanced controls become a full-height sheet.
- The global player reduces to artwork, title, play or pause, and progress.
- Every action has a visible keyboard focus state.
- Icon-only actions have accessible names and tooltips.
- Chat progress uses text and ARIA live regions without excessive announcements.
- Waveforms are not the sole representation of time or state.
- Colour is never the only status signal.
- Reduced-motion preferences disable ambient and transitional motion.
- Minimum hit targets and contrast meet WCAG AA.

## Testing Strategy

### Unit Tests

- Generation request validation
- Prompt and engine mapping
- Job transition rules
- Event sequencing and replay
- Catalogue filters
- Managed path resolution
- Track and reference provenance

### Integration Tests

- Bun routes against a temporary SQLite database
- Fake engine generation, cancellation, failure, and retry
- Worker restart and job recovery
- Upload normalisation
- WAV and MP3 catalogue finalisation
- Audio range requests
- SSE disconnect and replay

### Browser Tests

- First-run setup
- Create, Inspired By, and Remix flows
- Instrumental and Song controls
- Streaming assistant state
- Refresh during generation
- Playback continuity between routes
- Catalogue search and filters
- Trash and restore
- Responsive rail and player
- Keyboard-only operation

### Hardware Smoke Test

An opt-in test runs a short real render on Apple Silicon and verifies:

- MPS is active
- The selected model loads
- A playable WAV is produced
- Reference conditioning accepts a sample
- Peak memory and elapsed time are recorded

Real-model tests are not part of the default fast test suite.

## Acceptance Criteria

V1 is complete when:

1. A user can install and verify a compatible ACE-Step model on the target Mac.
2. A user can create an instrumental or vocal track from text with a duration up to ten minutes.
3. A user can generate a new composition inspired by an uploaded sample.
4. A user can create a remix or cover with adjustable source influence.
5. Progress streams into the conversation and survives browser reconnection.
6. Active jobs survive browser closure, and interrupted jobs can be retried.
7. Completed tracks play in the chat and persist in the catalogue.
8. Playback continues when navigating between chat and catalogue.
9. Catalogue tracks can be searched, filtered, favourited, trashed, restored, and downloaded as WAV or MP3.
10. All application data remains local after model installation.
11. Core domain, API, streaming, media, and browser workflows pass automated tests.
12. The interface works at desktop and mobile widths with keyboard navigation and reduced motion.

## References

- [ACE-Step 1.5 repository](https://github.com/ace-step/ACE-Step-1.5)
- [ACE-Step 1.5 musician's guide](https://github.com/ace-step/ACE-Step-1.5/blob/main/docs/en/ace_step_musicians_guide.md)
- [ACE-Step native Metal runtime](https://github.com/ace-step/acestep.vst3)
- [Linear interface redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)
- [Linear 2026 UI refresh](https://linear.app/now/behind-the-latest-design-refresh)
