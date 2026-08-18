import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DomainError } from "@music-creator/domain";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "../../diagnostics/logger";
import type { EngineHealth } from "../../engine/music-engine";
import { ManagedPaths } from "../media/managed-paths";
import { ACE_STEP_MANIFEST } from "./manifest";

export type ProcessManagerState =
  | "stopped"
  | "starting"
  | "ready"
  | "failed";

export interface ProcessInvocation {
  command: string;
  arguments: readonly string[];
  cwd: string;
  environment: Record<string, string>;
  logPath: string;
}

export interface ManagedProcess {
  pid: number;
  exited: Promise<ManagedProcessExit>;
  logsFlushed: Promise<void>;
  kill(signal: "SIGTERM" | "SIGKILL"): void;
}

export interface ManagedProcessExit {
  exitCode: number;
  signalCode?: string;
  resourceUsage?: {
    maxRssBytes: number;
    userCpuMicros: number;
    systemCpuMicros: number;
  };
}

export interface EngineProcessExitDiagnostics extends ManagedProcessExit {
  pid: number;
  exitedAt: number;
  uptimeMs: number;
  expected: boolean;
}

export interface EngineProcessDiagnostics {
  state: ProcessManagerState;
  pid?: number;
  startedAt?: number;
  lastExit?: EngineProcessExitDiagnostics;
}

export type ProcessSpawner = (
  invocation: ProcessInvocation,
) => Promise<ManagedProcess>;

async function pumpToWriter(
  stream: ReadableStream<Uint8Array>,
  writer: ReturnType<ReturnType<typeof Bun.file>["writer"]>,
) {
  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    writer.write(value);
    await writer.flush();
  }
}

