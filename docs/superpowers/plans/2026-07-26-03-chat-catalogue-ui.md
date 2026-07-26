# Music Creator Chat and Catalogue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete dark Studio rail experience for streamed generation, sample-conditioned controls, catalogue organisation, and persistent audio playback.

**Architecture:** TanStack Query owns request and cache state, a dedicated conversation stream store applies SSE events, and one playback provider owns the browser audio element across routes. Components consume typed API contracts and never encode ACE-Step-specific request fields.

**Tech Stack:** React, TypeScript, React Router 7, TanStack Query 5, Tailwind CSS v4, shadcn with Base UI, Testing Library, Vitest, Playwright

## Global Constraints

- Complete the foundation and generation-runtime plans first.
- Use the approved Studio rail and dark-only Linear-inspired palette.
- The central conversation remains the dominant surface.
- Common generation controls stay in composer chips; advanced controls use a slide-over panel.
- Clearly separate Create, Inspired By, and Remix.
- Clearly separate Instrumental and Song.
- Do not imply that audio is playable before finalisation.
- Playback must continue across chat and catalogue navigation.
- Use accessible names, keyboard focus, text status, and reduced-motion support.
- Avoid adding a light theme or generic dashboard widgets.

---

## Planned File Structure

```text
apps/web/src/
  api/
    client.ts                         Typed fetch and error parsing
    query-options.ts                  Stable query keys and options
  app/
    providers.tsx
    router.tsx
  features/
    conversations/
      conversation-list.tsx
      conversation-page.tsx
      message-list.tsx
      use-conversation-events.ts
      event-reducer.ts
    generation/
      generation-composer.tsx
      generation-panel.tsx
      mode-selector.tsx
      sample-attachment.tsx
      generation-progress.tsx
    player/
      playback-provider.tsx
      global-player.tsx
      track-card.tsx
      signal-ribbon.tsx
    catalogue/
      catalogue-page.tsx
      catalogue-filters.tsx
      track-list.tsx
      track-detail-sheet.tsx
      trash-page.tsx
    models/
      models-page.tsx
      install-progress.tsx
      benchmark-card.tsx
    settings/
      settings-page.tsx
  lib/
    format.ts
  test/
    render.tsx
    mock-api.ts
    conversation-events.test.ts
    generation-composer.test.tsx
    playback.test.tsx
    catalogue.test.tsx
    models.test.tsx
  e2e/
    generation.spec.ts
    catalogue.spec.ts
    responsive.spec.ts
playwright.config.ts
```

### Task 1: Typed API Client and Test Harness

**Files:**
- Create: `apps/web/src/api/client.ts`
- Create: `apps/web/src/api/query-options.ts`
- Create: `apps/web/src/test/render.tsx`
- Create: `apps/web/src/test/mock-api.ts`
- Modify: `apps/web/src/app/providers.tsx`
- Test: `apps/web/src/test/api-client.test.ts`

**Interfaces:**
- Produces: `apiClient`
- Produces: `queryKeys`
- Produces: `renderApp(ui, options)`
- Produces: `renderProductionApp(options)`
- Consumes response schemas from `@music-creator/contracts`

- [ ] **Step 1: Define deterministic web test helpers**

```ts
export const conversationId = "018ff95e-0f1f-7ba0-a453-d92a96987d3d";
export const jobId = "018ff95e-0f1f-7ba0-a453-d92a96987d3e";
export const trackId = "018ff95e-0f1f-7ba0-a453-d92a96987d3f";

export function jsonFetch(body: unknown, status = 200): typeof fetch {
  return async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
}

export function trackFixture(overrides: Partial<Track> = {}): Track {
  return {
    id: trackId,
    jobId,
    title: "Silver Static",
    durationSeconds: 300,
    bpm: 132,
    key: "F minor",
    compositionType: "instrumental",
    generationMode: "inspired",
    engineId: "ace-step",
    modelId: "acestep-v15-xl-sft",
    waveformPeaks: Array.from({ length: 320 }, (_, index) =>
      Math.abs(Math.sin(index / 12)),
    ),
    isFavourite: false,
    playCount: 0,
    createdAt: 1_785_000_000_000,
    ...overrides,
  };
}

export function assistantStreamingMessageFixture(): Message {
  return {
    id: "018ff95e-0f1f-7ba0-a453-d92a96987d40",
    conversationId,
    role: "assistant",
    content: "",
    status: "streaming",
    createdAt: 1_785_000_000_000,
    updatedAt: 1_785_000_000_000,
  };
}

export function generationEvent(
  input: Pick<GenerationEvent, "sequence" | "type" | "payload">,
): GenerationEvent {
  return generationEventSchema.parse({
    id: crypto.randomUUID(),
    conversationId,
    jobId,
    createdAt: 1_785_000_000_000 + input.sequence,
    ...input,
  });
}
```

