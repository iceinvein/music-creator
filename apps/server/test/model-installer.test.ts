import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import {
  createDatabase,
  migrateDatabase,
  ModelInstallationRepository,
} from "@music-creator/database";
import { DomainError } from "@music-creator/domain";
import { createApp } from "../src/app";
import type {
  AppLogInput,
  DiagnosticLogger,
} from "../src/diagnostics/logger";
import { FakeMusicEngine } from "../src/engine/fake-engine";
import type { EngineHealth } from "../src/engine/music-engine";
import type {
  CommandInvocation,
  CommandOutput,
  CommandRunner,
} from "../src/features/models/command-runner";
import { ModelInstaller } from "../src/features/models/installer";
import { ACE_STEP_MANIFEST } from "../src/features/models/manifest";
import { LocalModelRuntime } from "../src/features/models/runtime";
import type { ModelRuntime } from "../src/features/models/routes";
import {
  AceStepProcessManager,
  type ManagedProcess,
  type ManagedProcessExit,
  type ProcessSpawner,
  spawnManagedProcess,
} from "../src/features/models/process-manager";
import { ManagedPaths } from "../src/features/media/managed-paths";

const temporaryDirectories: string[] = [];

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "music-creator-models-"));
  temporaryDirectories.push(directory);
  return directory;
}

function modelSetupDetails() {
  return {
    mediaLibraryBytes: 0,
    model: {
      engineId: ACE_STEP_MANIFEST.engineId,
      modelId: ACE_STEP_MANIFEST.modelId,
      displayName: ACE_STEP_MANIFEST.displayName,
      installStatus: "not_installed" as const,
      repository: ACE_STEP_MANIFEST.repository,
      ref: ACE_STEP_MANIFEST.ref,
      commit: ACE_STEP_MANIFEST.commit,
      license: ACE_STEP_MANIFEST.license,
      bytesOnDisk: 0,
      progress: [],
      fallbackModelId: ACE_STEP_MANIFEST.fallbackModelIds[0],
      fallbackLmModelId: ACE_STEP_MANIFEST.fallbackLmModelIds[0],
    },
  };
}

class RecordingCommandRunner implements CommandRunner {
  readonly commands: string[][] = [];
  readonly availableCommands = new Set(["git", "uv", "ffmpeg", "ffprobe"]);
  revision: string = ACE_STEP_MANIFEST.commit;

  async isAvailable(command: string): Promise<boolean> {
    return this.availableCommands.has(command);
  }

