import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { createApiClient } from "@/api/client";
import { queryKeys } from "@/api/query-options";
import { conversationId, jsonFetch } from "@/test/mock-api";
import { renderApp } from "@/test/render";

describe("api client", () => {
  it("returns a parsed conversation", async () => {
    const client = createApiClient({
      fetch: jsonFetch({
        id: conversationId,
        title: "Midnight drive",
        messages: [],
        tracks: [],
        createdAt: 1_785_000_000_000,
        updatedAt: 1_785_000_000_000,
      }),
    });

    await expect(client.getConversation(conversationId)).resolves.toMatchObject(
      { title: "Midnight drive" },
    );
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
      message: "Install a model.",
      status: 503,
    });
  });

  it("creates stable catalogue keys and isolated query clients", () => {
    expect(
      queryKeys.tracks({ search: "signal", sort: "newest" }),
    ).toEqual(queryKeys.tracks({ sort: "newest", search: "signal" }));

    const first = renderApp(createElement("div", null, "First"));
    first.queryClient.setQueryData(queryKeys.setup, { engine: "ready" });
    first.unmount();
    const second = renderApp(createElement("div", null, "Second"));

    expect(second.queryClient.getQueryData(queryKeys.setup)).toBeUndefined();
  });

  it("builds same-origin media paths from the inferred route tree", () => {
    const client = createApiClient();

    expect(client.trackAudioUrl("track-id")).toBe(
      "/api/tracks/track-id/audio/mp3",
    );
    expect(client.trackDownloadUrl("track-id", "wav")).toBe(
      "/api/tracks/track-id/download/wav",
    );
  });
});
