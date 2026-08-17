import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { renderProductionApp } from "@/test/render";

const stoppedSetup = {
  prerequisites: [
    { name: "git", status: "ready" },
    { name: "uv", status: "ready" },
    { name: "ffmpeg", status: "ready" },
    { name: "ffprobe", status: "ready" },
  ],
  engine: "stopped",
  mpsAvailable: true,
  selectedModelId: "acestep-v15-turbo",
  freeDiskBytes: 80 * 1024 ** 3,
  mediaLibraryBytes: 1.5 * 1024 ** 3,
  model: {
    engineId: "ace-step",
    modelId: "acestep-v15-turbo",
    displayName: "ACE-Step 1.5 Turbo",
    installStatus: "ready",
    repository: "https://github.com/ace-step/ACE-Step-1.5.git",
    ref: "v0.1.8",
    commit: "dce621408bee8c31b4fcf4811682eb9359e1bc94",
    license: "MIT",
    bytesOnDisk: 12 * 1024 ** 3,
    progress: [
      {
        sequence: 1,
        stage: "verifying_source",
        message: "Pinned source verified.",
        createdAt: 1_785_000_000_000,
      },
      {
        sequence: 2,
        stage: "ready",
        message: "ACE-Step is installed.",
        createdAt: 1_785_000_001_000,
      },
    ],
    fallbackModelId: "acestep-v15-sft",
    fallbackLmModelId: "acestep-5Hz-lm-0.6B",
  },
} as const;

const storage = {
  dataDirectory: "/Users/studio/Music Creator/data",
  logsDirectory: "/Users/studio/Music Creator/data/logs",
  totalBytes: 15 * 1024 ** 3,
  modelBytes: 12 * 1024 ** 3,
  referenceBytes: 512 * 1024 ** 2,
  trackBytes: 1.875 * 1024 ** 3,
  stagingBytes: 256 * 1024 ** 2,
  mediaBytes: 2.5 * 1024 ** 3,
  logsBytes: 128 * 1024 ** 2,
  temporaryBytes: 256 * 1024 ** 2,
  trashBytes: 128 * 1024 ** 2,
};

beforeEach(() => {
  vi.spyOn(apiClient, "listConversations").mockResolvedValue({ items: [] });
  vi.spyOn(apiClient, "getSetup").mockResolvedValue(stoppedSetup as never);
  vi.spyOn(apiClient, "installModel").mockResolvedValue({
    engineId: "ace-step",
    modelId: "acestep-v15-turbo",
    status: "ready",
    localPath: "/runtime/ace-step-v0.1.8",
    bytesOnDisk: 12 * 1024 ** 3,
  });
  vi.spyOn(apiClient, "startModel").mockResolvedValue({
    status: "ready",
    device: "mps",
    modelId: "acestep-v15-turbo",
  });
  vi.spyOn(apiClient, "benchmarkModel").mockResolvedValue({
    modelId: "acestep-v15-turbo",
    audioSeconds: 10,
    elapsedSeconds: 20,
    realtimeFactor: 0.5,
  });
  vi.spyOn(apiClient, "getStorage").mockResolvedValue(storage);
  vi.spyOn(apiClient, "cleanupStorage").mockResolvedValue({
    ...storage,
    logsBytes: 0,
    totalBytes: storage.totalBytes - storage.logsBytes,
  });
});

afterEach(() => vi.restoreAllMocks());

describe("Models", () => {
  it("shows source, licence, prerequisites, install progress, and local capacity", async () => {
    renderProductionApp({ route: "/models" });

    expect(await screen.findByRole("heading", { name: "Models" })).toBeVisible();
    expect(screen.getByRole("link", { name: "ACE-Step upstream source" })).toHaveAttribute(
      "href",
      "https://github.com/ace-step/ACE-Step-1.5.git",
    );
    expect(screen.getByText("MIT licence")).toBeVisible();
    expect(screen.getByText("ACE-Step 1.5 Turbo")).toBeVisible();
    expect(screen.getByText("Selected model")).toBeVisible();
    expect(screen.getByText("Apple MPS available")).toBeVisible();
    expect(screen.getByText("12.0 GB")).toBeVisible();
    expect(screen.getByText("1.5 GB")).toBeVisible();
    expect(screen.getByText("80.0 GB")).toBeVisible();
    expect(screen.getByText("Pinned source verified.")).toBeVisible();
    expect(screen.getByText("ACE-Step is installed.")).toBeVisible();

    const prerequisites = screen.getByRole("list", { name: "Prerequisites" });
    for (const name of ["Git", "uv", "FFmpeg", "FFprobe"]) {
      expect(within(prerequisites).getByText(name)).toBeVisible();
    }
    expect(screen.getByText("Installed, engine stopped")).toBeVisible();
    expect(screen.queryByText("Ready for generation")).toBeNull();
  });

  it("starts the selected model and waits for a successful health refresh", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getSetup)
      .mockResolvedValueOnce(stoppedSetup as never)
      .mockResolvedValue({ ...stoppedSetup, engine: "ready" } as never);
    renderProductionApp({ route: "/models" });

    await user.click(await screen.findByRole("button", { name: "Start engine" }));
    expect(apiClient.startModel).toHaveBeenCalledWith("acestep-v15-turbo");
    expect(await screen.findByText("Ready for generation")).toBeVisible();
  });

  it("shows benchmark output and recommends the smaller fallback when slow", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getSetup).mockResolvedValue({
      ...stoppedSetup,
      engine: "ready",
    } as never);
    renderProductionApp({ route: "/models" });

    await user.click(await screen.findByRole("button", { name: "Run benchmark" }));
    expect(apiClient.benchmarkModel).toHaveBeenCalledOnce();
    expect(await screen.findByText("0.50× realtime")).toBeVisible();
    expect(screen.getByText(/acestep-v15-sft/)).toBeVisible();
    expect(screen.getByText(/acestep-5Hz-lm-0.6B/)).toBeVisible();
  });
});

describe("Settings", () => {
  it("shows the local paths, storage ledger, and confirmed cleanup categories", async () => {
    const user = userEvent.setup();
    renderProductionApp({ route: "/settings" });

    expect(await screen.findByRole("heading", { name: "Settings" })).toBeVisible();
    expect(screen.getByText("/Users/studio/Music Creator/data")).toBeVisible();
    expect(screen.getByText("/Users/studio/Music Creator/data/logs")).toBeVisible();
    expect(screen.getByText("15.0 GB")).toBeVisible();
    const ledger = screen.getByRole("region", { name: "Managed data" });
    expect(within(ledger).getByText("Models")).toBeVisible();
    expect(within(ledger).getByText("Tracks")).toBeVisible();
    expect(within(ledger).getByText("References")).toBeVisible();
    expect(within(ledger).getByText("Trash")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Clear runtime logs" }));
    expect(apiClient.cleanupStorage).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Runtime logs")).toBeVisible();
    expect(within(dialog).getByText("128.0 MB")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Clear selected data" }));
    expect(apiClient.cleanupStorage).toHaveBeenCalledWith(["logs"]);
  });
});
