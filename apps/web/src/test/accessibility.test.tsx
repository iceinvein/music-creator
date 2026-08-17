import axe from "axe-core";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { MessageList } from "@/features/conversations/message-list";
import { initialConversationStreamState } from "@/features/conversations/event-reducer";
import { setupFixture } from "@/test/mock-api";
import { renderApp, renderProductionApp } from "@/test/render";

async function seriousViolations(): Promise<string[]> {
  const results = await axe.run(document.body, {
    runOnly: {
      type: "tag",
      values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    },
  });
  return results.violations
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .map(({ id, help }) => `${id}: ${help}`);
}

beforeEach(() => {
  vi.spyOn(apiClient, "listConversations").mockResolvedValue({ items: [] });
  vi.spyOn(apiClient, "getSetup").mockResolvedValue(setupFixture());
});

describe("accessibility foundations", () => {
  it("has no serious or critical WCAG violations on the new-track route", async () => {
    renderProductionApp({ route: "/" });
    expect(
      await screen.findByRole("heading", { name: "What should we make?" }),
    ).toBeVisible();

    expect(await seriousViolations()).toEqual([]);
  });

  it("virtualises conversations above 200 messages", () => {
    const messages = Object.fromEntries(
      Array.from({ length: 240 }, (_, index) => {
        const id = `message-${index}`;
        return [
          id,
          {
            id,
            conversationId: "conversation-1",
            role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
            content: `Conversation message ${index}`,
            status: "complete" as const,
            createdAt: index,
            updatedAt: index,
          },
        ];
      }),
    );

    renderApp(
      <MessageList state={{ ...initialConversationStreamState, messages }} />,
    );

    const list = screen.getByRole("list", { name: "Conversation messages" });
    expect(list).toHaveAttribute("data-virtualized", "true");
    expect(list.querySelectorAll("li").length).toBeLessThan(240);
  });
});