`renderApp(ui, options)` renders an isolated element with a memory router. `renderProductionApp(options)` builds the production route tree with a memory history and returns both Testing Library results and the router.

- [ ] **Step 2: Write failing response-validation tests**

```ts
import { describe, expect, it } from "vitest";
import { createApiClient } from "@/api/client";

describe("api client", () => {
  it("returns a parsed conversation", async () => {
    const client = createApiClient({
      fetch: jsonFetch({
        id: "018ff95e-0f1f-7ba0-a453-d92a96987d3d",
        title: "Midnight drive",
        messages: [],
      }),
    });
    await expect(client.getConversation("018ff95e-0f1f-7ba0-a453-d92a96987d3d"))
      .resolves.toMatchObject({ title: "Midnight drive" });
  });

  it("throws an ApiError for a structured server failure", async () => {
    const client = createApiClient({
      fetch: jsonFetch(
        { error: { code: "MODEL_UNAVAILABLE", message: "Install a model." } },
        503,
      ),
    });
    await expect(client.getSetup()).rejects.toMatchObject({
      code: "MODEL_UNAVAILABLE",
      status: 503,
    });
  });
});
```

- [ ] **Step 3: Run the test and verify the missing-module failure**

Run: `bun run --cwd apps/web test -- api-client.test.ts`

Expected: FAIL because `@/api/client` does not exist.

- [ ] **Step 4: Implement schema-validated fetch methods**

Use one internal helper:

```ts
async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const response = await fetchImpl(`${baseUrl}${path}`, init);
  const body = await response.json().catch(() => undefined);
  if (!response.ok) throw ApiError.fromResponse(response.status, body);
  return schema.parse(body);
}
```

Add methods for setup, conversations, references, generations, tracks, favourites, trash, restore, retry, and cancel.

- [ ] **Step 5: Implement isolated QueryClient test rendering**

`renderApp` must create a new `QueryClient` for every test with query and mutation retries disabled. Wrap children in `QueryClientProvider`, `PlaybackProvider`, Tooltip provider, and a memory router.

- [ ] **Step 6: Verify and commit**

Run:

```bash
bun run --cwd apps/web test -- api-client.test.ts
bun run --cwd apps/web typecheck
```

Expected: API success and failure tests pass.

```bash
git add apps/web/src/api apps/web/src/test apps/web/src/app/providers.tsx
git commit -m "feat: add typed web API client"
```

### Task 2: Conversation Event Reducer and SSE Reconnection

**Files:**
- Create: `apps/web/src/features/conversations/event-reducer.ts`
- Create: `apps/web/src/features/conversations/use-conversation-events.ts`
- Test: `apps/web/src/test/conversation-events.test.ts`

**Interfaces:**
- Produces: `reduceConversationEvent(state, event): ConversationStreamState`
- Produces: `initialConversationStreamState`
- Produces: `useConversationEvents(conversationId)`
- Consumes: `GenerationEvent`

- [ ] **Step 1: Write failing reducer tests**

```ts
it("applies duplicate events only once", () => {
  const event = generationEvent({
    sequence: 4,
    type: "job.stage_changed",
    payload: { jobId: "job-1", stage: "generating" },
  });
  const once = reduceConversationEvent(initialState, event);
  const twice = reduceConversationEvent(once, event);
  expect(twice).toEqual(once);
});

it("replaces progress with the completed track", () => {
  const streaming = reduceConversationEvent(
    initialConversationStreamState,
    generationEvent({
      sequence: 1,
      type: "message.created",
      payload: { message: assistantStreamingMessageFixture() },
    }),
  );
  const completed = reduceConversationEvent(
    streaming,
    generationEvent({
      sequence: 8,
      type: "track.created",
      payload: { track: trackFixture({ title: "Silver Static" }) },
    }),
  );
  expect(completed.tracks["track-1"]?.title).toBe("Silver Static");
  expect(completed.jobs["job-1"]?.status).toBe("completed");
});
```

