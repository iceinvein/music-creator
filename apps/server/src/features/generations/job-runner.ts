import {
  JobRepository,
  ReferenceRepository,
  type AppDatabase,
  type GenerationJob,
} from "@music-creator/database";
import { DomainError } from "@music-creator/domain";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "../../diagnostics/logger";
import type {
  EngineGenerationRequest,
  EngineHealth,
  EngineJobStatus,
  MusicEngine,
} from "../../engine/music-engine";
import type { EventNotifier } from "../../runtime/event-notifier";
import { ManagedPaths } from "../media/managed-paths";
import { toPublicGenerationError } from "./error-mapping";
import { isUnsafeAutomaticRetry, unsafeRetryError } from "./safety";

export interface GenerationCompletion {
  outputPath: string;
  metadata: Record<string, unknown>;
}

export type GenerationCompletionHandler = (
  job: GenerationJob,
  completion: GenerationCompletion,
) => Promise<"completed" | void>;

export interface JobRunnerOptions {
  database: AppDatabase;
  engine: MusicEngine;
  notifier: EventNotifier;
  paths: ManagedPaths;
  pollIntervalMs?: number;
  idleIntervalMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
  completionHandler?: GenerationCompletionHandler;
  logger?: DiagnosticLogger;
  engineDiagnostics?: () => unknown;
  ensureEngineReady?: () => Promise<EngineHealth>;
}

export class JobRunner {
  private readonly jobs: JobRepository;
  private readonly references: ReferenceRepository;
  private readonly engine: MusicEngine;
  private readonly notifier: EventNotifier;
  private readonly paths: ManagedPaths;
  private readonly pollIntervalMs: number;
  private readonly idleIntervalMs: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly now: () => number;
  private readonly completionHandler: GenerationCompletionHandler;
  private readonly logger: DiagnosticLogger;
  private readonly engineDiagnostics: (() => unknown) | undefined;
  private readonly ensureEngineReady: (() => Promise<EngineHealth>) | undefined;
  private running = false;
  private stopping = false;
  private loop: Promise<void> | undefined;
  private wake: (() => void) | undefined;
  private wakePending = false;
  private unsubscribe: (() => void) | undefined;

  constructor(options: JobRunnerOptions) {
    this.jobs = new JobRepository(options.database);
    this.references = new ReferenceRepository(options.database);
    this.engine = options.engine;
    this.notifier = options.notifier;
    this.paths = options.paths;
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.idleIntervalMs = options.idleIntervalMs ?? 5_000;
    this.sleep = options.sleep ?? ((milliseconds) => Bun.sleep(milliseconds));
    this.now = options.now ?? Date.now;
    this.logger = options.logger ?? noopDiagnosticLogger;
    this.engineDiagnostics = options.engineDiagnostics;
    this.ensureEngineReady = options.ensureEngineReady;
    this.completionHandler =
      options.completionHandler ??
      (async (_job, completion) => {
        if (!(await Bun.file(completion.outputPath).exists())) {
          throw new DomainError(
            "ENGINE_OUTPUT_MISSING",
            "ACE-Step completed without a readable output file.",
          );
        }
      });
  }

  start(): void {
    if (this.running) return;
    this.stopping = false;
    this.running = true;
    this.unsubscribe = this.notifier.subscribeAll(() => {
      this.wakePending = true;
      this.wake?.();
    });
    this.loop = this.runLoop();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.running = false;
    this.wake?.();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    await this.loop;
    this.loop = undefined;
  }