  async run(
    invocation: CommandInvocation,
    onOutput?: (output: CommandOutput) => void,
  ) {
    this.commands.push([invocation.command, ...invocation.arguments]);
    onOutput?.({ stream: "stdout", line: `running ${invocation.command}` });
    return {
      exitCode: 0,
      stdout: invocation.arguments.includes("rev-parse") ? this.revision : "",
      stderr: "",
    };
  }
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("ACE-Step runtime manifest", () => {
  it("pins the approved source, Python, MPS backend, and safe local models", () => {
    expect(ACE_STEP_MANIFEST).toMatchObject({
      repository: "https://github.com/ace-step/ACE-Step-1.5.git",
      ref: "v0.1.8",
      commit: "dce621408bee8c31b4fcf4811682eb9359e1bc94",
      python: "3.12",
      host: "127.0.0.1",
      port: 8001,
      device: "mps",
      lmBackend: "pt",
      modelId: "acestep-v15-turbo",
      lmModelId: "acestep-5Hz-lm-1.7B",
    });
  });
});

describe("ModelInstaller", () => {
  it("runs an exact shell-free install and verifies the pinned commit", async () => {
    const root = temporaryDirectory();
    const runner = new RecordingCommandRunner();
    const installer = new ModelInstaller({
      paths: new ManagedPaths(root),
      runner,
    });

    const installation = await installer.installAceStep();
    const installDirectory = join(root, "runtime", "ace-step-v0.1.8");

    expect(runner.commands).toEqual([
      [
        "git",
        "clone",
        "--branch",
        "v0.1.8",
        "--depth",
        "1",
        ACE_STEP_MANIFEST.repository,
        installDirectory,
      ],
      ["git", "-C", installDirectory, "rev-parse", "HEAD"],
      ["uv", "sync", "--project", installDirectory, "--python", "3.12"],
    ]);
    expect(installation).toMatchObject({
      engineId: "ace-step",
      modelId: "acestep-v15-turbo",
      status: "ready",
      localPath: installDirectory,
    });
  });

  it("reports named missing prerequisites before changing the runtime", async () => {
    const runner = new RecordingCommandRunner();
    runner.availableCommands.delete("uv");
    runner.availableCommands.delete("ffmpeg");
    const installer = new ModelInstaller({
      paths: new ManagedPaths(temporaryDirectory()),
      runner,
    });

    await expect(installer.installAceStep()).rejects.toMatchObject({
      code: "PREREQUISITE_MISSING",
      details: { missing: ["uv", "ffmpeg"] },
    });
    expect(runner.commands).toEqual([]);
  });

  it("refuses a source checkout that does not match the pinned commit", async () => {
    const runner = new RecordingCommandRunner();
    runner.revision = "0000000000000000000000000000000000000000";
    const installer = new ModelInstaller({
      paths: new ManagedPaths(temporaryDirectory()),
      runner,
    });

    await expect(installer.installAceStep()).rejects.toMatchObject({
      code: "MODEL_SOURCE_MISMATCH",
    });
    expect(runner.commands.at(-1)?.slice(0, 3)).toEqual([
      "git",
      "-C",
      expect.any(String),
    ]);
  });

  it("does not clone over an existing non-empty runtime directory", async () => {
    const root = temporaryDirectory();
    const installDirectory = join(root, "runtime", "ace-step-v0.1.8");
    mkdirSync(installDirectory, { recursive: true });
    await Bun.write(join(installDirectory, "pyproject.toml"), "[project]\n");
    await Bun.write(join(installDirectory, "keep.txt"), "user data");
    const runner = new RecordingCommandRunner();
    const installer = new ModelInstaller({
      paths: new ManagedPaths(root),
      runner,
    });

    await installer.installAceStep();
    expect(runner.commands.some((command) => command[1] === "clone")).toBe(false);
    expect(await Bun.file(join(installDirectory, "keep.txt")).text()).toBe(
      "user data",
    );
  });

  it("stores bounded installation progress with the pinned manifest", async () => {
    const sqlite = new Database(":memory:");
    const database = createDatabase(sqlite);
    migrateDatabase(database);
    const repository = new ModelInstallationRepository(database);
    const installer = new ModelInstaller({
      paths: new ManagedPaths(temporaryDirectory()),
      runner: new RecordingCommandRunner(),
      repository,
    });

    await installer.installAceStep();

    const installation = repository.get(
      ACE_STEP_MANIFEST.engineId,
      ACE_STEP_MANIFEST.modelId,
    );
    expect(installation?.installStatus).toBe("ready");
    const stored = JSON.parse(installation?.manifestJson ?? "{}") as {
      commit?: string;
      progress?: Array<{ stage: string }>;
    };
    expect(stored.commit).toBe(ACE_STEP_MANIFEST.commit);
    expect(stored.progress?.at(-1)?.stage).toBe("ready");
    sqlite.close();
  });
});

describe("AceStepProcessManager", () => {
  it("rotates raw engine logs and captures child resource usage", async () => {
    const root = temporaryDirectory();
    const logPath = join(root, "logs", "ace-step.log");
    const invocation = (message: string) => ({
      command: process.execPath,
      arguments: ["-e", `console.log(${JSON.stringify(message)})`],
      cwd: root,
      environment: {},
      logPath,
    });

    const first = await spawnManagedProcess(invocation("first run"));
    await expect(first.exited).resolves.toMatchObject({ exitCode: 0 });
    await first.logsFlushed;
    const second = await spawnManagedProcess(invocation("second run"));
    const secondExit = await second.exited;
    await second.logsFlushed;

    expect(secondExit.exitCode).toBe(0);
    expect(secondExit.resourceUsage?.maxRssBytes).toBeGreaterThan(0);
    expect(await readFile(logPath, "utf8")).toContain("second run");
    expect(await readFile(`${logPath}.1`, "utf8")).toContain("first run");
  });

  it("starts only on loopback with the PyTorch MPS environment", async () => {
    const root = temporaryDirectory();
    const installDirectory = join(root, "runtime", "ace-step-v0.1.8");
    mkdirSync(installDirectory, { recursive: true });
    await Bun.write(join(installDirectory, "pyproject.toml"), "[project]\n");
    const invocations: Array<{
      command: string[];
      environment: Record<string, string>;
    }> = [];
    let resolveExit: (result: ManagedProcessExit) => void = () => undefined;
    const process: ManagedProcess = {
      pid: 42,
      exited: new Promise((resolve) => {
        resolveExit = resolve;
      }),
      logsFlushed: Promise.resolve(),
      kill(signal) {
        expect(signal).toBe("SIGTERM");
        resolveExit({ exitCode: 0, signalCode: "SIGTERM" });
      },
    };
    const spawner: ProcessSpawner = async (invocation) => {
      invocations.push({
        command: [invocation.command, ...invocation.arguments],
        environment: invocation.environment,
      });
      return process;
    };
    const healthResponses: EngineHealth[] = [
      { status: "starting" },
      { status: "ready", device: "mps", modelId: ACE_STEP_MANIFEST.modelId },
    ];
    let clock = 0;
    const manager = new AceStepProcessManager({
      paths: new ManagedPaths(root),
      installDirectory,
      spawner,
      health: async () => healthResponses.shift() ?? { status: "ready" },
      now: () => clock,
      sleep: async (milliseconds) => {
        clock += milliseconds;
      },
      resourceReader: async (pid) => ({
        memoryBytes: pid * 1_000_000,
        peakMemoryBytes: pid * 2_000_000,
      }),
    });

    const starting = manager.start();
    expect(manager.state).toBe("starting");
    await expect(manager.start()).rejects.toMatchObject({
      code: "ENGINE_ALREADY_RUNNING",
    });
    await expect(starting).resolves.toMatchObject({ status: "ready" });
    expect(invocations[0]?.command).toEqual([
      join(installDirectory, ".venv", "bin", "acestep-api"),
      "--host",
      "127.0.0.1",
      "--port",
      "8001",
    ]);
    expect(invocations[0]?.environment).toMatchObject({
      ACESTEP_DEVICE: "mps",
      ACESTEP_INIT_LLM: "true",
      ACESTEP_NO_INIT: "false",
      ACESTEP_LM_DEVICE: "mps",
      ACESTEP_LM_BACKEND: "pt",
      ACESTEP_CONFIG_PATH: "acestep-v15-turbo",
      ACESTEP_LM_MODEL_PATH: "acestep-5Hz-lm-1.7B",
      ACESTEP_TMPDIR: join(root, "engine-output", "ace-step"),
    });
    await expect(manager.resources()).resolves.toEqual({
      memoryBytes: 42_000_000,
      peakMemoryBytes: 84_000_000,
    });
    await manager.stop();
    expect(manager.state).toBe("stopped");
  });

  it("force-kills only its child when graceful shutdown times out", async () => {
    const root = temporaryDirectory();
    const installDirectory = join(root, "runtime", "ace-step-v0.1.8");
    mkdirSync(installDirectory, { recursive: true });
    await Bun.write(join(installDirectory, "pyproject.toml"), "[project]\n");
    const signals: string[] = [];
    let resolveExit: (result: ManagedProcessExit) => void = () => undefined;
    let clock = 0;
    const manager = new AceStepProcessManager({
      paths: new ManagedPaths(root),
      installDirectory,
      spawner: async () => ({
        pid: 42,
        exited: new Promise((resolve) => {
          resolveExit = resolve;
        }),
        logsFlushed: Promise.resolve(),
        kill: (signal) => {
          signals.push(signal);
          if (signal === "SIGKILL") {
            resolveExit({ exitCode: 137, signalCode: "SIGKILL" });
          }
        },
      }),
      health: async () => ({ status: "ready" }),
      now: () => clock,
      sleep: async (milliseconds) => {
        clock += milliseconds;
      },
    });

    await manager.start();
    await manager.stop();

    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(clock).toBe(5_000);
  });

  it("adopts a verified ACE-Step listener left behind by a Bun reload", async () => {
    const root = temporaryDirectory();
    const installDirectory = join(root, "runtime", "ace-step-v0.1.8");
    mkdirSync(installDirectory, { recursive: true });
    const signals: string[] = [];
    let resolveExit: (result: ManagedProcessExit) => void = () => undefined;
    const manager = new AceStepProcessManager({
      paths: new ManagedPaths(root),
      installDirectory,
      health: async () => ({ status: "ready" }),
      spawner: async () => {
        throw new Error("An adopted listener must not spawn a second engine.");
      },
      existingProcessFinder: async ({ entrypoint, host, port }) => {
        expect(entrypoint).toBe(
          join(installDirectory, ".venv", "bin", "acestep-api"),
        );
        expect({ host, port }).toEqual({ host: "127.0.0.1", port: 8001 });
        return {
          startedAt: 1_000,
          process: {
            pid: 84,
            exited: new Promise((resolve) => {
              resolveExit = resolve;
            }),
            logsFlushed: Promise.resolve(),
            kill(signal) {
              signals.push(signal);
              resolveExit({ exitCode: 0, signalCode: signal });
            },
          },
        };
      },
      now: () => 61_000,
    });

    await expect(manager.adoptExisting()).resolves.toBe(true);
    expect(manager.diagnostics()).toEqual({
      state: "ready",
      pid: 84,
      startedAt: 1_000,
    });
    await manager.stop();

    expect(signals).toEqual(["SIGTERM"]);
    expect(manager.state).toBe("stopped");
  });

  it("records an unexpected process exit with its signal and peak memory", async () => {
    const root = temporaryDirectory();
    const installDirectory = join(root, "runtime", "ace-step-v0.1.8");
    mkdirSync(installDirectory, { recursive: true });
    await Bun.write(join(installDirectory, "pyproject.toml"), "[project]\n");
    const entries: AppLogInput[] = [];
    const logger: DiagnosticLogger = {
      async write(input) {
        entries.push(input);
      },
      async flush() {},
    };
    let resolveExit: (result: ManagedProcessExit) => void = () => undefined;
    let clock = 1_000;
    const manager = new AceStepProcessManager({
      paths: new ManagedPaths(root),
      installDirectory,
      spawner: async () => ({
        pid: 42,
        exited: new Promise((resolve) => {
          resolveExit = resolve;
        }),
        logsFlushed: Promise.resolve(),
        kill: () => undefined,
      }),
      health: async () => ({ status: "ready" }),
      now: () => clock,
      logger,
    });

    await manager.start();
    clock = 4_500;
    resolveExit({
      exitCode: 137,
      signalCode: "SIGKILL",
      resourceUsage: {
        maxRssBytes: 24_000_000_000,
        userCpuMicros: 12,
        systemCpuMicros: 3,
      },
    });
    await Bun.sleep(0);

    expect(manager.state).toBe("failed");
    expect(manager.diagnostics()).toMatchObject({
      state: "failed",
      lastExit: {
        pid: 42,
        exitCode: 137,
        signalCode: "SIGKILL",
        uptimeMs: 3_500,
        expected: false,
        resourceUsage: { maxRssBytes: 24_000_000_000 },
      },
    });
    expect(entries).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "engine.process.exited",
      }),
    );
  });

  it("maps concurrent install and benchmark failures to conflict responses", async () => {
    const sqlite = new Database(":memory:");
    const database = createDatabase(sqlite);
    migrateDatabase(database);
    const runtime = {
      setup: async () => ({
        prerequisites: [],
        engine: "stopped" as const,
        mpsAvailable: true,
        freeDiskBytes: 1,
        ...modelSetupDetails(),
      }),
      install: async () => {
        throw new DomainError(
          "MODEL_INSTALL_ALREADY_RUNNING",
          "Installation is running.",
        );
      },
      start: async () => ({ status: "ready" as const }),
      stop: async () => {
        throw new DomainError("ENGINE_BUSY", "Engine is working.");
      },
      benchmark: async () => {
        throw new DomainError(
          "BENCHMARK_ALREADY_RUNNING",
          "Benchmark is running.",
        );
      },
    } satisfies ModelRuntime;
    const app = createApp({ database, modelRuntime: runtime });

    expect(
      await app.request("/api/setup/models/ace-step/install", {
        method: "POST",
      }),
    ).toMatchObject({ status: 409 });
    expect(
      await app.request("/api/setup/benchmark", { method: "POST" }),
    ).toMatchObject({ status: 409 });
    expect(
      await app.request("/api/setup/models/ace-step/stop", {
        method: "POST",
      }),
    ).toMatchObject({ status: 409 });
    sqlite.close();
  });
});