- [ ] **Step 2: Run the reducer test and verify failure**

Run: `bun run --cwd apps/web test -- conversation-events.test.ts`

Expected: FAIL because the reducer does not exist.

- [ ] **Step 3: Implement deterministic event reduction**

State must include `lastSequence`, message records, job summaries, track records, and connection state. Ignore any event whose sequence is less than or equal to `lastSequence`. Handle every event type from the contract in an exhaustive switch and use `assertNever` for compile-time coverage.

- [ ] **Step 4: Implement EventSource lifecycle**

Open:

```ts
new EventSource(
  `/api/conversations/${conversationId}/events?after=${lastSequence}`,
);
```

Register named event listeners, parse with `generationEventSchema`, and reconnect with backoff delays of 1, 2, 4, 8, then 15 seconds. Reset backoff after any valid event. Close the source when the conversation changes or the component unmounts.

- [ ] **Step 5: Verify and commit**

Run:

```bash
bun run --cwd apps/web test -- conversation-events.test.ts
bun run --cwd apps/web typecheck
```

Expected: reducer ordering, duplication, completion, failure, and cancellation tests pass.

```bash
git add apps/web/src/features/conversations apps/web/src/test/conversation-events.test.ts
git commit -m "feat: stream conversation generation events"
```

### Task 3: Generation Composer and Advanced Panel

**Files:**
- Create: `apps/web/src/features/generation/generation-composer.tsx`
- Create: `apps/web/src/features/generation/generation-panel.tsx`
- Create: `apps/web/src/features/generation/mode-selector.tsx`
- Create: `apps/web/src/features/generation/sample-attachment.tsx`
- Test: `apps/web/src/test/generation-composer.test.tsx`

**Interfaces:**
- Produces: `GenerationComposer` with optional `conversationId`
- Produces: `GenerationDraft`
- Consumes: reference upload and generation API methods

- [ ] **Step 1: Write failing composer behavior tests**

```tsx
it("requires a sample in Inspired By mode", async () => {
  const user = userEvent.setup();
  renderApp(<GenerationComposer conversationId={conversationId} />);
  await user.click(screen.getByRole("button", { name: "Mode" }));
  await user.click(screen.getByRole("option", { name: "Inspired by" }));
  await user.type(
    screen.getByRole("textbox", { name: "Track description" }),
    "Warm tape soul with brushed drums",
  );
  await user.click(screen.getByRole("button", { name: "Generate" }));
  expect(screen.getByText("Add a reference sample for Inspired By mode."))
    .toBeVisible();
});

it("hides lyrics for instrumentals and preserves song lyrics", async () => {
  const user = userEvent.setup();
  renderApp(<GenerationComposer conversationId={conversationId} />);
  await user.click(screen.getByRole("button", { name: "Instrumental" }));
  await user.click(screen.getByRole("option", { name: "Song" }));
  await user.click(screen.getByRole("button", { name: "Advanced controls" }));
  await user.type(
    screen.getByRole("textbox", { name: "Lyrics" }),
    "[Verse]\nSignals glow across the road",
  );
  await user.click(screen.getByRole("button", { name: "Song" }));
  await user.click(screen.getByRole("option", { name: "Instrumental" }));
  expect(screen.queryByRole("textbox", { name: "Lyrics" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Instrumental" }));
  await user.click(screen.getByRole("option", { name: "Song" }));
  expect(screen.getByRole("textbox", { name: "Lyrics" })).toHaveValue(
    "[Verse]\nSignals glow across the road",
  );
});
```

Also test presets 1, 3, 5, and 10 minutes; custom 10 to 600 seconds; Remix source influence; file upload progress; and Cancel replacing Generate while a job is active.

- [ ] **Step 2: Run the tests and verify failure**

Run: `bun run --cwd apps/web test -- generation-composer.test.tsx`