  async runNext(): Promise<boolean> {
    if (this.jobs.countByStatus("queued") === 0) return false;
    const health = await this.engine
      .health(AbortSignal.timeout(5_000))
      .catch(() => ({ status: "unavailable" as const }));
    if (health.status !== "ready" && !this.ensureEngineReady) {
      await this.logger
        .write({
          level: "warn",
          event: "generation.queue.blocked",
          context: {
            reason: "engine_not_ready",
            engineStatus: health.status,
            queuedJobs: this.jobs.countByStatus("queued"),
          },
        })
        .catch(() => undefined);
      return false;
    }

    const claimed = this.jobs.claimOldestQueued();
    if (!claimed) return false;
    this.notifier.notify(claimed.job.conversationId);
    await this.logger
      .write({
        level: "info",
        event: "generation.job.claimed",
        jobId: claimed.job.id,
        context: {
          durationSeconds: claimed.job.request.durationSeconds,
          attemptOfJobId: claimed.job.attemptOfJobId,
          engineStatus: health.status,
        },
      })
      .catch(() => undefined);

    if (isUnsafeAutomaticRetry(claimed.job)) {
      await this.fail(
        claimed.job.id,
        unsafeRetryError(claimed.job.request.durationSeconds),
      );
      return true;
    }

    if (health.status !== "ready") {
      await this.logger
        .write({
          level: "info",
          event: "generation.engine.auto_starting",
          jobId: claimed.job.id,
          context: { previousStatus: health.status },
        })
        .catch(() => undefined);
      try {
        const started = await this.ensureEngineReady!();
        if (started.status !== "ready") {
          throw new DomainError(
            "ENGINE_UNAVAILABLE",
            "The local engine did not become ready for the queued generation.",
          );
        }
        await this.logger
          .write({
            level: "info",
            event: "generation.engine.ready",
            jobId: claimed.job.id,
            context: {
              modelId: started.modelId,
              device: started.device,
            },
          })
          .catch(() => undefined);
      } catch (error) {
        await this.fail(claimed.job.id, error);
        return true;
      }
    }

    await this.process(claimed.job);
    return true;
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      const processed = await this.runNext().catch(() => false);
      if (!this.running) break;
      if (!processed) await this.waitForWake();
    }
  }

  private async process(claimed: GenerationJob): Promise<void> {
    try {
      if (this.stopping) return;
      let job = this.transition(claimed.id, "planning");
      if (this.isTerminal(job.id)) return;

      const engineRequest = this.engineRequest(job);
      const plan = await this.engine.plan(
        engineRequest,
        AbortSignal.timeout(60_000),
      );
      if (this.stopping) return;
      if (this.cancelIfRequested(job.id)) return;
      this.jobs.recordPlan(job.id, plan.summary);
      this.notifier.notify(job.conversationId);

      job = this.transition(job.id, "generating");
      const submitted = await this.engine.generate(
        engineRequest,
        plan,
        AbortSignal.timeout(60_000),
      );
      if (this.stopping) return;
      this.jobs.setEngineJobId(job.id, submitted.engineJobId);
      if (this.isTerminal(job.id)) return;

      const startedAt = this.now();
      let previousProgress: number | undefined;
      while (true) {
        if (this.stopping) return;
        const current = this.jobs.get(job.id);
        if (!current || ["failed", "cancelled", "completed"].includes(current.status)) {
          return;
        }

        const status = await this.engine.status(
          submitted.engineJobId,
          AbortSignal.timeout(15_000),
        );
        if (this.stopping) return;
        if (status.state === "completed") {
          await this.complete(job.id, status);
          return;
        }
        if (status.state === "failed") {
          const fresh = this.jobs.get(job.id);
          if (!fresh || ["failed", "cancelled", "completed"].includes(fresh.status)) {
            return;
          }
          if (fresh.cancelRequestedAt) {
            this.transition(job.id, "cancelled");
          } else {
            await this.fail(
              job.id,
              new DomainError(
                status.code,
                "The local generation could not be completed.",
                { workerCode: status.code },
              ),
            );
          }
          return;
        }

        if (status.progress !== previousProgress) {
          previousProgress = status.progress;
          this.jobs.recordProgress(
            job.id,
            status.progress,
            Math.max((this.now() - startedAt) / 1_000, 0),
          );
          this.notifier.notify(job.conversationId);
        }
        await this.sleep(this.pollIntervalMs);
      }
    } catch (error) {
      const current = this.jobs.get(claimed.id);
      if (
        current &&
        !["completed", "failed", "cancelled"].includes(current.status)
      ) {
        await this.fail(current.id, error);
      }
    }
  }

  private async complete(
    id: string,
    status: Extract<EngineJobStatus, { state: "completed" }>,
  ): Promise<void> {
    const current = this.jobs.get(id);
    if (!current) return;
    if (current.cancelRequestedAt) {
      this.transition(id, "cancelled");
      return;
    }

    const encoding = this.transition(id, "encoding");
    const completion = await this.completionHandler(encoding, {
      outputPath: status.outputPath,
      metadata: status.metadata,
    });
    if (completion === "completed") {
      this.notifier.notify(encoding.conversationId);
      return;
    }
    this.transition(id, "cataloguing");
    this.transition(id, "completed");
  }

  private engineRequest(job: GenerationJob): EngineGenerationRequest {
    const request = job.request;
    const reference = request.referenceId
      ? this.references.get(request.referenceId)
      : undefined;
    if (request.referenceId && !reference) {
      throw new DomainError("REFERENCE_NOT_FOUND", "Reference not found.");
    }
    const referencePath = reference
      ? this.paths.assertManaged(reference.normalisedPath)
      : undefined;

    return {
      mode: request.mode,
      prompt: request.prompt,
      composition: request.composition,
      durationSeconds: request.durationSeconds,
      quality: request.quality,
      ...(request.mode === "inspired" && referencePath
        ? { referencePath }
        : {}),
      ...(request.mode === "remix" && referencePath
        ? { sourcePath: referencePath }
        : {}),
      ...(request.sourceInfluence === undefined
        ? {}
        : { sourceInfluence: request.sourceInfluence }),
      ...(request.lyrics === undefined ? {} : { lyrics: request.lyrics }),
      ...(request.lyricsMode === undefined
        ? {}
        : { lyricsMode: request.lyricsMode }),
      ...(request.language === undefined ? {} : { language: request.language }),
      ...(request.bpm === undefined ? {} : { bpm: request.bpm }),
      ...(request.key === undefined ? {} : { key: request.key }),
      ...(request.timeSignature === undefined
        ? {}
        : { timeSignature: request.timeSignature }),
      ...(request.seed === undefined ? {} : { seed: request.seed }),
      ...(request.modelId === undefined ? {} : { modelId: request.modelId }),
    };
  }

  private transition(id: string, status: Parameters<JobRepository["transition"]>[1]) {
    const result = this.jobs.transition(id, status);
    this.notifier.notify(result.job.conversationId);
    void this.logger
      .write({
        level: "info",
        event: "generation.job.stage_changed",
        jobId: id,
        context: { stage: status },
      })
      .catch(() => undefined);
    return result.job;
  }

  private async fail(id: string, error: unknown): Promise<void> {
    const { status: _status, ...publicError } = toPublicGenerationError(error);
    const current = this.jobs.get(id);
    await this.logger
      .write({
        level: "error",
        diagnosticId: publicError.diagnosticId,
        code: publicError.code,
        jobId: id,
        context: {
          stage: current?.stage,
          durationSeconds: current?.request.durationSeconds,
          mode: current?.request.mode,
          composition: current?.request.composition,
          quality: current?.request.quality,
          modelId: current?.request.modelId,
          attemptOfJobId: current?.attemptOfJobId,
          engineJobId: current?.engineJobId,
          elapsedMs: current?.startedAt !== undefined
            ? Math.max(this.now() - current.startedAt, 0)
            : undefined,
          engineProcess: this.engineDiagnostics?.(),
          ...(error instanceof DomainError ? error.details : {}),
        },
      })
      .catch(() => undefined);
    const result = this.jobs.transition(id, "failed", { error: publicError });
    this.notifier.notify(result.job.conversationId);
  }

  private isTerminal(id: string): boolean {
    const job = this.jobs.get(id);
    return !job || ["completed", "failed", "cancelled"].includes(job.status);
  }

  private cancelIfRequested(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || ["completed", "failed", "cancelled"].includes(job.status)) {
      return true;
    }
    if (!job?.cancelRequestedAt) return false;
    this.transition(id, "cancelled");
    return true;
  }

  private async waitForWake(): Promise<void> {
    if (this.wakePending) {
      this.wakePending = false;
      return;
    }
    await Promise.race([
      new Promise<void>((resolve) => {
        this.wake = resolve;
      }),
      this.sleep(this.idleIntervalMs),
    ]);
    this.wake = undefined;
    this.wakePending = false;
  }
}
