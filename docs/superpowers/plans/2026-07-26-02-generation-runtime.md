# Music Generation Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add reference uploads, FFmpeg media handling, ACE-Step model management, durable generation jobs, replayable SSE progress, and WAV/MP3 catalogue finalisation.

**Architecture:** The Bun server manages files, job state, and product events. An `AceStepEngine` maps semantic product requests to the official local ACE-Step 1.5 REST API running on loopback through PyTorch MPS.

**Tech Stack:** Bun, Hono, Drizzle, SQLite, Zod, FFmpeg, FFprobe, ACE-Step 1.5 REST API, Python 3.12, `uv`, Apple MPS

## Global Constraints

- Complete the foundation plan first.
- Target ACE-Step 1.5 tag `v0.1.8`, commit `dce621408bee8c31b4fcf4811682eb9359e1bc94`.
- Bind the ACE-Step REST service to `127.0.0.1`; never expose it to the LAN.
- Use the ACE-Step PyTorch LM backend on Apple Silicon. Do not configure vLLM on macOS.
- Generate 10 to 600 seconds directly. Do not stitch 30-second clips.
- Keep Inspired By mapped to reference-audio conditioning and Remix mapped to source-audio cover conditioning.
- Stream durable product events, not fabricated audio chunks or percentages.
- Preserve reference originals, store generated WAV masters, and create MP3 playback copies.
- Tests use fake engines and generated sine-wave fixtures. They never load model weights.

---

## Planned File Structure

```text
apps/server/src/
  engine/
    music-engine.ts                  Stable semantic engine interface
    ace-step-client.ts               Official REST API client and field mapping
    fake-engine.ts                   Deterministic test engine
  features/
    media/
      ffmpeg.ts                      Probe, normalise, encode, and peak extraction
      managed-paths.ts               Data-root path safety
      routes.ts                      Range and download endpoints
    references/
      service.ts
      routes.ts
    models/
      manifest.ts                    Pinned ACE-Step source and model choices
      command-runner.ts              Injectable process execution
      installer.ts                   Clone, uv sync, health, and progress
      process-manager.ts             Start and stop local API server
      routes.ts
    generations/
      service.ts                     Transactional request creation
      job-runner.ts                  Claim, poll, finalise, and recover
      event-stream.ts                Replay plus live SSE
      routes.ts
      finalise-track.ts
      recovery.ts
  runtime/
    event-notifier.ts                In-process wakeup only, SQLite is source of truth
apps/server/test/
  fixtures.ts                        Shared temporary DB, audio, and fetch helpers
  references.test.ts
  ace-step-client.test.ts
  model-installer.test.ts
  generations.test.ts
  event-stream.test.ts
  media-routes.test.ts
services/inference/
  ace-step.lock.json                 Reproducible upstream runtime manifest
  README.md                          Local worker lifecycle and manual diagnostics
```

### Task 1: Managed Media Paths and FFmpeg Adapter

**Files:**
- Create: `apps/server/src/features/media/managed-paths.ts`
- Create: `apps/server/src/features/media/ffmpeg.ts`
- Modify: `apps/server/test/fixtures.ts`
- Test: `apps/server/test/media.test.ts`
- Modify: `apps/server/src/config.ts`

**Interfaces:**
- Produces: `ManagedPaths`
- Produces: `probeAudio(path: string): Promise<AudioProbe>`
- Produces: `normaliseReference(input: string, output: string): Promise<void>`
- Produces: `encodeMp3(input: string, output: string): Promise<void>`
- Produces: `extractWaveformPeaks(input: string, bins: number): Promise<number[]>`
- Produces test helpers `runProcess(args: string[]): Promise<void>` and `sineWaveFile(name: string): Promise<File>`

- [ ] **Step 1: Write failing managed-path tests**