Expected: FAIL because composer components do not exist.

- [ ] **Step 3: Implement the simple composer**

Render:

- Accessible prompt textarea
- Add sample button with drag and drop
- Mode chip
- Duration chip
- Instrumental or Song chip
- Advanced controls button
- Generate or Cancel button

Use one local `GenerationDraft` reducer so mode changes cannot leave invalid hidden values in the submitted request.

When `conversationId` is absent on the New track route, the first valid submission must create a conversation, derive a short title from the prompt, navigate to `/chat/:conversationId`, then upload the reference and enqueue generation. Do not create empty conversations merely by visiting `/`.

- [ ] **Step 4: Implement explicit mode explanations**

Copy:

- Create: “Compose something new from your description.”
- Inspired By: “Use texture, production, and energy from a sample while writing a new composition.”
- Remix: “Follow more of the source melody, rhythm, or structure.”

Show the permission confirmation checkbox before the first reference upload: “I have permission to use this audio.”

- [ ] **Step 5: Implement advanced controls in a sheet**

Add BPM, key, time signature, language, lyrics mode, lyrics, seed, quality, model, and source influence. Use field-specific messages from Zod. Source influence appears only for Remix. Lyrics fields appear only for Song.

- [ ] **Step 6: Verify and commit**

Run:

```bash
bun run --cwd apps/web test -- generation-composer.test.tsx
bun run --cwd apps/web typecheck
```

Expected: all composer validation, mode, duration, upload, and cancellation tests pass.

```bash
git add apps/web/src/features/generation apps/web/src/test/generation-composer.test.tsx
git commit -m "feat: build sample-aware generation composer"
```

### Task 4: Conversation Timeline and Generation Progress

**Files:**
- Create: `apps/web/src/features/conversations/conversation-list.tsx`
- Create: `apps/web/src/features/conversations/conversation-page.tsx`
- Create: `apps/web/src/features/conversations/message-list.tsx`
- Create: `apps/web/src/features/generation/generation-progress.tsx`
- Modify: `apps/web/src/app/router.tsx`
- Modify: `apps/web/src/components/app-shell.tsx`
- Test: `apps/web/src/test/conversation-page.test.tsx`

**Interfaces:**
- Produces: chat route `/chat/:conversationId`
- Produces: recent conversation rail content
- Consumes: conversation query, event stream, and composer

- [ ] **Step 1: Write failing timeline tests**

Assert:

- User and assistant messages render in chronological order.
- A queued job says “Waiting for the local model.”
- Each approved stage has specific copy.
- Elapsed time renders without a fake completion percentage.
- A reported bounded engine percentage renders when present.
- Refresh data and SSE events merge without duplicates.
- Failures show cause, diagnostic ID, Retry, and Models links.

- [ ] **Step 2: Run the test and verify failure**

Run: `bun run --cwd apps/web test -- conversation-page.test.tsx`

Expected: FAIL because the conversation page does not exist.

- [ ] **Step 3: Implement conversation queries and timeline**

Use `queryOptions` with key `["conversation", conversationId]`. Seed the stream reducer from query data. Place the composer after the message list and keep it visible at the bottom without obscuring the latest message.

- [ ] **Step 4: Implement stage copy**

Use exact user-facing labels:

```ts
const stageCopy = {
  queued: "Waiting for the local model.",
  loading_model: "Loading the music model.",
  planning: "Planning the composition.",
  generating: "Rendering the track locally.",
  encoding: "Preparing WAV and MP3 files.",
  cataloguing: "Adding the track to your catalogue.",
} as const;
```

- [ ] **Step 5: Update the Studio rail**

Load recent conversations in the rail, show active state through `NavLink`, provide New track, Catalogue, Models, and Settings, and preserve the approved dimmer navigation hierarchy.

- [ ] **Step 6: Verify and commit**

Run:

```bash
bun run --cwd apps/web test -- conversation-page.test.tsx
bun run --cwd apps/web build
```

Expected: timeline and rail tests pass, and Vite builds successfully.

```bash
git add apps/web/src/features/conversations apps/web/src/features/generation/generation-progress.tsx apps/web/src/app/router.tsx apps/web/src/components/app-shell.tsx apps/web/src/test/conversation-page.test.tsx
git commit -m "feat: build streamed music conversations"
```

