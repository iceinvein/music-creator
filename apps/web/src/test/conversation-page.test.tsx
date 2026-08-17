import type { Conversation, Message } from "@music-creator/domain";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import {
  assistantStreamingMessageFixture,
  conversationId,
  generationEvent,
  jobFixture,
  jobId,
  trackFixture,
} from "@/test/mock-api";
import { renderProductionApp } from "@/test/render";

type EventListener = (event: MessageEvent<string>) => void;

class MockEventSource {
  static instances: MockEventSource[] = [];

  readonly url: string;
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

  close() {}

  emit(type: string, data: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const userMessage: Message = {
  id: "018ff95e-0f1f-7ba0-a453-d92a96987d41",
  conversationId,
  role: "user",
  content: "Warm tape soul with brushed drums",
  status: "complete",
  createdAt: 1_785_000_000_000,
  updatedAt: 1_785_000_000_000,
};

function conversationFixture(): Conversation {
  return {
    id: conversationId,
    title: "Warm tape soul",
    messages: [userMessage, assistantStreamingMessageFixture()],
    tracks: [],
    createdAt: 1_785_000_000_000,
    updatedAt: 1_785_000_000_000,
  };
}

function eventSource(): MockEventSource {
  const source = MockEventSource.instances[0];
  if (!source) throw new Error("Expected a conversation event source.");
  return source;
}

beforeEach(() => {
  vi.stubGlobal("EventSource", MockEventSource);
  vi.spyOn(apiClient, "getConversation").mockResolvedValue(
    conversationFixture(),
  );
  vi.spyOn(apiClient, "listConversations").mockResolvedValue({
    items: [
      {
        id: conversationId,
        title: "Warm tape soul",
        createdAt: 1_785_000_000_000,
        updatedAt: 1_785_000_000_000,
      },
      {
        id: "018ff95e-0f1f-7ba0-a453-d92a96987d90",
        title: "Rain on glass",
        createdAt: 1_784_000_000_000,
        updatedAt: 1_784_000_000_000,
      },
    ],
  });
  vi.spyOn(apiClient, "retryGeneration").mockResolvedValue({} as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  MockEventSource.instances = [];
});

describe("conversation page", () => {
  it("merges refresh data with streamed stages without duplicate messages", async () => {
    renderProductionApp({ route: `/chat/${conversationId}` });

    expect(
      await screen.findByRole("heading", { name: "Warm tape soul" }),
    ).toBeVisible();
    const list = screen.getByRole("list", { name: "Conversation messages" });
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Warm tape soul with brushed drums",
      "",
    ]);

    act(() => {
      eventSource().emit(
        "message.created",
        generationEvent({
          sequence: 1,
          type: "message.created",
          payload: { message: assistantStreamingMessageFixture() },
        }),
      );
      eventSource().emit(
        "job.queued",
        generationEvent({
          sequence: 2,
          type: "job.queued",
          payload: { job: jobFixture() },
        }),
      );
    });

    expect(await screen.findByText("Waiting for the local model.")).toBeVisible();
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);

    const stages = [
      ["loading_model", "Loading the music model."],
      ["planning", "Planning the composition."],
      ["generating", "Rendering the track locally."],
      ["encoding", "Preparing WAV and MP3 files."],
      ["cataloguing", "Adding the track to your catalogue."],
    ] as const;
    for (const [index, [stage, copy]] of stages.entries()) {
      act(() => {
        eventSource().emit(
          "job.stage_changed",
          generationEvent({
            sequence: index + 3,
            type: "job.stage_changed",
            payload: { jobId, stage },
          }),
        );
      });
      expect(await screen.findByText(copy)).toBeVisible();
    }

    act(() => {
      eventSource().emit(
        "job.progress",
        generationEvent({
          sequence: 8,
          type: "job.progress",
          payload: { jobId, elapsedSeconds: 12 },
        }),
      );
    });
    const progress = screen.getByRole("region", {
      name: "Generation progress",
    });
    expect(within(progress).getByText("Elapsed 0:12")).toBeVisible();
    expect(within(progress).queryByText(/%/)).toBeNull();

    act(() => {
      eventSource().emit(
        "job.progress",
        generationEvent({
          sequence: 9,
          type: "job.progress",
          payload: { jobId, progress: 0.42, elapsedSeconds: 18 },
        }),
      );
    });
    expect(await within(progress).findByText("42%")).toBeVisible();
    const announcer = document.querySelector('[aria-live="polite"]');
    expect(announcer).toHaveTextContent("");

    act(() => {
      eventSource().emit(
        "track.created",
        generationEvent({
          sequence: 10,
          type: "track.created",
          payload: { jobId, track: trackFixture() },
        }),
      );
    });
    expect(
      await screen.findByRole("button", { name: "Play Silver Static" }),
    ).toBeVisible();
    expect(announcer).toHaveTextContent("Generation completed. Track ready.");
  });

  it("shows actionable bounded failures and retries the generation", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderProductionApp({ route: `/chat/${conversationId}` });
    await screen.findByRole("heading", { name: "Warm tape soul" });

    act(() => {
      eventSource().emit(
        "job.queued",
        generationEvent({
          sequence: 1,
          type: "job.queued",
          payload: { job: jobFixture() },
        }),
      );
      eventSource().emit(
        "job.failed",
        generationEvent({
          sequence: 2,
          type: "job.failed",
          payload: {
            jobId,
            error: {
              code: "MODEL_UNAVAILABLE",
              message: "The local music model is unavailable.",
              action: "Open Models to install or start the local model.",
              diagnosticId: "MC-7A3F9K2Q",
            },
          },
        }),
      );
    });

    const failure = await screen.findByRole("region", {
      name: "Generation failed",
    });
    expect(
      within(failure).getByText("The local music model is unavailable."),
    ).toBeVisible();
    expect(
      within(failure).getByText("Open Models to install or start the local model."),
    ).toBeVisible();
    expect(within(failure).getByText("Diagnostic MC-7A3F9K2Q")).toBeVisible();
    expect(within(failure).getByRole("link", { name: "Models" })).toHaveAttribute(
      "href",
      "/models",
    );
    expect(within(failure).queryByRole("link", { name: "Storage" })).toBeNull();

    await user.click(
      within(failure).getByRole("button", { name: "Copy details" }),
    );
    expect(writeText).toHaveBeenCalledWith(
      [
        "Generation failure",
        "Code: MODEL_UNAVAILABLE",
        "Diagnostic: MC-7A3F9K2Q",
        "Cause: The local music model is unavailable.",
        "Next action: Open Models to install or start the local model.",
      ].join("\n"),
    );

    await user.click(within(failure).getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(apiClient.retryGeneration).toHaveBeenCalledWith(jobId),
    );
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(
      "Generation failed. The local music model is unavailable.",
    );
  });