```ts
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { ManagedPaths } from "../src/features/media/managed-paths";

describe("ManagedPaths", () => {
  it("resolves track files inside the configured data root", () => {
    const paths = new ManagedPaths("/tmp/music-creator-test");
    expect(paths.trackMaster("track-1")).toBe(
      "/tmp/music-creator-test/tracks/track-1/master.wav",
    );
  });

  it("rejects traversal outside the data root", () => {
    const paths = new ManagedPaths("/tmp/music-creator-test");
    expect(() => paths.assertManaged(join(paths.root, "../escape.wav"))).toThrow(
      "PATH_OUTSIDE_DATA_ROOT",
    );
  });
});
```

- [ ] **Step 2: Write the failing FFmpeg round-trip test**

Generate a one-second sine-wave WAV in the test with:

```ts
await runProcess([
  "ffmpeg",
  "-hide_banner",
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=1",
  "-ar",
  "48000",
  "-ac",
  "2",
  fixturePath,
]);
```

Assert that `probeAudio` reports approximately one second, two channels, and 48 kHz; `encodeMp3` creates a non-empty file; and `extractWaveformPeaks(path, 64)` returns exactly 64 values between 0 and 1.

- [ ] **Step 3: Run tests and verify missing-module failures**

Run: `bun test apps/server/test/media.test.ts`

Expected: FAIL because the media modules do not exist.

- [ ] **Step 4: Implement safe process execution and media functions**

Use `Bun.spawn` with argument arrays and no shell. Capture stderr, enforce exit code zero, and throw `DomainError("MEDIA_COMMAND_FAILED", ...)` with the command name and bounded stderr.

Normalisation command:

```ts
[
  "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
  "-i", input,
  "-ar", "48000",
  "-ac", "2",
  "-c:a", "pcm_s16le",
  output,
]
```

MP3 command:

```ts
[
  "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
  "-i", input,
  "-c:a", "libmp3lame",
  "-b:a", "256k",
  output,
]
```

For peaks, stream mono 8 kHz `f32le` samples from FFmpeg, calculate the maximum absolute sample in each proportional bin, and normalise by the global maximum. Return zero-filled bins for silence.

- [ ] **Step 5: Verify and commit**

Run:

```bash
bun test apps/server/test/media.test.ts
bun run typecheck
git diff --check
```

Expected: all media tests pass.

```bash
git add apps/server/src/features/media apps/server/src/test apps/server/test/media.test.ts apps/server/src/config.ts
git commit -m "feat: add managed audio processing"
```

### Task 2: Reference Upload Service and API