### Task 5: Signal Ribbon, Track Cards, and Persistent Playback

**Files:**
- Create: `apps/web/src/features/player/playback-provider.tsx`
- Create: `apps/web/src/features/player/global-player.tsx`
- Create: `apps/web/src/features/player/track-card.tsx`
- Create: `apps/web/src/features/player/signal-ribbon.tsx`
- Test: `apps/web/src/test/playback.test.tsx`
- Modify: `apps/web/src/app/providers.tsx`
- Modify: `apps/web/src/components/app-shell.tsx`

**Interfaces:**
- Produces: `usePlayback()`
- Produces: `TrackCard`
- Produces: `SignalRibbon`

- [ ] **Step 1: Write failing playback-continuity tests**

```tsx
it("keeps the same audio element while routes change", async () => {
  const user = userEvent.setup();
  const { router } = renderProductionApp({
    route: `/chat/${conversationId}`,
  });
  await user.click(screen.getByRole("button", { name: "Play Silver Static" }));
  const audio = screen.getByTestId("global-audio");
  await router.navigate("/catalogue");
  expect(screen.getByTestId("global-audio")).toBe(audio);
  expect(screen.getByText("Silver Static")).toBeVisible();
});
```

Also test seek, volume, previous and next queue behavior, track replacement, download links, favourite mutation, and keyboard operation.

- [ ] **Step 2: Run the tests and verify failure**

Run: `bun run --cwd apps/web test -- playback.test.tsx`

Expected: FAIL because playback components do not exist.

- [ ] **Step 3: Implement one provider-owned Audio element**

The provider owns one `HTMLAudioElement`, current track, queue, current time, duration, volume, and play state. It exposes:

```ts
type PlaybackContextValue = {
  currentTrack?: Track;
  queue: Track[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  play(track: Track, queue?: Track[]): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setVolume(value: number): void;
  next(): void;
  previous(): void;
};
```

- [ ] **Step 4: Implement the signal ribbon**

Render server-provided peaks as an SVG with one rounded vertical line per peak. Split played and unplayed segments using an SVG clip path. The waveform is a seek control with an accessible slider label and current time text; it is never the only time indicator.

- [ ] **Step 5: Implement track actions**

Track cards include Play, Favourite, Download WAV, Download MP3, Open in catalogue, Create variation, Continue in this style, and Remix this track. The last three prefill a new generation draft rather than submitting immediately.

- [ ] **Step 6: Verify and commit**

Run:

```bash
bun run --cwd apps/web test -- playback.test.tsx
bun run --cwd apps/web typecheck
```

Expected: playback continuity and track-card tests pass.

```bash
git add apps/web/src/features/player apps/web/src/app/providers.tsx apps/web/src/components/app-shell.tsx apps/web/src/test/playback.test.tsx
git commit -m "feat: add persistent music playback"
```

### Task 6: Catalogue, Track Detail, and Recoverable Trash

**Files:**
- Create: `apps/web/src/features/catalogue/catalogue-page.tsx`
- Create: `apps/web/src/features/catalogue/catalogue-filters.tsx`
- Create: `apps/web/src/features/catalogue/track-list.tsx`
- Create: `apps/web/src/features/catalogue/track-detail-sheet.tsx`
- Create: `apps/web/src/features/catalogue/trash-page.tsx`
- Test: `apps/web/src/test/catalogue.test.tsx`
- Modify: `apps/web/src/app/router.tsx`

**Interfaces:**
- Produces routes `/catalogue`, `/catalogue/:trackId`, and `/catalogue/trash`
- Consumes paginated track queries and track mutations

- [ ] **Step 1: Write failing filter and trash tests**

Assert that:

- Search uses a 250 ms debounce.
- Genre, tag, date, mode, composition, favourite, reference, and duration filters update URL search parameters.
- Sort supports newest, oldest, title, duration, and recently played.
- Opening a track sets `/catalogue/:trackId` and opens its detail sheet.
- Delete moves a track to trash only after confirmation.
- Restore returns it to the catalogue.
- Permanent delete requires a second explicit confirmation.

