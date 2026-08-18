import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  initialConversationStreamState,
  reduceConversationEvent,
} from "@/features/conversations/event-reducer";
import {
  conversationReconnectDelay,
  parseGenerationEvent,
  useConversationEvents,
} from "@/features/conversations/use-conversation-events";
import {
  assistantStreamingMessageFixture,
  conversationId,
  generationEvent,
  jobFixture,
  jobId,
  trackFixture,
  trackId,
} from "@/test/mock-api";

type EventListener = (event: MessageEvent<string>) => void;

class MockEventSource {
  static instances: MockEventSource[] = [];

  readonly url: string;
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private readonly listeners = new Map<string, Set<EventListener>>();

  constructor(url: string | URL) {
    this.url = String(url);
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener) {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  close() {
    this.closed = true;
  }

  open() {
    this.onopen?.(new Event("open"));
  }

  fail() {
    this.onerror?.(new Event("error"));
  }

  emit(type: string, data: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  MockEventSource.instances = [];
});

describe("conversation event reducer", () => {
  it("applies duplicate and out-of-order events only once", () => {
    const event = generationEvent({
      sequence: 4,
      type: "job.stage_changed",
      payload: { jobId, stage: "generating" },
    });
    const once = reduceConversationEvent(initialConversationStreamState, event);
    const twice = reduceConversationEvent(once, event);
    const older = reduceConversationEvent(
      twice,
      generationEvent({
        sequence: 3,
        type: "job.progress",
        payload: { jobId, progress: 0.2, elapsedSeconds: 4 },
      }),
    );

    expect(twice).toEqual(once);
    expect(older).toEqual(once);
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
        payload: {
          jobId,
          track: trackFixture({ title: "Silver Static" }),
        },
      }),
    );

    expect(completed.tracks[trackId]?.title).toBe("Silver Static");
    expect(completed.jobs[jobId]?.status).toBe("completed");
    expect(
      completed.messages[assistantStreamingMessageFixture().id]?.status,
    ).toBe("complete");
  });

  it("records queued, progress, plan, failure, and cancellation states", () => {
    const queued = reduceConversationEvent(
      initialConversationStreamState,
      generationEvent({
        sequence: 1,
        type: "job.queued",
        payload: { job: jobFixture() },
      }),
    );
    const progress = reduceConversationEvent(
      queued,
      generationEvent({
        sequence: 2,
        type: "job.progress",
        payload: { jobId, progress: 0.4, elapsedSeconds: 12 },
      }),
    );
    const planned = reduceConversationEvent(
      progress,
      generationEvent({
        sequence: 3,
        type: "job.plan_ready",
        payload: { jobId, summary: "132 BPM in F minor." },
      }),
    );
    const failed = reduceConversationEvent(
      planned,
      generationEvent({
        sequence: 4,
        type: "job.failed",
        payload: {
          jobId,
          error: { code: "ENGINE_FAILED", message: "Rendering stopped." },
        },
      }),
    );
    const cancelled = reduceConversationEvent(
      queued,
      generationEvent({
        sequence: 5,
        type: "job.cancelled",
        payload: { jobId },
      }),
    );

    expect(progress.jobs[jobId]?.progress).toBe(0.4);
    expect(planned.planSummaries[jobId]).toBe("132 BPM in F minor.");
    expect(failed.jobs[jobId]).toMatchObject({
      status: "failed",
      error: { code: "ENGINE_FAILED" },
    });
    expect(cancelled.jobs[jobId]?.status).toBe("cancelled");
  });

  it("retains a completed audio analysis on its conversation job", () => {
    const analysis = {
      caption: "Warm downtempo electronica with hazy synth layers.",
      genres: ["electronic", "downtempo"],
      durationSeconds: 64,
      bpm: 118,
      key: "A minor",
      timeSignature: "4",
    };
    const queued = reduceConversationEvent(
      initialConversationStreamState,
      generationEvent({
        sequence: 1,
        type: "job.queued",
        payload: {
          job: jobFixture({
            kind: "analysis",
            userMessageId: "018ff95e-0f1f-7ba0-a453-d92a96987d91",
            reference: {
              id: "018ff95e-0f1f-7ba0-a453-d92a96987d92",
              originalName: "warm-groove.wav",
              mimeType: "audio/wav",
              durationSeconds: 64,
              createdAt: 1_785_000_000_000,
            },
          }),
        },
      }),
    );
    const completed = reduceConversationEvent(
      queued,
      generationEvent({
        sequence: 2,
        type: "job.completed",
        payload: { jobId, analysis },
      }),
    );

    expect(completed.jobs[jobId]).toMatchObject({
      kind: "analysis",
      status: "completed",
      analysis,
    });
  });
});

describe("conversation event connection", () => {
  it("uses the approved bounded reconnect delays", () => {
    expect([0, 1, 2, 3, 4, 5, 8].map(conversationReconnectDelay)).toEqual([
      1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000,
    ]);
  });

  it("rejects malformed or mismatched named events", () => {
    expect(parseGenerationEvent("not-json", "job.queued")).toBeUndefined();
    expect(
      parseGenerationEvent(
        JSON.stringify(
          generationEvent({
            sequence: 1,
            type: "job.queued",
            payload: { job: jobFixture() },
          }),
        ),
        "job.completed",
      ),
    ).toBeUndefined();
  });

  it("reconnects from the latest sequence with bounded backoff", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("EventSource", MockEventSource);
    const { result } = renderHook(() => useConversationEvents(conversationId));
    const first = MockEventSource.instances[0];
    if (!first) throw new Error("Expected the first EventSource.");
    expect(first.url).toBe(`/api/conversations/${conversationId}/events?after=0`);

    act(() => {
      first.open();
      first.emit(
        "job.queued",
        generationEvent({
          sequence: 2,
          type: "job.queued",
          payload: { job: jobFixture() },
        }),
      );
      first.fail();
    });
    expect(result.current.connection).toBe("reconnecting");
    expect(first.closed).toBe(true);

    await act(() => vi.advanceTimersByTimeAsync(1_000));
    const second = MockEventSource.instances[1];
    if (!second) throw new Error("Expected the second EventSource.");
    expect(second.url).toContain("after=2");

    act(() => second.fail());
    await act(() => vi.advanceTimersByTimeAsync(1_999));
    expect(MockEventSource.instances).toHaveLength(2);
    await act(() => vi.advanceTimersByTimeAsync(1));
    const third = MockEventSource.instances[2];
    if (!third) throw new Error("Expected the third EventSource.");

    act(() => {
      third.emit("heartbeat", { serverTime: Date.now() });
      third.fail();
    });
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(MockEventSource.instances).toHaveLength(4);
  });

  it("closes the source when the conversation changes or unmounts", () => {
    vi.stubGlobal("EventSource", MockEventSource);
    const { rerender, unmount } = renderHook(
      ({ id }) => useConversationEvents(id),
      { initialProps: { id: conversationId } },
    );
    const first = MockEventSource.instances[0];
    if (!first) throw new Error("Expected the first EventSource.");

    rerender({ id: "018ff95e-0f1f-7ba0-a453-d92a96987d99" });
    const second = MockEventSource.instances[1];
    if (!second) throw new Error("Expected the replacement EventSource.");
    expect(first.closed).toBe(true);
    expect(second.url).toContain("018ff95e-0f1f-7ba0-a453-d92a96987d99");
    expect(second.url).toContain("after=0");

    unmount();
    expect(second.closed).toBe(true);
  });
});