  it("points disk failures to storage and withholds retry for invalid audio", async () => {
    renderProductionApp({ route: `/chat/${conversationId}` });
    await screen.findByRole("heading", { name: "Warm tape soul" });

    act(() => {
      eventSource().emit(
        "job.queued",
        generationEvent({
          sequence: 1,
          type: "job.queued",
          payload: { job: jobFixture() },
        }),
      );
      eventSource().emit(
        "job.failed",
        generationEvent({
          sequence: 2,
          type: "job.failed",
          payload: {
            jobId,
            error: {
              code: "DISK_FULL",
              message: "There is not enough local storage to finish this generation.",
              action: "Free local storage before retrying.",
              diagnosticId: "MC-ST0RAGE2",
            },
          },
        }),
      );
    });

    const failure = await screen.findByRole("region", {
      name: "Generation failed",
    });
    expect(within(failure).getByRole("link", { name: "Storage" })).toHaveAttribute(
      "href",
      "/settings#storage",
    );
    expect(within(failure).queryByRole("link", { name: "Models" })).toBeNull();

    act(() => {
      eventSource().emit(
        "job.failed",
        generationEvent({
          sequence: 3,
          type: "job.failed",
          payload: {
            jobId,
            error: {
              code: "INVALID_AUDIO",
              message: "The selected audio file is not supported or playable.",
              action: "Choose a supported, playable audio file.",
              diagnosticId: "MC-AUD10BAD",
            },
          },
        }),
      );
    });
    expect(
      within(failure).queryByRole("button", { name: "Retry" }),
    ).toBeNull();
  });

  it("loads recent conversations and marks the current one active", async () => {
    renderProductionApp({ route: `/chat/${conversationId}` });

    const current = await screen.findByRole("link", {
      name: "Warm tape soul",
    });
    expect(current).toHaveAttribute("href", `/chat/${conversationId}`);
    expect(current).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Rain on glass" })).toBeVisible();
  });
});
