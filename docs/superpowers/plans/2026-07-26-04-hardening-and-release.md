# Music Creator Hardening and Local Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden recovery, accessibility, privacy, storage, diagnostics, and real Apple Silicon inference, then produce a verified local v1 release.

**Architecture:** Failure paths remain durable and observable through stable error codes and diagnostic IDs. Automated tests use the fake engine, while an explicit opt-in smoke command verifies the installed ACE-Step worker and MPS hardware.

**Tech Stack:** Bun, React, Hono, SQLite, Playwright, axe-core, FFmpeg, ACE-Step 1.5, Apple MPS

## Global Constraints

- Complete the first three implementation plans.
- Keep all user data local and telemetry absent.
- Never delete managed media without explicit target resolution and confirmation.
- Do not expose raw worker traces in normal UI.
- Do not claim success without running the full automated suite.
- The real-model smoke test is opt-in and must never run during ordinary unit or browser tests.
- Preserve dark-only styling, keyboard focus, reduced motion, and WCAG AA contrast.

---

## Planned File Structure

```text
apps/server/src/
  diagnostics/
    diagnostic-id.ts
    logger.ts
  features/
    generations/error-mapping.ts
    storage/cleanup.ts
    storage/routes.ts
  scripts/
    smoke-real-engine.ts
  test/
    recovery.test.ts
    storage.test.ts
apps/web/src/
  components/
    app-error-boundary.tsx
    empty-state.tsx
    status-announcer.tsx
  test/
    accessibility.test.tsx
  e2e/
    recovery.spec.ts
    accessibility.spec.ts
scripts/
  verify.sh
README.md
docs/
  local-setup.md
  troubleshooting.md
  data-and-privacy.md
```

### Task 1: Stable Diagnostics, Retry, and Recovery UX

**Files:**
- Create: `apps/server/src/diagnostics/diagnostic-id.ts`
- Create: `apps/server/src/diagnostics/logger.ts`
- Create: `apps/server/src/features/generations/error-mapping.ts`
- Test: `apps/server/test/recovery.test.ts`
- Create: `apps/web/src/components/app-error-boundary.tsx`
- Create: `apps/web/src/components/status-announcer.tsx`
- Create: `apps/web/e2e/recovery.spec.ts`
- Modify: generation runner, routes, and progress components

**Interfaces:**
- Produces: `toPublicGenerationError(error): PublicError`
- Produces: `createDiagnosticId(): string`
- Produces: consistent Retry, Models, Storage, and Copy details actions

- [x] **Step 1: Write failing public-error mapping tests**

Define `domainFailure(code)` in the test as:

```ts
function domainFailure(code: string) {
  return new DomainError(code, `Internal ${code} test failure.`, {
    jobId: "018ff95e-0f1f-7ba0-a453-d92a96987d3e",
  });
}
```

```ts
it.each([
  ["MODEL_UNAVAILABLE", 503, "Open Models to install or start the local model."],
  ["INSUFFICIENT_MEMORY", 507, "Retry with the recommended smaller model."],
  ["DISK_FULL", 507, "Free local storage before retrying."],
  ["INVALID_AUDIO", 422, "Choose a supported, playable audio file."],
  ["APPLICATION_RESTARTED", 409, "Retry this generation from its saved request."],
])("maps %s to an actionable response", (code, status, action) => {
  expect(toPublicGenerationError(domainFailure(code))).toMatchObject({
    code,
    status,
    action,
    diagnosticId: expect.stringMatching(/^MC-[A-Z0-9]{8}$/),
  });
});
```

- [x] **Step 2: Run the test and verify failure**

Run: `bun test apps/server/test/recovery.test.ts`

Expected: FAIL because diagnostic and mapping modules do not exist.

- [x] **Step 3: Implement structured local logging**

Write JSON lines to `data/logs/app.log` with timestamp, level, diagnostic ID, code, job ID, and bounded context. Redact prompts, lyrics, absolute user paths, and API tokens. Rotate when the file reaches 20 MB and keep five files.

- [x] **Step 4: Implement recovery UI**

Every failed generation must show:

- Short cause
- Specific next action
- Diagnostic ID
- Copy details
- Retry when the request remains valid
- Models link for model failures
- Storage link for disk failures

Use a polite ARIA live announcer for terminal state only. Do not announce every progress tick.

- [x] **Step 5: Add restart and worker-failure browser tests**

Use test-only fake-engine controls to fail the worker, restart the Bun server, reload the conversation, retry, and observe a completed replacement attempt linked to the original.

