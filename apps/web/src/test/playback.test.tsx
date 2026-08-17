import type { Track } from "@music-creator/domain";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Outlet,
  RouterProvider,
  createMemoryRouter,
  type RouteObject,
} from "react-router";
import { apiClient } from "@/api/client";
import { AppProviders, createAppQueryClient } from "@/app/providers";
import { GenerationComposer } from "@/features/generation/generation-composer";
import { GlobalPlayer } from "@/features/player/global-player";
import { SignalRibbon } from "@/features/player/signal-ribbon";
import { TrackCard } from "@/features/player/track-card";
import { trackFixture } from "@/test/mock-api";

const silverStatic = trackFixture();
const neonDust = trackFixture({
  id: "018ff95e-0f1f-7ba0-a453-d92a96987d99",
  jobId: "018ff95e-0f1f-7ba0-a453-d92a96987d98",
  title: "Neon Dust",
  durationSeconds: 184,
  bpm: 118,
  key: "D minor",
});

function renderRoutes(routes: RouteObject[], route: string) {
  const router = createMemoryRouter(routes, { initialEntries: [route] });
  const queryClient = createAppQueryClient(true);
  const result = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...result, router, queryClient };
}

function PlaybackLayout() {
  return (
    <>
      <Outlet />
      <GlobalPlayer />
    </>
  );
}

function playbackRoutes(): RouteObject[] {
  const tracks = [silverStatic, neonDust];
  return [
    {
      path: "/",
      element: <PlaybackLayout />,
      children: [
        {
          path: "chat",
          element: (
            <div>
              {tracks.map((track) => (
                <TrackCard key={track.id} track={track} queue={tracks} />
              ))}
            </div>
          ),
        },
        { path: "catalogue", element: <p>Catalogue route</p> },
      ],
    },
  ];
}

beforeEach(() => {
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

afterEach(() => vi.restoreAllMocks());

describe("persistent playback", () => {
  it("keeps the same audio element and current track while routes change", async () => {
    const user = userEvent.setup();
    const { router } = renderRoutes(playbackRoutes(), "/chat");

    await user.click(screen.getByRole("button", { name: "Play Silver Static" }));
    const audio = screen.getByTestId("global-audio");
    const player = screen.getByRole("region", { name: "Now playing" });
    expect(within(player).getByText("Silver Static")).toBeVisible();

    await act(() => router.navigate("/catalogue"));

    expect(screen.getByTestId("global-audio")).toBe(audio);
    expect(within(player).getByText("Silver Static")).toBeVisible();
    expect(screen.getByText("Catalogue route")).toBeVisible();
  });

  it("seeks, changes volume, replaces tracks, and moves through the queue", async () => {
    const user = userEvent.setup();
    renderRoutes(playbackRoutes(), "/chat");

    await user.click(screen.getByRole("button", { name: "Play Silver Static" }));
    const audio = screen.getByTestId("global-audio") as HTMLAudioElement;
    const player = screen.getByRole("region", { name: "Now playing" });

    fireEvent.change(within(player).getByRole("slider", { name: "Seek Silver Static" }), {
      target: { value: "64" },
    });
    expect(audio.currentTime).toBe(64);
    expect(within(player).getByText("1:04 / 5:00")).toBeVisible();

    const seek = within(player).getByRole("slider", { name: "Seek Silver Static" });
    seek.focus();
    await user.keyboard("{ArrowRight}");
    expect(audio.currentTime).toBe(69);

    fireEvent.change(within(player).getByRole("slider", { name: "Playback volume" }), {
      target: { value: "0.35" },
    });
    expect(audio.volume).toBe(0.35);

    await user.click(within(player).getByRole("button", { name: "Next track" }));
    expect(within(player).getByText("Neon Dust")).toBeVisible();
    expect(audio.src).toContain(`/api/tracks/${neonDust.id}/audio/mp3`);

    await user.click(within(player).getByRole("button", { name: "Previous track" }));
    expect(within(player).getByText("Silver Static")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Play Neon Dust" }));
    expect(within(player).getByText("Neon Dust")).toBeVisible();
  });
});

describe("signal ribbon", () => {
  it("renders server peaks, reports time, and supports keyboard seeking", async () => {
    const user = userEvent.setup();
    const onSeek = vi.fn();
    render(
      <SignalRibbon
        peaks={[0.2, 0.8, 0.5, 1]}
        currentTime={30}
        duration={120}
        label="Seek Silver Static"
        onSeek={onSeek}
      />,
    );

    expect(screen.getByTestId("signal-path")).toHaveAttribute("d", expect.stringContaining("M"));
    expect(screen.getByText("0:30 / 2:00")).toBeVisible();
    const slider = screen.getByRole("slider", { name: "Seek Silver Static" });
    slider.focus();
    await user.keyboard("{ArrowRight}");
    expect(onSeek).toHaveBeenCalledWith(35);
  });
});

describe("track card", () => {
  it("offers playback, favourite, downloads, and catalogue navigation", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "updateTrack").mockResolvedValue(
      trackFixture({ isFavourite: true }) as never,
    );
    renderRoutes(
      [{ path: "*", element: <TrackCard track={silverStatic} /> }],
      "/track",
    );

    const card = screen.getByRole("article", { name: "Silver Static" });
    await user.click(within(card).getByRole("button", { name: "Favourite Silver Static" }));
    expect(apiClient.updateTrack).toHaveBeenCalledWith(silverStatic.id, {
      isFavourite: true,
    });
    expect(
      within(card).getByRole("button", { name: "Remove Silver Static from favourites" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(within(card).getByRole("link", { name: "Download WAV" })).toHaveAttribute(
      "href",
      apiClient.trackDownloadUrl(silverStatic.id, "wav"),
    );
    expect(within(card).getByRole("link", { name: "Download MP3" })).toHaveAttribute(
      "href",
      apiClient.trackDownloadUrl(silverStatic.id, "mp3"),
    );
    expect(within(card).getByRole("link", { name: "Open in catalogue" })).toHaveAttribute(
      "href",
      `/catalogue/${silverStatic.id}`,
    );
  });

  it.each([
    ["Create variation", "create"],
    ["Continue in this style", "create"],
    ["Remix this track", "remix"],
  ] as const)("prefills a draft for %s without submitting", async (action, mode) => {
    const user = userEvent.setup();
    const createGeneration = vi.spyOn(apiClient, "createGeneration");
    renderRoutes(
      [
        { path: "/track", element: <TrackCard track={silverStatic} /> },
        { path: "/", element: <GenerationComposer /> },
      ],
      "/track",
    );

    await user.click(screen.getByRole("button", { name: action }));

    expect(
      (screen.getByRole("textbox", {
        name: "Track description",
      }) as HTMLTextAreaElement).value,
    ).toContain("Silver Static");
    expect(screen.getByRole("combobox", { name: "Mode" })).toHaveTextContent(
      mode === "remix" ? "Remix" : "Create",
    );
    expect(createGeneration).not.toHaveBeenCalled();
  });
});
