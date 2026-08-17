import type { GenerationRequest, Reference } from "@music-creator/domain";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { GenerationComposer } from "@/features/generation/generation-composer";
import {
  assistantStreamingMessageFixture,
  conversationId,
  jobFixture,
  jobId,
} from "@/test/mock-api";
import { renderApp } from "@/test/render";

const reference: Reference = {
  id: "018ff95e-0f1f-7ba0-a453-d92a96987d88",
  originalName: "reference.wav",
  mimeType: "audio/wav",
  durationSeconds: 64,
  createdAt: 1_785_000_000_000,
};

function generationRequest(
  overrides: Partial<GenerationRequest> = {},
): GenerationRequest {
  return {
    conversationId,
    prompt: "Warm tape soul with brushed drums",
    mode: "create",
    composition: "instrumental",
    durationSeconds: 300,
    quality: "balanced",
    ...overrides,
  };
}

function queuedGeneration(request = generationRequest()) {
  const assistantMessage = assistantStreamingMessageFixture();
  const job = { ...jobFixture(), request };
  return {
    job,
    userMessage: {
      ...assistantMessage,
      id: "018ff95e-0f1f-7ba0-a453-d92a96987d55",
      role: "user" as const,
      content: request.prompt,
      status: "complete" as const,
    },
    assistantMessage,
    events: [],
  };
}

async function chooseMode(
  user: ReturnType<typeof userEvent.setup>,
  name: "Create" | "Inspired by" | "Remix",
) {
  await user.click(screen.getByRole("combobox", { name: "Mode" }));
  await user.click(await screen.findByRole("option", { name }));
}

beforeEach(() => {
  vi.spyOn(apiClient, "createConversation").mockResolvedValue({
    id: conversationId,
    title: "Warm tape soul with brushed drums",
    messages: [],
    tracks: [],
    createdAt: 1_785_000_000_000,
    updatedAt: 1_785_000_000_000,
  });
  vi.spyOn(apiClient, "uploadReference").mockResolvedValue(reference);
  vi.spyOn(apiClient, "createGeneration").mockResolvedValue(
    queuedGeneration(),
  );
  vi.spyOn(apiClient, "cancelGeneration").mockResolvedValue({
    ...jobFixture({ status: "cancelled", stage: "cancelled" }),
    request: generationRequest(),
  });
});

afterEach(() => vi.restoreAllMocks());

