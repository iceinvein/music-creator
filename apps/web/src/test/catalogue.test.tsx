import type { TrackDetail } from "@music-creator/domain";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { renderProductionApp } from "@/test/render";
import {
  conversationId,
  trackFixture,
  trackId,
} from "@/test/mock-api";

const silverStatic = trackFixture({
  genre: "UK garage",
  seed: 4242,
  isFavourite: true,
});

const trackDetail: TrackDetail = {
  ...silverStatic,
  conversationId,
  prompt: "Nocturnal UK garage with clipped drums",
  blueprintSummary: "Half-time opening, bright drop, restrained outro.",
  parameters: {
    conversationId,
    prompt: "Nocturnal UK garage with clipped drums",
    mode: "inspired",
    composition: "instrumental",
    durationSeconds: 300,
    quality: "high",
    referenceId: "018ff95e-0f1f-7ba0-a453-d92a96987d55",
  },
  reference: {
    id: "018ff95e-0f1f-7ba0-a453-d92a96987d55",
    originalName: "night-drive.wav",
    mimeType: "audio/wav",
    durationSeconds: 92,
    createdAt: silverStatic.createdAt - 1000,
  },
  attempts: [
    {
      jobId: silverStatic.jobId,
      status: "completed",
      createdAt: silverStatic.createdAt,
    },
  ],
  files: { wavBytes: 52_428_800, mp3Bytes: 7_340_032 },
  generatedAt: silverStatic.createdAt,
  generationStartedAt: silverStatic.createdAt - 4_000,
  generationElapsedSeconds: 4,
  lastPlayedAt: silverStatic.createdAt + 60_000,
};