- [x] **Step 6: Verify and commit**

Run:

```bash
bun test apps/server/test/recovery.test.ts
bunx playwright test apps/web/e2e/recovery.spec.ts
bun run check
```

Expected: mapping, restart, worker-failure, and retry flows pass.

```bash
git add apps/server/src/diagnostics apps/server/src/features/generations apps/server/test/recovery.test.ts apps/web/src/components apps/web/e2e/recovery.spec.ts
git commit -m "feat: harden generation recovery"
```

### Task 2: Safe Storage Cleanup and Provenance

**Files:**
- Create: `apps/server/src/features/storage/cleanup.ts`
- Create: `apps/server/src/features/storage/routes.ts`
- Test: `apps/server/test/storage.test.ts`
- Modify: track and reference repositories
- Modify: Settings and track-detail components

**Interfaces:**
- Produces: `StorageService.summary(): StorageSummary`
- Produces: `StorageService.emptyTrash(ids: string[]): CleanupResult`
- Produces: `GET /api/storage`
- Produces: `POST /api/storage/empty-trash`

- [x] **Step 1: Write failing cleanup safety tests**

Define `seedTrack` and `seedTrashedTrack` in `apps/server/test/fixtures.ts`. Each helper must create media files inside a temporary managed root, insert a completed job and track row, and return the public track plus resolved test paths. `seedTrashedTrack(input)` calls `seedTrack({ ...input, trashed: true })`.

```ts
it("deletes only trashed tracks selected by ID", async () => {
  const active = await seedTrack({ trashed: false });
  const trashed = await seedTrack({ trashed: true });

  const result = await storage.emptyTrash([trashed.id]);

  expect(result.deletedTrackIds).toEqual([trashed.id]);
  expect(await Bun.file(active.wavPath).exists()).toBe(true);
  expect(await Bun.file(trashed.wavPath).exists()).toBe(false);
});

it("refuses any resolved path outside the data root", async () => {
  const track = await seedTrashedTrack({ wavPath: "../../outside.wav" });
  await expect(storage.emptyTrash([track.id])).rejects.toMatchObject({
    code: "PATH_OUTSIDE_DATA_ROOT",
  });
});
```

- [x] **Step 2: Run the test and verify failure**

Run: `bun test apps/server/test/storage.test.ts`

Expected: FAIL because the storage service does not exist.

- [x] **Step 3: Implement two-phase permanent deletion**

Inside a transaction, mark selected trash rows as `deleting`. Resolve and validate every path. Remove only explicit files and then their empty track directory. Delete rows only after filesystem success. On partial failure, retain the row with `deletion_failed` and its diagnostic ID.

- [x] **Step 4: Implement storage summary and provenance display**

Return bytes for models, references, tracks, staging, logs, and trash. Track detail must state Create, Inspired By, or Remix; reference filename; prompt; model; seed; and generation time. Do not claim legal ownership.

- [x] **Step 5: Verify and commit**

Run:

```bash
bun test apps/server/test/storage.test.ts
bun run check
```

Expected: cleanup safety, summary, and partial-failure tests pass.

```bash
git add apps/server/src/features/storage apps/server/test/storage.test.ts packages/database apps/web/src/features
git commit -m "feat: add safe local storage management"
```

### Task 3: Accessibility, Responsive Behavior, and Performance

**Files:**
- Create: `apps/web/src/test/accessibility.test.tsx`
- Create: `apps/web/e2e/accessibility.spec.ts`
- Modify: affected web components and styles
- Modify: `playwright.config.ts`

**Interfaces:**
- Produces: automated WCAG checks for primary routes
- Produces: keyboard and reduced-motion browser coverage

- [x] **Step 1: Add failing axe checks**

Use `@axe-core/playwright` on new track, active generation, completed track, catalogue, track detail, Models, Settings, and trash. Fail on any serious or critical violation.

- [x] **Step 2: Add keyboard journey**

The browser test must:

1. Open New track.
2. Reach every composer control using Tab and Shift+Tab.
3. Open and close the generation sheet with keyboard controls.
4. Submit using the keyboard.
5. Play, pause, and seek the completed track.
6. Navigate to catalogue through the rail.
7. Open and close track detail.
8. Verify focus returns to the initiating control.

- [x] **Step 3: Add reduced-motion and mobile checks**