describe("LocalModelRuntime", () => {
  it("blocks stop while active and shuts the engine down after three idle minutes", async () => {
    const root = temporaryDirectory();
    const sqlite = new Database(":memory:");
    const database = createDatabase(sqlite);
    migrateDatabase(database);
    let processState: "ready" | "stopped" = "ready";
    let stopCalls = 0;
    let finishWork: (() => void) | undefined;
    let fireIdleTimer: (() => void) | undefined;
    const runtime = new LocalModelRuntime({
      database,
      paths: new ManagedPaths(root),
      runner: new RecordingCommandRunner(),
      engine: new FakeMusicEngine({
        outputDirectory: join(root, "engine-output", "ace-step"),
        pollsBeforeCompletion: 1,
      }),
      processManager: {
        get state() {
          return processState;
        },
        async start() {
          processState = "ready";
          return { status: "ready" as const, device: "mps" };
        },
        async stop() {
          stopCalls += 1;
          processState = "stopped";
        },
        diagnostics: () => ({
          state: processState,
          pid: 42,
          startedAt: 1_000,
        }),
        resources: async () => ({
          memoryBytes: 28_000_000_000,
          peakMemoryBytes: 55_000_000_000,
        }),
      },
      now: () => 61_000,
      idleShutdownMs: 180_000,
      idleSleep: () =>
        new Promise((resolve) => {
          fireIdleTimer = resolve;
        }),
    });

    const work = runtime.withEngineActivity(
      () =>
        new Promise<void>((resolve) => {
          finishWork = resolve;
        }),
    );
    await expect(runtime.stop(ACE_STEP_MANIFEST.modelId)).rejects.toMatchObject({
      code: "ENGINE_BUSY",
    });
    finishWork?.();
    await work;

    const setup = await runtime.setup();
    expect(setup.engineProcess).toEqual({
      pid: 42,
      startedAt: 1_000,
      uptimeMs: 60_000,
      memoryBytes: 28_000_000_000,
      peakMemoryBytes: 55_000_000_000,
      activeOperations: 0,
      idleShutdownAt: 241_000,
    });
    fireIdleTimer?.();
    await Bun.sleep(0);

    expect(stopCalls).toBe(1);
    expect(String(processState)).toBe("stopped");
    sqlite.close();
  });

  it("rejects a second benchmark before the first health check completes", async () => {
    const root = temporaryDirectory();
    const sqlite = new Database(":memory:");
    const database = createDatabase(sqlite);
    migrateDatabase(database);
    let clock = 0;
    const runtime = new LocalModelRuntime({
      database,
      paths: new ManagedPaths(root),
      engine: new FakeMusicEngine({
        outputDirectory: join(root, "engine-output", "ace-step"),
        pollsBeforeCompletion: 1,
      }),
      now: () => clock,
      sleep: async (milliseconds) => {
        clock += milliseconds;
      },
    });

    const running = runtime.benchmark();
    await expect(runtime.benchmark()).rejects.toMatchObject({
      code: "BENCHMARK_ALREADY_RUNNING",
    });
    await expect(running).resolves.toMatchObject({
      modelId: ACE_STEP_MANIFEST.modelId,
      audioSeconds: 10,
    });
    sqlite.close();
  });
});

