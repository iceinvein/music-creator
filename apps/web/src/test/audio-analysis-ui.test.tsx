import type { JobSummary, Message, Reference } from "@music-creator/domain";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AudioAnalysisResult } from "@/features/analysis/audio-analysis-result";
import { MessageList } from "@/features/conversations/message-list";
import type { ConversationStreamState } from "@/features/conversations/event-reducer";
import { conversationId, jobId } from "@/test/mock-api";
import { renderApp } from "@/test/render";

const reference: Reference = {
  id: "018ff95e-0f1f-7ba0-a453-d92a96987d92",
  originalName: "warm-groove.wav",
  mimeType: "audio/wav",
  durationSeconds: 64,
  createdAt: 1_785_000_000_000,
};

const userMessage: Message = {
  id: "018ff95e-0f1f-7ba0-a453-d92a96987d91",
  conversationId,
  role: "user",
  content: "Describe this track",
  status: "complete",
  createdAt: 1_785_000_000_000,
  updatedAt: 1_785_000_000_000,
};

const assistantMessage: Message = {
  id: "018ff95e-0f1f-7ba0-a453-d92a96987d93",
  conversationId,
  role: "assistant",
  content: "Warm downtempo electronica with hazy synth layers.",
  status: "complete",
  createdAt: 1_785_000_000_001,
  updatedAt: 1_785_000_000_002,
};

const job: JobSummary = {
  id: jobId,
  kind: "analysis",
  conversationId,
  assistantMessageId: assistantMessage.id,
  userMessageId: userMessage.id,
  reference,
  status: "completed",
  stage: "completed",
  analysis: {
    caption: "Warm downtempo electronica with hazy synth layers.",
    genres: ["electronic", "downtempo"],
    durationSeconds: 64,
    suggestedPrompts: {
      inspired:
        "Create an original instrumental with warm downtempo electronics and hazy synth layers.",
      remix:
        "Rework the attached audio with warm downtempo electronics and hazy synth layers.",
    },
    bpm: 118,
    key: "A minor",
    timeSignature: "4",
    lyrics: "[Instrumental]",
  },
  createdAt: 1_785_000_000_001,
};

describe("audio analysis conversation UI", () => {
  it("keeps the attachment and structured result inside the chat flow", async () => {
    const user = userEvent.setup();
    const state: ConversationStreamState = {
      lastSequence: 2,
      messages: {
        [userMessage.id]: userMessage,
        [assistantMessage.id]: assistantMessage,
      },
      jobs: { [job.id]: job },
      tracks: {},
      planSummaries: {},
      elapsedSeconds: {},
      connection: "connected",
    };

    const rendered = renderApp(<MessageList state={state} />, {
      route: `/chat/${conversationId}`,
    });

    expect(screen.getByText("warm-groove.wav")).toBeVisible();
    expect(
      screen.getByText("warm-groove.wav · Analyzed locally"),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "What I hear" })).toBeVisible();
    expect(screen.getByText("118 BPM")).toBeVisible();
    expect(screen.getByText("A minor")).toBeVisible();
    expect(screen.getByRole("button", { name: "Create from this" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remix this" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Create from this" }));
    expect(rendered.router.state.location.state).toMatchObject({
      generationDraft: {
        mode: "inspired",
        composition: "instrumental",
        prompt:
          "Create an original instrumental with warm downtempo electronics and hazy synth layers.",
        existingReference: reference,
      },
    });

    await user.click(screen.getByRole("button", { name: "Remix this" }));
    expect(rendered.router.state.location.state).toMatchObject({
      generationDraft: {
        mode: "remix",
        composition: "instrumental",
        prompt:
          "Rework the attached audio with warm downtempo electronics and hazy synth layers.",
        existingReference: reference,
      },
    });
  });

  it("labels detected vocal content as an estimate", async () => {
    const user = userEvent.setup();
    const rendered = renderApp(
      <AudioAnalysisResult
        reference={reference}
        result={{
          caption: "A vocal electronic track.",
          genres: ["electronic"],
          durationSeconds: 64,
          lyrics: "Signals glow across the road",
        }}
      />,
    );

    await user.click(screen.getByText("Estimated vocals"));
    expect(screen.getByText("Signals glow across the road")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Create from this" }));
    expect(rendered.router.state.location.state).toMatchObject({
      generationDraft: {
        mode: "inspired",
        composition: "song",
        prompt:
          "Create an original track inspired by the attached reference. Use this analysis as the musical direction: A vocal electronic track. Develop fresh melodic and rhythmic ideas with an evolving arrangement, clear contrast, and a decisive finish. Preserve the source's overall energy and texture without copying its melody or structure.",
      },
    });
  });
});