- [ ] **Step 2: Run the tests and verify failure**

Run: `bun run --cwd apps/web test -- catalogue.test.tsx`

Expected: FAIL because catalogue components do not exist.

- [ ] **Step 3: Implement URL-driven catalogue queries**

Build query parameters from `useSearchParams`. Use a stable `queryKeys.tracks(filters)` key. Preserve filter state on track detail navigation and back.

- [ ] **Step 4: Implement track detail**

Show the waveform, playback, prompt, blueprint, model, seed, settings, source relationship, conversation link, attempts, formats, sizes, created time, and last played time. Use a sheet on desktop and full-screen sheet on narrow screens.

- [ ] **Step 5: Implement trash mutations**

Invalidate active catalogue, trash, and track-detail queries after delete, restore, or permanent deletion. Remove a permanently deleted current track from the playback queue and stop it if it is playing.

- [ ] **Step 6: Verify and commit**

Run:

```bash
bun run --cwd apps/web test -- catalogue.test.tsx
bun run --cwd apps/web build
```

Expected: catalogue, detail, filter, and trash tests pass.

```bash
git add apps/web/src/features/catalogue apps/web/src/app/router.tsx apps/web/src/test/catalogue.test.tsx
git commit -m "feat: build searchable music catalogue"
```

### Task 7: Models, Settings, and Browser Journeys

**Files:**
- Create: `apps/web/src/features/models/models-page.tsx`
- Create: `apps/web/src/features/models/install-progress.tsx`
- Create: `apps/web/src/features/models/benchmark-card.tsx`
- Create: `apps/web/src/features/settings/settings-page.tsx`
- Test: `apps/web/src/test/models.test.tsx`
- Create: `playwright.config.ts`
- Create: `apps/web/e2e/generation.spec.ts`
- Create: `apps/web/e2e/catalogue.spec.ts`
- Create: `apps/web/e2e/responsive.spec.ts`

**Interfaces:**
- Produces model install, startup, benchmark, and storage-management UI
- Produces browser-level v1 journey coverage

- [ ] **Step 1: Write failing model-page tests**

Assert prerequisite results, upstream source and licence display, install progress, start action, selected model, MPS status, benchmark result, model fallback recommendation, free disk, model bytes, and media-library bytes.

- [ ] **Step 2: Implement Models and Settings pages**

Models must never imply a model is ready until health succeeds. Settings must show the data directory, total library size, runtime logs location, and cleanup actions. Destructive cleanup requires explicit confirmation and shows exactly which categories will be removed.

- [ ] **Step 3: Add Playwright configuration and fake-engine web server**

Configure Playwright to start:

```bash
MUSIC_CREATOR_ENGINE=fake bun run dev
```

Use one Chromium project for desktop and one WebKit project with a mobile viewport. Keep generated test data under a per-run temporary data directory.

- [ ] **Step 4: Write the complete generation journey**

The test must:

1. Create a conversation.
2. Upload a generated one-second WAV.
3. Select Inspired By.
4. Choose five minutes and Instrumental.
5. Submit.
6. Observe queued, generating, and completed text.
7. Play and seek the result.
8. Open it in catalogue.

- [ ] **Step 5: Write catalogue and responsive journeys**

Catalogue journey covers search, favourite, filter, detail, trash, restore, WAV download, and MP3 download. Responsive journey covers rail drawer, full-height generation sheet, compact player, and keyboard focus.

- [ ] **Step 6: Verify milestone and commit**

Run:

```bash
bun run check
bunx playwright test
bun run build
git diff --check
```

Expected: unit, component, browser, type, and build checks all pass.

```bash
git add apps/web/src/features/models apps/web/src/features/settings apps/web/src/test/models.test.tsx apps/web/e2e playwright.config.ts
git commit -m "test: cover complete local music workflow"
```

## Milestone Acceptance

- Create, Inspired By, and Remix are understandable and usable from chat.
- Generation stages stream into the conversation and recover after reconnect.
- Completed tracks play and seek from chat and catalogue.
- Playback persists across route navigation.
- Catalogue filters, details, favourites, downloads, trash, and restore work.
- Models and Settings accurately describe local readiness and storage.
- Desktop and mobile browser journeys pass with the fake engine.