describe("setup RPC routes", () => {
  it("exposes setup, install, start, stop, and benchmark through the Hono app", async () => {
    const sqlite = new Database(":memory:");
    const database = createDatabase(sqlite);
    migrateDatabase(database);
    const calls: string[] = [];
    const runtime: ModelRuntime = {
      async setup() {
        calls.push("setup");
        return {
          prerequisites: [
            { name: "git", status: "ready" },
            { name: "uv", status: "missing" },
            { name: "ffmpeg", status: "missing" },
            { name: "ffprobe", status: "missing" },
          ],
          engine: "not_installed",
          mpsAvailable: true,
          freeDiskBytes: 1_000_000,
          ...modelSetupDetails(),
        };
      },
      async install(modelId) {
        calls.push(`install:${modelId}`);
        return {
          engineId: "ace-step",
          modelId: ACE_STEP_MANIFEST.modelId,
          status: "ready",
          localPath: "/managed/runtime",
          bytesOnDisk: 100,
        };
      },
      async start(modelId) {
        calls.push(`start:${modelId}`);
        return { status: "ready", device: "mps" };
      },
      async stop(modelId) {
        calls.push(`stop:${modelId}`);
        return { status: "stopped" };
      },
      async benchmark() {
        calls.push("benchmark");
        return {
          modelId: ACE_STEP_MANIFEST.modelId,
          audioSeconds: 10,
          elapsedSeconds: 2,
          realtimeFactor: 5,
        };
      },
    };
    const app = createApp({ database, modelRuntime: runtime });

    expect((await app.request("/api/setup")).status).toBe(200);
    expect(
      (
        await app.request("/api/setup/models/ace-step/install", {
          method: "POST",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("/api/setup/models/ace-step/start", {
          method: "POST",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("/api/setup/models/ace-step/stop", {
          method: "POST",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("/api/setup/benchmark", { method: "POST" })
      ).status,
    ).toBe(200);
    expect(calls).toEqual([
      "setup",
      "install:ace-step",
      "start:ace-step",
      "stop:ace-step",
      "benchmark",
    ]);
    sqlite.close();
  });
});