**Files:**
- Create: `apps/server/src/features/references/service.ts`
- Create: `apps/server/src/features/references/routes.ts`
- Test: `apps/server/test/references.test.ts`
- Modify: `apps/server/src/app.ts`
- Modify: `packages/database/src/repositories/references.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Produces: `ReferenceService.store(file: File): Promise<ReferenceRecord>`
- Produces: `POST /api/references` multipart field `file`
- Produces: `GET /api/references/:id`
- Consumes: `ManagedPaths`, audio probe, normalisation, and `ReferenceRepository`

- [ ] **Step 1: Write the failing upload API test**

```ts
it("stores an original and normalised reference", async () => {
  const form = new FormData();
  form.append("file", await sineWaveFile("night-drive.wav"));
  const response = await app.request("/api/references", {
    method: "POST",
    body: form,
  });

  expect(response.status).toBe(201);
  const reference = await response.json();
  expect(reference).toMatchObject({
    originalName: "night-drive.wav",
    mimeType: "audio/wav",
  });
  expect(reference.durationSeconds).toBeGreaterThan(0.9);
  expect(await Bun.file(reference.originalPathForTest).exists()).toBe(true);
  expect(await Bun.file(reference.normalisedPathForTest).exists()).toBe(true);
});
```

Also test missing file, unsupported file, empty file, and duplicate SHA-256. Duplicate content must share physical files while receiving a distinct attachment record.

- [ ] **Step 2: Run the test and confirm a 404 or missing-module failure**

Run: `bun test apps/server/test/references.test.ts`

Expected: FAIL because the route is not registered.

- [ ] **Step 3: Implement reference storage**

Write uploads to a random staging filename, calculate SHA-256 with `Bun.CryptoHasher`, probe before moving, and enforce a 500 MB maximum. Move the original to `references/originals/<sha256>.<ext>` and the normalised copy to `references/normalised/<sha256>.wav`.

Accept WAV, MP3, M4A, AAC, and FLAC after FFprobe confirms an audio stream. Treat MIME type and filename extension only as preliminary hints, never as proof of format.

Return public metadata only. Do not return absolute file paths outside a test-only application factory.

- [ ] **Step 4: Implement Hono routes and error translation**

Parse `await context.req.parseBody()`, require `body.file instanceof File`, and translate these domain codes:

```ts
const statusByCode = {
  REFERENCE_FILE_REQUIRED: 400,
  REFERENCE_TOO_LARGE: 413,
  UNSUPPORTED_AUDIO: 415,
  INVALID_AUDIO: 422,
} as const;
```

- [ ] **Step 5: Verify and commit**

Run:

```bash
bun test apps/server/test/references.test.ts
bun run check
```

Expected: all upload and deduplication tests pass.

```bash
git add apps/server/src/features/references apps/server/test/references.test.ts apps/server/src/app.ts packages/database
git commit -m "feat: store local reference audio"
```

### Task 3: ACE-Step Semantic Engine Adapter

**Files:**
- Create: `apps/server/src/engine/music-engine.ts`
- Create: `apps/server/src/engine/ace-step-client.ts`
- Create: `apps/server/src/engine/fake-engine.ts`
- Test: `apps/server/test/ace-step-client.test.ts`

**Interfaces:**
- Produces: `MusicEngine`
- Produces: `AceStepEngine`
- Produces: `FakeMusicEngine`

Use this exact stable interface:

```ts
export type EngineCapabilities = {
  modes: Array<"create" | "inspired" | "remix">;
  minDurationSeconds: number;
  maxDurationSeconds: number;
  models: Array<{ id: string; name: string }>;
  cancellation: "supported" | "unsupported";
};

export type EngineHealth = {
  status: "ready" | "starting" | "unavailable";
  device?: string;
  modelId?: string;
  message?: string;
};

export type EngineGenerationRequest = {
  mode: "create" | "inspired" | "remix";
  prompt: string;
  composition: "instrumental" | "song";
  durationSeconds: number;
  quality: "draft" | "balanced" | "high";
  referencePath?: string;
  sourcePath?: string;
  sourceInfluence?: number;
  lyrics?: string;
  lyricsMode?: "none" | "written" | "automatic";
  language?: string;
  bpm?: number;
  key?: string;
  timeSignature?: string;
  seed?: number;
  modelId?: string;
  outputDirectory?: string;
};

export type EngineCompositionPlan = {
  caption: string;
  lyrics?: string;
  bpm?: number;
  key?: string;
  timeSignature?: string;
  durationSeconds: number;
  language?: string;
  summary: string;
};

export type EngineJobStatus =
  | {
      state: "queued" | "planning" | "generating";
      progress?: number;
      planSummary?: string;
    }
  | {
      state: "completed";
      outputPath: string;
      metadata: Record<string, unknown>;
    }
  | {
      state: "failed";
      code: string;
      message: string;
    };

export interface MusicEngine {
  capabilities(signal?: AbortSignal): Promise<EngineCapabilities>;
  health(signal?: AbortSignal): Promise<EngineHealth>;
  plan(
    request: EngineGenerationRequest,
    signal?: AbortSignal,
  ): Promise<EngineCompositionPlan>;
  generate(
    request: EngineGenerationRequest,
    plan: EngineCompositionPlan,
    signal?: AbortSignal,
  ): Promise<{ engineJobId: string }>;
  status(
    engineJobId: string,
    signal?: AbortSignal,
  ): Promise<EngineJobStatus>;
  cancel(engineJobId: string): Promise<"cancelled" | "unsupported">;
}
```

- [ ] **Step 1: Write request-mapping tests with an injected fetch**

Define these local test helpers:

```ts
function releaseTaskResponse(taskId: string) {
  return {
    data: { task_id: taskId, status: "queued", queue_position: 1 },
    code: 200,
    error: null,
    timestamp: 1_785_000_000_000,
    extra: null,
  };
}