function spawnEngineProcess(invocation: ProcessInvocation) {
  return Bun.spawn([invocation.command, ...invocation.arguments], {
    cwd: invocation.cwd,
    env: { ...Bun.env, ...invocation.environment },
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function rotateRawLog(logPath: string, maxFiles = 3): Promise<void> {
  await rm(`${logPath}.${maxFiles - 1}`, { force: true });
  for (let index = maxFiles - 2; index >= 1; index -= 1) {
    try {
      await rename(`${logPath}.${index}`, `${logPath}.${index + 1}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  try {
    await rename(logPath, `${logPath}.1`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export const spawnManagedProcess: ProcessSpawner = async (invocation) => {
  await mkdir(dirname(invocation.logPath), { recursive: true });
  await rotateRawLog(invocation.logPath);
  await Bun.write(invocation.logPath, "");
  const writer = Bun.file(invocation.logPath).writer();
  let child: ReturnType<typeof spawnEngineProcess>;

  try {
    child = spawnEngineProcess(invocation);
  } catch (error) {
    writer.end();
    throw new DomainError(
      "ENGINE_START_FAILED",
      "The ACE-Step process could not be started.",
      { reason: error instanceof Error ? error.message : String(error) },
    );
  }

  const logsFlushed = Promise.all([
    pumpToWriter(child.stdout, writer),
    pumpToWriter(child.stderr, writer),
  ])
    .then(() => undefined)
    .finally(() => writer.end());

  const exited = child.exited.then((exitCode): ManagedProcessExit => {
    const usage = child.resourceUsage();
    return {
      exitCode,
      ...(child.signalCode ? { signalCode: child.signalCode } : {}),
      ...(usage
        ? {
            resourceUsage: {
              maxRssBytes: usage.maxRSS,
              userCpuMicros: Number(usage.cpuTime.user),
              systemCpuMicros: Number(usage.cpuTime.system),
            },
          }
        : {}),
    };
  });

  return {
    pid: child.pid,
    exited,
    logsFlushed,
    kill: (signal) => child.kill(signal),
  };
};

export interface AceStepProcessManagerOptions {
  paths: ManagedPaths;
  installDirectory: string;
  health: (signal?: AbortSignal) => Promise<EngineHealth>;
  spawner?: ProcessSpawner;
  startupTimeoutMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  logger?: DiagnosticLogger;
}

async function directoryExistsAndIsNonEmpty(path: string): Promise<boolean> {
  try {
    return (await readdir(path)).length > 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export class AceStepProcessManager {
  state: ProcessManagerState = "stopped";
  private readonly paths: ManagedPaths;
  private readonly installDirectory: string;
  private readonly healthCheck: (signal?: AbortSignal) => Promise<EngineHealth>;
  private readonly spawner: ProcessSpawner;
  private readonly startupTimeoutMs: number;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly logger: DiagnosticLogger;
  private process: ManagedProcess | undefined;
  private exitHandled: Promise<void> | undefined;
  private startedAt: number | undefined;
  private lastExit: EngineProcessExitDiagnostics | undefined;
  private lifecycle = 0;

  constructor(options: AceStepProcessManagerOptions) {
    this.paths = options.paths;
    this.installDirectory = this.paths.assertManaged(options.installDirectory);
    this.healthCheck = options.health;
    this.spawner = options.spawner ?? spawnManagedProcess;
    this.startupTimeoutMs = options.startupTimeoutMs ?? 120_000;
    this.now = options.now ?? Date.now;
    this.logger = options.logger ?? noopDiagnosticLogger;
    this.sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  diagnostics(): EngineProcessDiagnostics {
    return {
      state: this.state,
      ...(this.process ? { pid: this.process.pid } : {}),
      ...(this.startedAt === undefined ? {} : { startedAt: this.startedAt }),
      ...(this.lastExit ? { lastExit: this.lastExit } : {}),
    };
  }

  async start(): Promise<EngineHealth> {
    if (this.state === "starting" || this.state === "ready") {
      throw new DomainError(
        "ENGINE_ALREADY_RUNNING",
        "The ACE-Step process is already running.",
      );
    }
    this.state = "starting";
    const lifecycle = (this.lifecycle += 1);
    try {
      if (!(await directoryExistsAndIsNonEmpty(this.installDirectory))) {
        throw new DomainError(
          "MODEL_NOT_INSTALLED",
          "Install ACE-Step before starting the local engine.",
        );
      }

      const outputDirectory = this.paths.engineOutputDirectory(
        ACE_STEP_MANIFEST.engineId,
      );
      const logPath = this.paths.logFile("ace-step.log");
      await Promise.all([
        mkdir(outputDirectory, { recursive: true }),
        mkdir(dirname(logPath), { recursive: true }),
      ]);

      let exited = false;
      const process = await this.spawner({
        command: join(this.installDirectory, ".venv", "bin", "acestep-api"),
        arguments: [
          "--host",
          ACE_STEP_MANIFEST.host,
          "--port",
          String(ACE_STEP_MANIFEST.port),
        ],
        cwd: this.installDirectory,
        environment: {
          ACESTEP_DEVICE: ACE_STEP_MANIFEST.device,
          ACESTEP_INIT_LLM: "true",
          ACESTEP_NO_INIT: "false",
          ACESTEP_LM_DEVICE: ACE_STEP_MANIFEST.device,
          ACESTEP_LM_BACKEND: ACE_STEP_MANIFEST.lmBackend,
          ACESTEP_CONFIG_PATH: ACE_STEP_MANIFEST.modelId,
          ACESTEP_LM_MODEL_PATH: ACE_STEP_MANIFEST.lmModelId,
          ACESTEP_TMPDIR: outputDirectory,
          ACESTEP_OUTPUT_DIR: outputDirectory,
          TOKENIZERS_PARALLELISM: "false",
        },
        logPath,
      });
      this.process = process;
      this.startedAt = this.now();
      const startedAt = this.startedAt;
      this.lastExit = undefined;
      await this.logger
        .write({
          level: "info",
          event: "engine.process.started",
          context: {
            pid: process.pid,
            engineId: ACE_STEP_MANIFEST.engineId,
            modelId: ACE_STEP_MANIFEST.modelId,
            lmModelId: ACE_STEP_MANIFEST.lmModelId,
            device: ACE_STEP_MANIFEST.device,
          },
        })
        .catch(() => undefined);
      this.exitHandled = process.exited.then(async (result) => {
        exited = true;
        const exitedAt = this.now();
        const expected =
          lifecycle !== this.lifecycle || this.process !== process;
        this.lastExit = {
          pid: process.pid,
          exitedAt,
          uptimeMs: Math.max(exitedAt - startedAt, 0),
          expected,
          ...result,
        };
        if (this.process === process) {
          this.process = undefined;
          this.startedAt = undefined;
          this.state = "failed";
        }
        await process.logsFlushed.catch(() => undefined);
        await this.logger
          .write({
            level: expected ? "info" : "error",
            event: "engine.process.exited",
            context: { ...this.lastExit },
          })
          .catch(() => undefined);
      });

      const deadline = this.now() + this.startupTimeoutMs;
      let delay = 250;
      while (
        this.now() <= deadline &&
        !exited &&
        lifecycle === this.lifecycle
      ) {
        const remaining = Math.max(deadline - this.now(), 1);
        const health = await this.healthCheck(
          AbortSignal.timeout(Math.min(remaining, 5_000)),
        ).catch(
          (): EngineHealth => ({ status: "unavailable" }),
        );
        if (health.status === "ready" && lifecycle === this.lifecycle) {
          this.state = "ready";
          await this.logger
            .write({
              level: "info",
              event: "engine.process.ready",
              context: {
                pid: process.pid,
                startupMs: Math.max(this.now() - startedAt, 0),
                device: health.device,
                modelId: health.modelId,
              },
            })
            .catch(() => undefined);
          return health;
        }
        if (this.now() + delay > deadline) break;
        await this.sleep(delay);
        delay = Math.min(delay * 2, 5_000);
      }

      if (lifecycle !== this.lifecycle) {
        throw new DomainError(
          "ENGINE_START_CANCELLED",
          "ACE-Step startup was cancelled.",
        );
      }
      if (exited) {
        throw new DomainError(
          "ENGINE_START_FAILED",
          "The ACE-Step process exited before becoming ready.",
        );
      }
      throw new DomainError(
        "ENGINE_START_TIMEOUT",
        "ACE-Step did not become ready within two minutes.",
      );
    } catch (error) {
      await this.logger
        .write({
          level: "error",
          event: "engine.process.start_failed",
          context: {
            error,
            process: this.diagnostics(),
          },
        })
        .catch(() => undefined);
      await this.stop();
      this.state =
        error instanceof DomainError &&
        (error.code === "MODEL_NOT_INSTALLED" ||
          error.code === "ENGINE_START_CANCELLED")
          ? "stopped"
          : "failed";
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.lifecycle += 1;
    const process = this.process;
    const exitHandled = this.exitHandled;
    this.process = undefined;
    this.startedAt = undefined;
    this.state = "stopped";
    if (!process) return;

    process.kill("SIGTERM");
    const exited = await Promise.race([
      process.exited.then(() => true),
      this.sleep(5_000).then(() => false),
    ]);
    if (!exited) {
      process.kill("SIGKILL");
      await process.exited;
    }
    await exitHandled;
  }
}
