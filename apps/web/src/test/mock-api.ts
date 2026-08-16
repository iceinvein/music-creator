import type {
  GenerationEvent,
  JobSummary,
  Message,
  SetupStatus,
  Track,
} from "@music-creator/domain";

export const conversationId = "018ff95e-0f1f-7ba0-a453-d92a96987d3d";
export const jobId = "018ff95e-0f1f-7ba0-a453-d92a96987d3e";
export const trackId = "018ff95e-0f1f-7ba0-a453-d92a96987d3f";

export function jsonFetch(body: unknown, status = 200): typeof fetch {
  return (async () =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      ...(status === 204
        ? {}
        : { headers: { "content-type": "application/json" } }),
    })) as unknown as typeof fetch;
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
    modelId: "acestep-v15-turbo",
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

export function jobFixture(overrides: Partial<JobSummary> = {}): JobSummary {
  return {
    id: jobId,
    conversationId,
    assistantMessageId: assistantStreamingMessageFixture().id,
    status: "queued",
    stage: "queued",
    createdAt: 1_785_000_000_000,
    ...overrides,
  };
}

export function generationEvent(
  input: Pick<GenerationEvent, "sequence" | "type" | "payload">,
): GenerationEvent {
  return {
    id: crypto.randomUUID(),
    conversationId,
    jobId,
    createdAt: 1_785_000_000_000 + input.sequence,
    ...input,
  } as GenerationEvent;
}

export function setupFixture(
  overrides: Partial<SetupStatus> = {},
): SetupStatus {
  return {
    prerequisites: [
      { name: "git", status: "ready" },
      { name: "uv", status: "ready" },
      { name: "ffmpeg", status: "ready" },
      { name: "ffprobe", status: "ready" },
    ],
    engine: "stopped",
    mpsAvailable: true,
    freeDiskBytes: 100_000_000_000,
    ...overrides,
  };
}
