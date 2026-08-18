import { mkdir, statfs } from "node:fs/promises";
import {
  ModelInstallationRepository,
  type AppDatabase,
} from "@music-creator/database";
import {
  DomainError,
  type ModelBenchmark,
  type ModelInstallProgress,
  type SetupStatus,
} from "@music-creator/domain";
import { AceStepEngine } from "../../engine/ace-step-client";
import type { DiagnosticLogger } from "../../diagnostics/logger";
import type {
  EngineCompositionPlan,
  EngineGenerationRequest,
  EngineHealth,
  MusicEngine,
} from "../../engine/music-engine";
import { ManagedPaths } from "../media/managed-paths";
import { directoryBytes } from "../settings/storage";
import { BunCommandRunner, type CommandRunner } from "./command-runner";
import { ModelInstaller } from "./installer";
import { ACE_STEP_MANIFEST } from "./manifest";
import {
  AceStepProcessManager,
  type EngineProcessDiagnostics,
  type ProcessManagerState,
} from "./process-manager";
import type { ModelBenchmarkResult, ModelRuntime } from "./routes";

const BENCHMARK_AUDIO_SECONDS = 10;
const BENCHMARK_TIMEOUT_MS = 10 * 60 * 1_000;

interface RuntimeProcessManager {
  readonly state: ProcessManagerState;
  start(): Promise<EngineHealth>;
  stop(): Promise<void>;
  diagnostics?(): EngineProcessDiagnostics;
}

export interface LocalModelRuntimeOptions {
  database: AppDatabase;
  paths: ManagedPaths;
  runner?: CommandRunner;
  engine?: MusicEngine;
  processManager?: RuntimeProcessManager;
  commands?: {
    git?: string;
    uv?: string;
    ffmpeg?: string;
    ffprobe?: string;
  };
  aceStepBaseUrl?: string;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  logger?: DiagnosticLogger;
}

function assertAceStep(modelId: string) {
  if (
    modelId !== ACE_STEP_MANIFEST.engineId &&
    modelId !== ACE_STEP_MANIFEST.modelId
  ) {
    throw new DomainError(
      "MODEL_NOT_SUPPORTED",
      `The local runtime does not support model "${modelId}".`,
    );
  }
}

function benchmarkRequest(): EngineGenerationRequest {
  return {
    mode: "create",
    prompt: "Warm ambient synthesizer pulse with a steady, minimal rhythm.",
    composition: "instrumental",
    durationSeconds: BENCHMARK_AUDIO_SECONDS,
    quality: "draft",
    lyricsMode: "none",
    modelId: ACE_STEP_MANIFEST.modelId,
  };
}

function storedModelState(
  installation: ReturnType<ModelInstallationRepository["get"]>,
) {
  let progress: ModelInstallProgress[] = [];
  let benchmark: ModelBenchmark | undefined;
  if (installation) {
    try {
      const manifest = JSON.parse(installation.manifestJson) as {
        progress?: ModelInstallProgress[];
      };
      if (Array.isArray(manifest.progress)) progress = manifest.progress;
    } catch {
      progress = [];
    }
    try {
      if (installation.benchmarkJson) {
        benchmark = JSON.parse(installation.benchmarkJson) as ModelBenchmark;
      }
    } catch {
      benchmark = undefined;
    }
  }
  return { progress, benchmark };
}

export class LocalModelRuntime implements ModelRuntime {
  private readonly paths: ManagedPaths;
  private readonly installations: ModelInstallationRepository;
  private readonly installer: ModelInstaller;
  private readonly engine: MusicEngine;
  private readonly processManager: RuntimeProcessManager;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private benchmarkRunning = false;

