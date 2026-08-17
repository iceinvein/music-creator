import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { ChatPage } from "@/routes/chat-page";
import { setupFixture } from "@/test/mock-api";
import { renderApp } from "@/test/render";

afterEach(() => vi.restoreAllMocks());

describe("ChatPage", () => {
  it("shows the live local engine readiness", async () => {
    vi.spyOn(apiClient, "getSetup").mockResolvedValue(
      setupFixture({
        engine: "ready",
        selectedModelId: "acestep-v15-turbo",
        model: {
          ...setupFixture().model,
          installStatus: "ready",
        },
      }),
    );

    renderApp(<ChatPage />);

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Local engine ready",
      ),
    );
  });
});