Emulate `prefers-reduced-motion: reduce` and assert that signal ribbon ambient animation, progress pulse scaling, and sheet spring motion are disabled. At 390 by 844 pixels, assert no horizontal overflow and no overlap between composer, content, and compact player.

- [x] **Step 4: Bound rendering and network work**

Requirements:

- Virtualise conversation lists above 200 messages.
- Paginate catalogue responses at 50 tracks.
- Debounce catalogue search by 250 ms.
- Memoise waveform SVG paths by peak data and dimensions.
- Avoid polling when SSE is healthy.
- Lazy-load catalogue detail and Models route bundles.
- Keep the initial compressed web bundle below 300 KB excluding fonts.

- [x] **Step 5: Verify and commit**

Run:

```bash
bun run --cwd apps/web test -- accessibility.test.tsx
bunx playwright test apps/web/e2e/accessibility.spec.ts apps/web/e2e/responsive.spec.ts
bun run --cwd apps/web build
```

Expected: accessibility and responsive checks pass, and Vite reports the initial bundle under the stated limit.

```bash
git add apps/web
git commit -m "fix: improve accessibility and responsive behavior"
```

### Task 4: Real MPS Smoke Test and Local Documentation

**Files:**
- Create: `apps/server/src/scripts/smoke-real-engine.ts`
- Create: `scripts/verify.sh`
- Create: `README.md`
- Create: `docs/local-setup.md`
- Create: `docs/troubleshooting.md`
- Create: `docs/data-and-privacy.md`
- Modify: root `package.json`

**Interfaces:**
- Produces: `bun run smoke:real`
- Produces: `bun run verify`
- Produces: complete local setup and recovery documentation

- [x] **Step 1: Implement an opt-in real-engine smoke command**

Require `MUSIC_CREATOR_REAL_MODEL_TEST=1`; otherwise exit with:

```text
Real model smoke test skipped. Set MUSIC_CREATOR_REAL_MODEL_TEST=1 to run it.
```

When enabled:

1. Verify `GET /health`.
2. Verify server stats report an MPS or Apple device.
3. Submit a 10-second instrumental with `thinking=true` and `lm_backend=pt`.
4. Poll to completion with a 20-minute timeout.
5. Verify a playable WAV.
6. Submit a second 10-second Inspired By request using a generated reference.
7. Record model, peak unified memory when available, elapsed time, and output paths.
8. Leave outputs in a named smoke-test catalogue conversation.

- [x] **Step 2: Create the bounded verification script**

`scripts/verify.sh` must use `set -euo pipefail` and run:

```bash
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run build
bunx playwright test
git diff --check
```

The script must not run the real model smoke command.

- [x] **Step 3: Write local setup documentation**

`README.md` provides the shortest start path. `docs/local-setup.md` covers Bun, Python 3.12, `uv`, FFmpeg, model installation, MPS verification, data location, development commands, and production-local start commands.

`docs/troubleshooting.md` covers model unavailable, MPS unavailable, insufficient memory, worker start timeout, malformed sample, FFmpeg missing, disk full, application restart, and log locations.

`docs/data-and-privacy.md` states exactly what remains local, when the installer accesses GitHub and model hosting, what provenance is stored, and how permanent deletion works.

- [x] **Step 4: Run automated release verification**

Run:

```bash
bun run verify
git status --short
```

Expected: every automated check passes and only intended documentation and script changes remain.

- [x] **Step 5: Run the real model smoke test on the target Mac**

Run:

```bash
MUSIC_CREATOR_REAL_MODEL_TEST=1 bun run smoke:real
```

Expected: both 10-second MPS renders complete, produce valid WAV files, and write benchmark results.

If the 4B planner or XL model fails due to memory or unsupported MPS operations, run the setup benchmark, select its recommended smaller compatible pair, and rerun the same smoke command. Record the selected default in `docs/local-setup.md`.

- [x] **Step 6: Commit the local v1 release preparation**

```bash
git add README.md docs apps/server/src/scripts scripts package.json bun.lock
git commit -m "docs: prepare local music creator release"
```

## Milestone Acceptance

- Failures expose stable codes, next actions, and local diagnostic IDs.
- Restart, retry, unsupported cancellation, and worker failure are covered.
- Permanent deletion cannot escape managed storage.
- Primary routes pass automated accessibility, keyboard, reduced-motion, and responsive checks.
- The full fake-engine verification suite passes.
- Two opt-in real ACE-Step renders pass through Apple MPS on the target Mac.
- Setup, privacy, storage, and troubleshooting are documented without cloud assumptions.