function captureJsonFetch(captured: unknown[], responseBody: unknown) {
  return async (_input: RequestInfo | URL, init?: RequestInit) => {
    captured.push(JSON.parse(String(init?.body ?? "{}")));
    return Response.json(responseBody);
  };
}

function formatInputFetch(
  calls: Array<{ url: string; body: unknown }>,
  data: Record<string, unknown>,
) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://127.0.0.1:8001");
    calls.push({
      url: url.pathname,
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    return Response.json({
      data,
      code: 200,
      error: null,
      timestamp: 1_785_000_000_000,
      extra: null,
    });
  };
}

const planFixture: EngineCompositionPlan = {
  caption: "Nocturnal UK garage, clipped drums, hazy pads",
  bpm: 132,
  key: "F minor",
  timeSignature: "4",
  durationSeconds: 300,
  summary: "132 BPM in F minor, clipped drums, and a five-minute arc.",
};
```

```ts
it("uses the local LM formatting endpoint for the composition plan", async () => {
  const calls: Array<{ url: string; body: unknown }> = [];
  const engine = new AceStepEngine({
    baseUrl: "http://127.0.0.1:8001",
    fetch: formatInputFetch(calls, {
      caption: "Nocturnal UK garage, clipped drums, hazy pads",
      lyrics: "",
      bpm: 132,
      key_scale: "F minor",
      time_signature: "4",
      duration: 300,
      vocal_language: "en",
    }),
  });

  const plan = await engine.plan({
    mode: "create",
    prompt: "Nocturnal UK garage",
    composition: "instrumental",
    durationSeconds: 300,
    quality: "high",
  });

  expect(calls[0]).toMatchObject({ url: "/format_input" });
  expect(plan).toMatchObject({
    bpm: 132,
    key: "F minor",
    durationSeconds: 300,
  });
});

it("maps Inspired By to global reference conditioning", async () => {
  const captured: unknown[] = [];
  const engine = new AceStepEngine({
    baseUrl: "http://127.0.0.1:8001",
    fetch: captureJsonFetch(captured, releaseTaskResponse("engine-1")),
  });

  await engine.generate(
    {
      mode: "inspired",
      prompt: "Warm tape soul",
      composition: "instrumental",
      durationSeconds: 300,
      quality: "high",
      referencePath: "/managed/reference.wav",
    },
    planFixture,
  );

  expect(captured[0]).toMatchObject({
    prompt: "Warm tape soul",
    lyrics: "[Instrumental]",
    task_type: "text2music",
    reference_audio_path: "/managed/reference.wav",
    audio_duration: 300,
    thinking: true,
    lm_backend: "pt",
  });
});