beforeEach(() => {
  vi.spyOn(apiClient, "listConversations").mockResolvedValue({ items: [] });
  vi.spyOn(apiClient, "listTracks").mockImplementation(async (filters) => ({
    items: filters?.trashed === "true" ? [{ ...silverStatic, trashedAt: Date.now() }] : [silverStatic],
  }));
  vi.spyOn(apiClient, "getTrack").mockResolvedValue(trackDetail as never);
  vi.spyOn(apiClient, "updateTrack").mockResolvedValue(silverStatic as never);
  vi.spyOn(apiClient, "trashTrack").mockResolvedValue();
  vi.spyOn(apiClient, "restoreTrack").mockResolvedValue(silverStatic as never);
  vi.spyOn(apiClient, "deleteTrackPermanently").mockResolvedValue();
  vi.spyOn(apiClient, "emptyTrash").mockResolvedValue({
    deletedTrackIds: [silverStatic.id],
    skippedTrackIds: [],
    failures: [],
    summary: {
      dataDirectory: "/data",
      logsDirectory: "/data/logs",
      totalBytes: 0,
      modelBytes: 0,
      referenceBytes: 0,
      trackBytes: 0,
      stagingBytes: 0,
      mediaBytes: 0,
      logsBytes: 0,
      temporaryBytes: 0,
      trashBytes: 0,
    },
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    this.dispatchEvent(new Event("pause"));
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("catalogue filters", () => {
  it("debounces search by 250ms and keeps every filter in the URL", async () => {
    vi.useFakeTimers();
    const { router } = renderProductionApp({ route: "/catalogue" });
    await act(async () => {});

    const search = screen.getByRole("searchbox", { name: "Search catalogue" });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(search).toHaveFocus();
    fireEvent.change(search, {
      target: { value: "silver" },
    });
    act(() => vi.advanceTimersByTime(249));
    expect(router.state.location.search).not.toContain("search=silver");
    act(() => vi.advanceTimersByTime(1));
    expect(router.state.location.search).toContain("search=silver");

    fireEvent.change(screen.getByRole("textbox", { name: "Genre" }), {
      target: { value: "UK garage" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Tag" }), {
      target: { value: "night drive" },
    });
    fireEvent.change(screen.getByLabelText("Created after"), {
      target: { value: "2026-07-01" },
    });
    fireEvent.change(screen.getByLabelText("Created before"), {
      target: { value: "2026-07-31" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Generation mode" }), {
      target: { value: "inspired" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Composition" }), {
      target: { value: "instrumental" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Favourite" }), {
      target: { value: "true" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Reference ID" }), {
      target: { value: "018ff95e-0f1f-7ba0-a453-d92a96987d55" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minimum duration" }), {
      target: { value: "60" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Maximum duration" }), {
      target: { value: "360" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Sort tracks" }), {
      target: { value: "recently_played" },
    });

    const params = new URLSearchParams(router.state.location.search);
    expect(Object.fromEntries(params)).toMatchObject({
      search: "silver",
      genre: "UK garage",
      tag: "night drive",
      mode: "inspired",
      composition: "instrumental",
      favourite: "true",
      referenceId: "018ff95e-0f1f-7ba0-a453-d92a96987d55",
      minDuration: "60",
      maxDuration: "360",
      sort: "recently_played",
    });
    expect(Number(params.get("createdAfter"))).toBeGreaterThan(0);
    expect(Number(params.get("createdBefore"))).toBeGreaterThan(
      Number(params.get("createdAfter")),
    );
  });

  it.each(["newest", "oldest", "title", "duration", "recently_played"])(
    "supports the %s sort",
    async (sort) => {
      const { router } = renderProductionApp({ route: "/catalogue" });
      await screen.findByText("Silver Static");
      fireEvent.change(screen.getByRole("combobox", { name: "Sort tracks" }), {
        target: { value: sort },
      });
      expect(new URLSearchParams(router.state.location.search).get("sort")).toBe(sort);
    },
  );
});

describe("catalogue detail and trash", () => {
  it("opens a routed detail sheet and preserves filters when it closes", async () => {
    const user = userEvent.setup();
    const { router } = renderProductionApp({
      route: "/catalogue?genre=UK+garage&sort=title",
    });

    await user.click(await screen.findByRole("link", { name: "Silver Static" }));
    expect(router.state.location.pathname).toBe(`/catalogue/${trackId}`);
    expect(router.state.location.search).toBe("?genre=UK+garage&sort=title");

    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Nocturnal UK garage with clipped drums")).toBeVisible();
    expect(within(sheet).getByText("Half-time opening, bright drop, restrained outro.")).toBeVisible();
    expect(within(sheet).getByText("acestep-v15-turbo")).toBeVisible();
    expect(within(sheet).getByText("4242")).toBeVisible();
    expect(within(sheet).getByText("Inspired By")).toBeVisible();
    expect(within(sheet).getByText("4.0 seconds")).toBeVisible();
    expect(within(sheet).getByText("night-drive.wav")).toBeVisible();
    expect(within(sheet).getByRole("link", { name: "Open conversation" })).toHaveAttribute(
      "href",
      `/chat/${conversationId}`,
    );
    expect(within(sheet).getByText("50.0 MB")).toBeVisible();
    expect(within(sheet).getByText("7.0 MB")).toBeVisible();

    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(router.state.location.pathname).toBe("/catalogue");
    expect(router.state.location.search).toBe("?genre=UK+garage&sort=title");
  });

  it("moves a track to trash only after confirmation", async () => {
    const user = userEvent.setup();
    renderProductionApp({ route: "/catalogue" });

    await user.click(
      await screen.findByRole("button", { name: "Move Silver Static to trash" }),
    );
    expect(apiClient.trashTrack).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Move to trash" }));
    expect(apiClient.trashTrack).toHaveBeenCalledWith(trackId);
  });

  it("restores tracks and requires a second action before permanent deletion", async () => {
    const user = userEvent.setup();
    renderProductionApp({ route: "/catalogue/trash" });

    await user.click(await screen.findByRole("button", { name: "Restore Silver Static" }));
    expect(apiClient.restoreTrack).toHaveBeenCalledWith(trackId);

    await user.click(screen.getByRole("button", { name: "Delete Silver Static permanently" }));
    expect(apiClient.emptyTrash).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete permanently" }));
    expect(apiClient.emptyTrash).toHaveBeenCalledWith([trackId]);
  });

  it("stops and removes the current track when it is permanently deleted", async () => {
    const user = userEvent.setup();
    const { router } = renderProductionApp({ route: "/catalogue" });
    await user.click(await screen.findByRole("button", { name: "Play Silver Static" }));
    expect(within(screen.getByRole("region", { name: "Now playing" })).getByText("Silver Static")).toBeVisible();

    await act(() => router.navigate("/catalogue/trash"));
    await user.click(await screen.findByRole("button", { name: "Delete Silver Static permanently" }));
    await user.click(screen.getByRole("button", { name: "Delete permanently" }));

    expect(
      within(screen.getByRole("region", { name: "Now playing" })).getByText("Nothing playing"),
    ).toBeVisible();
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  });

  it("keeps a failed deletion visible with a diagnostic and retry action", async () => {
    vi.mocked(apiClient.listTracks).mockResolvedValue({
      items: [
        {
          ...silverStatic,
          trashedAt: Date.now(),
          deletionStatus: "deletion_failed",
          deletionDiagnosticId: "MC-AB12CD34",
        },
      ],
    } as never);
    const user = userEvent.setup();
    renderProductionApp({ route: "/catalogue/trash" });

    expect(await screen.findByText(/Deletion needs attention/)).toBeVisible();
    expect(screen.getByText(/MC-AB12CD34/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Restore Silver Static" })).toBeDisabled();
    await user.click(
      screen.getByRole("button", { name: "Retry permanent deletion of Silver Static" }),
    );
    expect(screen.getByRole("button", { name: "Delete permanently" })).toBeVisible();
  });
});