describe("generation composer", () => {
  it("requires a sample in Inspired By mode", async () => {
    const user = userEvent.setup();
    renderApp(<GenerationComposer conversationId={conversationId} />);
    await chooseMode(user, "Inspired by");
    await user.type(
      screen.getByRole("textbox", { name: "Track description" }),
      "Warm tape soul with brushed drums",
    );
    await user.click(screen.getByRole("button", { name: "Generate" }));

    expect(
      screen.getByText("Add a reference sample for Inspired By mode."),
    ).toBeVisible();
    expect(apiClient.createGeneration).not.toHaveBeenCalled();
  });

  it("hides lyrics for instrumentals and preserves song lyrics", async () => {
    const user = userEvent.setup();
    renderApp(<GenerationComposer conversationId={conversationId} />);
    await user.click(screen.getByRole("combobox", { name: "Composition" }));
    await user.click(await screen.findByRole("option", { name: "Song" }));
    expect(
      screen.getByRole("combobox", { name: "Composition" }),
    ).toHaveTextContent("Song");
    await user.click(
      screen.getByRole("button", { name: "Advanced controls" }),
    );
    expect(await screen.findByText("Voice and lyrics")).toBeVisible();
    await user.type(
      await screen.findByRole("textbox", { name: "Lyrics" }),
      "Verse one\nSignals glow across the road",
    );
    await user.click(screen.getByRole("combobox", { name: "Composition" }));
    await user.click(
      await screen.findByRole("option", { name: "Instrumental" }),
    );
    expect(screen.queryByRole("textbox", { name: "Lyrics" })).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Composition" }));
    await user.click(await screen.findByRole("option", { name: "Song" }));
    await user.click(
      screen.getByRole("button", { name: "Advanced controls" }),
    );

    expect(screen.getByRole("textbox", { name: "Lyrics" })).toHaveValue(
      "Verse one\nSignals glow across the road",
    );
  });

  it("offers all duration presets and validates custom seconds", async () => {
    const user = userEvent.setup();
    renderApp(<GenerationComposer conversationId={conversationId} />);
    expect(
      screen.getByRole("combobox", { name: "Duration" }),
    ).toHaveTextContent("30 seconds");
    await user.click(screen.getByRole("combobox", { name: "Duration" }));
    for (const preset of [
      "30 seconds",
      "1 minute",
      "3 minutes",
      "5 minutes",
      "10 minutes",
    ]) {
      expect(await screen.findByRole("option", { name: preset })).toBeVisible();
    }
    await user.click(screen.getByRole("option", { name: "3 minutes" }));
    expect(screen.getByText("Long local generation")).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Duration" }));
    await user.click(screen.getByRole("option", { name: "Custom" }));
    const custom = screen.getByRole("spinbutton", {
      name: "Duration in seconds",
    });
    await user.clear(custom);
    await user.type(custom, "9");
    await user.type(
      screen.getByRole("textbox", { name: "Track description" }),
      "Short signal",
    );
    await user.click(screen.getByRole("button", { name: "Generate" }));

    expect(
      screen.getByText("Duration must be between 10 and 600 seconds."),
    ).toBeVisible();
  });

  it("shows source influence only for Remix", async () => {
    const user = userEvent.setup();
    renderApp(<GenerationComposer conversationId={conversationId} />);
    await chooseMode(user, "Remix");
    await user.click(
      screen.getByRole("button", { name: "Advanced controls" }),
    );
    expect(
      await screen.findByRole("slider", { name: "Source influence" }),
    ).toBeVisible();
    await chooseMode(user, "Inspired by");
    expect(
      screen.queryByRole("slider", { name: "Source influence" }),
    ).toBeNull();
  });

  it("creates a conversation, uploads the sample, enqueues, and cancels", async () => {
    const user = userEvent.setup();
    let resolveUpload: ((value: Reference) => void) | undefined;
    vi.mocked(apiClient.uploadReference).mockReturnValue(
      new Promise((resolve) => {
        resolveUpload = resolve;
      }),
    );
    const rendered = renderApp(<GenerationComposer />);
    await chooseMode(user, "Inspired by");
    await user.type(
      screen.getByRole("textbox", { name: "Track description" }),
      "Warm tape soul with brushed drums",
    );
    await user.upload(
      screen.getByLabelText("Add sample"),
      new File(["RIFF"], "reference.wav", { type: "audio/wav" }),
    );
    await user.click(
      screen.getByRole("checkbox", {
        name: "I have permission to use this audio.",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Generate" }));

    expect(apiClient.createConversation).toHaveBeenCalledWith({
      title: "Warm tape soul with brushed drums",
    });
    expect(await screen.findByText("Uploading sample…")).toBeVisible();

    await act(async () => {
      resolveUpload?.(reference);
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible(),
    );
    expect(rendered.router.state.location.pathname).toBe(
      `/chat/${conversationId}`,
    );
    expect(rendered.router.state.location.state).toEqual({ activeJobId: jobId });
    expect(apiClient.createGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId,
        mode: "inspired",
        referenceId: reference.id,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(apiClient.cancelGeneration).toHaveBeenCalledWith(jobId);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Generate" })).toBeVisible(),
    );
  });

  it("clears the cancel action when the active generation becomes terminal", async () => {
    function TerminalHarness() {
      const [terminalJobIds, setTerminalJobIds] = useState<ReadonlySet<string>>(
        new Set(),
      );
      return (
        <>
          <button
            type="button"
            onClick={() => setTerminalJobIds(new Set([jobId]))}
          >
            Mark terminal
          </button>
          <GenerationComposer
            conversationId={conversationId}
            terminalJobIds={terminalJobIds}
          />
        </>
      );
    }

    const user = userEvent.setup();
    renderApp(<TerminalHarness />);
    await user.type(
      screen.getByRole("textbox", { name: "Track description" }),
      "Warm tape soul with brushed drums",
    );
    await user.click(screen.getByRole("button", { name: "Generate" }));
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Mark terminal" }));
    expect(await screen.findByRole("button", { name: "Generate" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});
