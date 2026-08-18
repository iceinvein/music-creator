import { mkdir, statfs } from "node:fs/promises";
import type { SetupStatus } from "@music-creator/domain";
import type { EngineHealth } from "../../engine/music-engine";
import type { ManagedPaths } from "../media/managed-paths";
import { directoryBytes } from "../settings/storage";
import type { ModelRuntime } from "./routes";

export class FakeModelRuntime implements ModelRuntime {
  constructor(private readonly paths: ManagedPaths) {}

  async setup(): Promise<SetupStatus> {
    await mkdir(this.paths.root, { recursive: true });
    const [disk, tracksBytes, referencesBytes] = await Promise.all([
      statfs(this.paths.root),
      directoryBytes(this.paths.tracksRoot()),
      directoryBytes(this.paths.referencesRoot()),
    ]);
    return {
      prerequisites: ["git", "uv", "ffmpeg", "ffprobe"].map((name) => ({
        name: name as "git" | "uv" | "ffmpeg" | "ffprobe",
        status: "ready" as const,
      })),
      engine: "ready",
      mpsAvailable: process.platform === "darwin" && process.arch === "arm64",
      selectedModelId: "fake-model",
      freeDiskBytes: Number(disk.bavail) * Number(disk.bsize),
      mediaLibraryBytes: tracksBytes + referencesBytes,
      model: {
        engineId: "fake",
        modelId: "fake-model",
        displayName: "Deterministic fake model",
        installStatus: "ready",
        repository: "local://music-creator/fake-engine",
        ref: "test",
        commit: "deterministic",
        license: "Internal test fixture",
        bytesOnDisk: 0,
        progress: [],
        fallbackModelId: "fake-model",
        fallbackLmModelId: "none",
      },
    };
  }

  async install(modelId: string) {
    return {
      engineId: "fake",
      modelId,
      status: "ready" as const,
      localPath: this.paths.engineOutputDirectory("fake"),
      bytesOnDisk: 0,
    };
  }

  async start(modelId: string): Promise<EngineHealth> {
    return { status: "ready", device: "test", modelId };
  }

  async stop() {
    return { status: "stopped" as const };
  }

  async benchmark() {
    return {
      modelId: "fake-model",
      audioSeconds: 10,
      elapsedSeconds: 0.25,
      realtimeFactor: 40,
    };
  }

  async shutdown(): Promise<void> {}
}