  constructor(options: LocalModelRuntimeOptions) {
    this.paths = options.paths;
    this.installations = new ModelInstallationRepository(options.database);
    this.installer = new ModelInstaller({
      paths: options.paths,
      runner: options.runner ?? new BunCommandRunner(),
      repository: this.installations,
      ...(options.commands ? { commands: options.commands } : {}),
    });
    this.engine =
      options.engine ??
      new AceStepEngine({
        baseUrl:
          options.aceStepBaseUrl ??
          `http://${ACE_STEP_MANIFEST.host}:${ACE_STEP_MANIFEST.port}`,
        outputDirectory: options.paths.engineOutputDirectory(
          ACE_STEP_MANIFEST.engineId,
        ),
      });
    this.processManager =
      options.processManager ??
      new AceStepProcessManager({
        paths: options.paths,
        installDirectory: this.installer.installDirectory,
        health: (signal) => this.engine.health(signal),
        ...(options.logger ? { logger: options.logger } : {}),
      });
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  engineDiagnostics(): EngineProcessDiagnostics {
    return (
      this.processManager.diagnostics?.() ?? { state: this.processManager.state }
    );
  }

  async setup(): Promise<SetupStatus> {
    await mkdir(this.paths.root, { recursive: true });
    const [prerequisites, disk, health, tracksBytes, referencesBytes] =
      await Promise.all([
        this.installer.prerequisites(),
        statfs(this.paths.root),
        this.engine.health(AbortSignal.timeout(1_000)),
        directoryBytes(this.paths.tracksRoot()),
        directoryBytes(this.paths.referencesRoot()),
      ]);
    const installation = this.installations.get(
      ACE_STEP_MANIFEST.engineId,
      ACE_STEP_MANIFEST.modelId,
    );
    const stored = storedModelState(installation);

    let engine: SetupStatus["engine"];
    if (!installation) {
      engine = "not_installed";
    } else if (installation.installStatus === "failed") {
      engine = "failed";
    } else if (installation.installStatus === "installing") {
      engine = "starting";
    } else if (this.processManager.state === "failed") {
      engine = "failed";
    } else if (this.processManager.state === "starting") {
      engine = "starting";
    } else if (health.status === "ready") {
      engine = "ready";
    } else {
      engine = "stopped";
    }

    return {
      prerequisites,
      engine,
      mpsAvailable: process.platform === "darwin" && process.arch === "arm64",
      ...(installation?.installStatus === "ready"
        ? { selectedModelId: installation.modelId }
        : {}),
      freeDiskBytes: Number(disk.bavail) * Number(disk.bsize),
      mediaLibraryBytes: tracksBytes + referencesBytes,
      model: {
        engineId: ACE_STEP_MANIFEST.engineId,
        modelId: ACE_STEP_MANIFEST.modelId,
        displayName: ACE_STEP_MANIFEST.displayName,
        installStatus: installation?.installStatus ?? "not_installed",
        repository: ACE_STEP_MANIFEST.repository,
        ref: ACE_STEP_MANIFEST.ref,
        commit: ACE_STEP_MANIFEST.commit,
        license: ACE_STEP_MANIFEST.license,
        bytesOnDisk: installation?.bytesOnDisk ?? 0,
        progress: stored.progress,
        ...(stored.benchmark ? { benchmark: stored.benchmark } : {}),
        fallbackModelId: ACE_STEP_MANIFEST.fallbackModelIds[0],
        fallbackLmModelId: ACE_STEP_MANIFEST.fallbackLmModelIds[0],
      },
    };
  }

  async install(modelId: string) {
    assertAceStep(modelId);
    return this.installer.installAceStep();
  }

  async start(modelId: string) {
    assertAceStep(modelId);
    const installation = this.installations.get(
      ACE_STEP_MANIFEST.engineId,
      ACE_STEP_MANIFEST.modelId,
    );
    if (installation?.installStatus !== "ready") {
      throw new DomainError(
        "MODEL_NOT_INSTALLED",
        "Install and verify ACE-Step before starting the local engine.",
      );
    }

    const existingHealth = await this.engine.health(AbortSignal.timeout(1_000));
    const health =
      existingHealth.status === "ready"
        ? existingHealth
        : await this.processManager.start();
    this.installations.recordHealthCheck(
      ACE_STEP_MANIFEST.engineId,
      ACE_STEP_MANIFEST.modelId,
    );
    return health;
  }

  async ensureReady(): Promise<EngineHealth> {
    try {
      return await this.start(ACE_STEP_MANIFEST.modelId);
    } catch (error) {
      if (
        !(error instanceof DomainError) ||
        error.code !== "ENGINE_ALREADY_RUNNING"
      ) {
        throw error;
      }
    }

    const deadline = this.now() + 120_000;
    while (this.now() <= deadline) {
      const health = await this.engine
        .health(AbortSignal.timeout(5_000))
        .catch((): EngineHealth => ({ status: "unavailable" }));
      if (health.status === "ready") return health;
      if (this.processManager.state !== "starting") break;
      await this.sleep(500);
    }
    throw new DomainError(
      "ENGINE_UNAVAILABLE",
      "The local engine did not become ready for the queued generation.",
    );
  }

  async benchmark(): Promise<ModelBenchmarkResult> {
    if (this.benchmarkRunning) {
      throw new DomainError(
        "BENCHMARK_ALREADY_RUNNING",
        "An ACE-Step benchmark is already running.",
      );
    }
    this.benchmarkRunning = true;
    try {
      const health = await this.engine.health(AbortSignal.timeout(1_000));
      if (health.status !== "ready") {
        throw new DomainError(
          "ENGINE_UNAVAILABLE",
          "Start ACE-Step before running the benchmark.",
        );
      }

      const startedAt = this.now();
      const request = benchmarkRequest();
      const plan: EngineCompositionPlan = await this.engine.plan(
        request,
        AbortSignal.timeout(30_000),
      );
      const { engineJobId } = await this.engine.generate(
        request,
        plan,
        AbortSignal.timeout(30_000),
      );
      const deadline = startedAt + BENCHMARK_TIMEOUT_MS;

      while (this.now() <= deadline) {
        const status = await this.engine.status(
          engineJobId,
          AbortSignal.timeout(10_000),
        );
        if (status.state === "completed") {
          const elapsedSeconds = Math.max(
            (this.now() - startedAt) / 1_000,
            0.001,
          );
          const benchmark = {
            modelId: ACE_STEP_MANIFEST.modelId,
            audioSeconds: BENCHMARK_AUDIO_SECONDS,
            elapsedSeconds,
            realtimeFactor: BENCHMARK_AUDIO_SECONDS / elapsedSeconds,
          };
          this.installations.recordBenchmark(
            ACE_STEP_MANIFEST.engineId,
            ACE_STEP_MANIFEST.modelId,
            benchmark,
          );
          return benchmark;
        }
        if (status.state === "failed") {
          throw new DomainError(status.code, status.message);
        }
        await this.sleep(500);
      }

      throw new DomainError(
        "BENCHMARK_TIMEOUT",
        "ACE-Step did not finish the benchmark within ten minutes.",
      );
    } finally {
      this.benchmarkRunning = false;
    }
  }

  async shutdown(): Promise<void> {
    await this.processManager.stop();
  }
}