it("maps Remix to cover conditioning", async () => {
  const captured: unknown[] = [];
  const engine = new AceStepEngine({
    baseUrl: "http://127.0.0.1:8001",
    fetch: captureJsonFetch(captured, releaseTaskResponse("engine-2")),
  });

  await engine.generate(
    {
      mode: "remix",
      prompt: "Rework this source as a jazz trio",
      composition: "song",
      durationSeconds: 180,
      quality: "high",
      sourcePath: "/managed/source.wav",
      sourceInfluence: 0.65,
      lyrics: "[Verse]\nNew words for a new arrangement",
    },
    { ...planFixture, durationSeconds: 180 },
  );

  expect(captured[0]).toMatchObject({
    task_type: "cover",
    src_audio_path: "/managed/source.wav",
    audio_cover_strength: 0.65,
    audio_duration: 180,
  });
});
```

Also test Create, written lyrics, automatic lyrics, API error wrappers, query status `0`, `1`, and `2`, and malformed responses.

- [ ] **Step 2: Run the adapter tests and verify failure**

Run: `bun test apps/server/test/ace-step-client.test.ts`

Expected: FAIL because the engine modules do not exist.

- [ ] **Step 3: Implement official API calls**

Use:

- `GET /health` for health
- `GET /v1/models` and `GET /v1/stats` for capabilities
- `POST /format_input` for the local LM composition plan
- `POST /release_task` for submission
- `POST /query_result` with a task ID list for status
- `GET /v1/audio?path=...` only when the result file is not already in the shared local filesystem

Parse the official response wrapper with Zod. Treat status `0` as running, `1` as completed, and `2` as failed. Never accept an audio path outside the configured ACE-Step output directory.

- [ ] **Step 4: Implement deterministic fake generation**

`FakeMusicEngine.plan` returns deterministic metadata and a readable summary. `generate` stores an in-memory job and returns immediately. `status` advances through generating and completed based on poll count. On completion it generates a short valid WAV with FFmpeg into the configured staging directory. Allow tests to configure failure and delay.

- [ ] **Step 5: Verify and commit**

Run:

```bash
bun test apps/server/test/ace-step-client.test.ts
bun run typecheck
```

Expected: all mapping and response tests pass.

```bash
git add apps/server/src/engine apps/server/test/ace-step-client.test.ts
git commit -m "feat: adapt ACE-Step generation API"
```

### Task 4: Reproducible ACE-Step Installation and Process Management

**Files:**
- Create: `services/inference/ace-step.lock.json`
- Create: `services/inference/README.md`
- Create: `apps/server/src/features/models/manifest.ts`
- Create: `apps/server/src/features/models/command-runner.ts`
- Create: `apps/server/src/features/models/installer.ts`
- Create: `apps/server/src/features/models/process-manager.ts`
- Create: `apps/server/src/features/models/routes.ts`
- Test: `apps/server/test/model-installer.test.ts`
- Modify: `apps/server/src/app.ts`

**Interfaces:**
- Produces: `ModelInstaller.installAceStep(onProgress): Promise<ModelInstallation>`
- Produces: `AceStepProcessManager.start(): Promise<EngineHealth>`
- Produces setup and model endpoints from the design specification

- [ ] **Step 1: Create the pinned runtime manifest**

```json
{
  "repository": "https://github.com/ace-step/ACE-Step-1.5.git",
  "ref": "v0.1.8",
  "commit": "dce621408bee8c31b4fcf4811682eb9359e1bc94",
  "python": "3.12",
  "host": "127.0.0.1",
  "port": 8001,
  "lmBackend": "pt"
}
```

- [ ] **Step 2: Write failing command-plan tests**

Inject `CommandRunner` and assert that a clean install executes exact argument arrays:

```ts
expect(commands).toEqual([
  ["git", "clone", "--branch", "v0.1.8", "--depth", "1", repository, installDir],
  ["git", "-C", installDir, "rev-parse", "HEAD"],
  ["uv", "sync", "--project", installDir, "--python", "3.12"],
]);
```

Assert that a mismatched commit fails with `MODEL_SOURCE_MISMATCH`. Assert that missing `git`, `uv`, `ffmpeg`, or `ffprobe` returns a named prerequisite failure.

- [ ] **Step 3: Implement installation without a shell**

Use `Bun.spawn` argument arrays. Stream bounded stdout and stderr lines into durable model-installation progress events. Install into `<data-root>/runtime/ace-step-v0.1.8`. Never delete an existing non-empty directory automatically.

- [ ] **Step 4: Implement local process management**

Start:

```ts
[
  "uv", "run", "--project", installDir, "acestep-api",
  "--host", "127.0.0.1",
  "--port", "8001",
]
```

Set `ACESTEP_LM_BACKEND=pt`, configured model paths, and the managed output directory. Poll health with exponential backoff for up to 120 seconds. Capture logs under `data/logs/ace-step.log`. On Bun shutdown, send `SIGTERM`, wait five seconds, then use `SIGKILL` only for the child process if it has not exited.

- [ ] **Step 5: Add setup routes**

Implement:

- `GET /api/setup`
- `POST /api/setup/models/ace-step/install`
- `POST /api/setup/models/ace-step/start`
- `POST /api/setup/benchmark`

Return `409` when an install or benchmark is already running.

- [ ] **Step 6: Verify and commit**

Run:

```bash
bun test apps/server/test/model-installer.test.ts
bun run check
```

Expected: command-plan, prerequisite, commit-verification, and process-lifecycle tests pass with an injected runner.

```bash
git add services/inference apps/server/src/features/models apps/server/test/model-installer.test.ts apps/server/src/app.ts
git commit -m "feat: manage local ACE-Step runtime"
```

### Task 5: Durable Generation Runner and Replayable SSE

**Files:**
- Create: `apps/server/src/runtime/event-notifier.ts`
- Create: `apps/server/src/features/generations/service.ts`
- Create: `apps/server/src/features/generations/job-runner.ts`
- Create: `apps/server/src/features/generations/event-stream.ts`
- Create: `apps/server/src/features/generations/recovery.ts`
- Create: `apps/server/src/features/generations/routes.ts`
- Test: `apps/server/test/generations.test.ts`
- Test: `apps/server/test/event-stream.test.ts`
- Modify: `apps/server/src/app.ts`
- Modify: `apps/server/src/index.ts`
- Modify: `packages/database/src/repositories/jobs.ts`

**Interfaces:**
- Produces: `GenerationService.enqueue(request): GenerationCreated`
- Produces: `JobRunner.start()` and `JobRunner.stop()`
- Produces: `GET /api/conversations/:id/events`
- Produces generation create, status, retry, and cancel routes

- [ ] **Step 1: Write the failing generation API test**

Create a conversation, enqueue a generation, and assert:

```ts
expect(response.status).toBe(202);
expect(await response.json()).toMatchObject({
  job: { status: "queued" },
  assistantMessage: { status: "streaming" },
});
expect(await jobs.countByStatus("queued")).toBe(1);
expect(await events.listAfter(conversationId, 0)).toHaveLength(2);
```

The events must be `message.created` and `job.queued` with sequences 1 and 2.

- [ ] **Step 2: Write the failing SSE replay test**

Seed events with sequences 1 through 3. Request the event route with `Last-Event-ID: 1`. Read the first two SSE frames and assert IDs `2` and `3`, correct event names, JSON data, and a later heartbeat.

- [ ] **Step 3: Run both tests and verify failure**

Run: `bun test apps/server/test/generations.test.ts apps/server/test/event-stream.test.ts`

Expected: FAIL because generation routes and event streaming do not exist.

- [ ] **Step 4: Implement transactional enqueue and routes**

Implement:

- `POST /api/generations`
- `GET /api/generations/:id`
- `POST /api/generations/:id/cancel`
- `POST /api/generations/:id/retry`
- `GET /api/conversations/:id/events`

Use Hono `streamSSE`. Replay database events after the last ID, subscribe to `EventNotifier`, and write heartbeats every 15 seconds. Unsubscribe through `stream.onAbort`.

- [ ] **Step 5: Implement the single-concurrency runner**

The runner must:

1. Atomically claim the oldest queued job.
2. Resolve its reference path.
3. Call `MusicEngine.plan` and append `job.plan_ready` with the structured summary.
4. Submit the request and plan to `MusicEngine.generate`.
5. Poll at one-second intervals.
6. Append stage events only when the stage changes.
7. Finalise a completed result.
8. Mark failures with stable codes.
9. Wake immediately when a new job is queued.

Cancellation behavior:

- Queued jobs transition directly to cancelled.
- Running jobs call `engine.cancel`.
- If cancellation is unsupported, record `cancel_requested_at`, suppress catalogue finalisation, and mark cancelled when the engine finishes.

- [ ] **Step 6: Implement restart recovery**

At startup:

- Move `loading_model`, `planning`, `generating`, `encoding`, and `cataloguing` jobs to `failed`.
- Use error code `APPLICATION_RESTARTED`.
- Append a `job.failed` event.
- Preserve the request so Retry can create a new attempt linked through `attempt_of_job_id`.
- Leave queued jobs queued.

- [ ] **Step 7: Verify and commit**

Run:

```bash
bun test apps/server/test/generations.test.ts apps/server/test/event-stream.test.ts
bun run check
```

Expected: queue, replay, heartbeat, cancellation, retry, and recovery tests pass.

```bash
git add apps/server/src/runtime apps/server/src/features/generations apps/server/test packages/database
git commit -m "feat: run durable streamed generation jobs"
```

### Task 6: Track Finalisation, Waveform Data, and Audio Routes

**Files:**
- Create: `apps/server/src/features/generations/finalise-track.ts`
- Create: `apps/server/src/features/media/routes.ts`
- Test: `apps/server/test/media-routes.test.ts`
- Modify: `apps/server/src/app.ts`
- Modify: `packages/database/src/schema.ts`
- Modify: `packages/database/src/repositories/tracks.ts`
- Create: a new Drizzle migration

**Interfaces:**
- Produces: `finaliseTrack(job, engineResult): Promise<Track>`
- Produces: `GET /api/tracks/:id/audio/:format`
- Produces: `GET /api/tracks/:id/download/:format`

- [ ] **Step 1: Write the failing finalisation and range tests**

Finalisation assertions:

```ts
expect(track).toMatchObject({
  generationMode: "create",
  compositionType: "instrumental",
  durationSeconds: expect.any(Number),
});
expect(track.waveformPeaks).toHaveLength(320);
expect(await Bun.file(paths.trackMaster(track.id)).exists()).toBe(true);
expect(await Bun.file(paths.trackPlayback(track.id)).exists()).toBe(true);
```

Range assertions:

```ts
const response = await app.request(`/api/tracks/${track.id}/audio/mp3`, {
  headers: { Range: "bytes=0-99" },
});
expect(response.status).toBe(206);
expect(response.headers.get("accept-ranges")).toBe("bytes");
expect(response.headers.get("content-range")).toMatch(/^bytes 0-99\//);
expect((await response.arrayBuffer()).byteLength).toBe(100);
```

- [ ] **Step 2: Run tests and verify failure**

Run: `bun test apps/server/test/media-routes.test.ts`

Expected: FAIL because finalisation and media routes do not exist.

- [ ] **Step 3: Implement staged finalisation**

Copy the engine output to `staging/<job-id>/master.wav`, probe and validate it, generate 320 waveform peaks, encode MP3, create the track directory, then atomically rename completed files into place. Insert the track and transition the job to completed in one database transaction only after both files exist.

Use the engine metadata title when it is a non-empty string of at most 120 characters. Otherwise derive a title from the first meaningful prompt phrase, capped at 60 characters, and fall back to `Untitled track`.

Store peaks as a compact JSON array in a new non-null `tracks.waveform_peaks_json` column.

- [ ] **Step 4: Implement RFC 7233 single-range responses**

Support full responses and one `bytes=start-end` range. Return:

- `206` with `Content-Range` for valid ranges
- `416` with `Content-Range: bytes */<size>` for invalid ranges
- `404` for missing or trashed tracks
- `Content-Disposition: attachment` only on download routes

Resolve every file through `ManagedPaths.assertManaged`.

- [ ] **Step 5: Verify milestone and commit**

Run:

```bash
bunx drizzle-kit generate --config packages/database/drizzle.config.ts
bun test apps/server/test/media-routes.test.ts
bun run check
git diff --check
```

Expected: finalisation and byte-range tests pass, and the complete suite remains green.

```bash
git add apps/server/src/features/generations/finalise-track.ts apps/server/src/features/media/routes.ts apps/server/test/media-routes.test.ts packages/database
git commit -m "feat: catalogue generated audio"
```

## Milestone Acceptance

- References upload, validate, deduplicate, and normalise locally.
- Create, Inspired By, and Remix map to the correct ACE-Step 1.5 fields.
- The setup API can install and start the pinned local worker using PyTorch MPS.
- Generation jobs persist, recover, retry, and stream replayable events.
- Completed WAV and MP3 files are catalogued with waveform peaks.
- Chat and player clients can seek through standards-compliant range responses.
- All automated tests pass without model downloads.
