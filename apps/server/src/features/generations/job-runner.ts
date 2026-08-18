import {
  AnalysisRepository,
  JobRepository,
  ReferenceRepository,
  type AnalysisJob,
  type AppDatabase,
  type GenerationJob,
} from "@music-creator/database";
import { DomainError } from "@music-creator/domain";
import { mkdir, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "../../diagnostics/logger";
import type {
  EngineGenerationRequest,
  EngineAudioAnalysisStatus,
  EngineHealth,
  EngineJobStatus,
  AudioAnalysisEngine,
  MusicEngine,
} from "../../engine/music-engine";
import type { EventNotifier } from "../../runtime/event-notifier";
import { ManagedPaths } from "../media/managed-paths";
import { createMediaTools, type MediaTools } from "../media/ffmpeg";
import { analysisResultCopy } from "../analyses/result-copy";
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

export type EngineActivity = <T>(operation: () => Promise<T>) => Promise<T>;

export interface JobRunnerOptions {
  database: AppDatabase;
  engine: MusicEngine;
  analysisEngine?: AudioAnalysisEngine;
  notifier: EventNotifier;
  paths: ManagedPaths;
  media?: MediaTools;
  pollIntervalMs?: number;
  idleIntervalMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
  completionHandler?: GenerationCompletionHandler;
  logger?: DiagnosticLogger;
  engineDiagnostics?: () => unknown;
  ensureEngineReady?: () => Promise<EngineHealth>;
  engineActivity?: EngineActivity;
}

export class JobRunner {
  private readonly jobs: JobRepository;
  private readonly analyses: AnalysisRepository;
  private readonly references: ReferenceRepository;
  private readonly engine: MusicEngine;
  private readonly analysisEngine: AudioAnalysisEngine;
  private readonly notifier: EventNotifier;
  private readonly paths: ManagedPaths;
  private readonly media: MediaTools;
  private readonly pollIntervalMs: number;
  private readonly idleIntervalMs: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly now: () => number;
  private readonly completionHandler: GenerationCompletionHandler;
  private readonly logger: DiagnosticLogger;
  private readonly engineDiagnostics: (() => unknown) | undefined;
  private readonly ensureEngineReady: (() => Promise<EngineHealth>) | undefined;
  private readonly engineActivity: EngineActivity | undefined;
  private running = false;
  private stopping = false;
  private loop: Promise<void> | undefined;
  private wake: (() => void) | undefined;
  private wakePending = false;
  private unsubscribe: (() => void) | undefined;

  constructor(options: JobRunnerOptions) {
    this.jobs = new JobRepository(options.database);
    this.analyses = new AnalysisRepository(options.database);
    this.references = new ReferenceRepository(options.database);
    this.engine = options.engine;
    this.analysisEngine = options.analysisEngine ?? options.engine;
    this.notifier = options.notifier;
    this.paths = options.paths;
    this.media = options.media ?? createMediaTools();
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.idleIntervalMs = options.idleIntervalMs ?? 5_000;
    this.sleep = options.sleep ?? ((milliseconds) => Bun.sleep(milliseconds));
    this.now = options.now ?? Date.now;
    this.logger = options.logger ?? noopDiagnosticLogger;
    this.engineDiagnostics = options.engineDiagnostics;
    this.ensureEngineReady = options.ensureEngineReady;
    this.engineActivity = options.engineActivity;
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
    const generationQueuedAt = this.jobs.oldestQueuedCreatedAt();
    const analysisQueuedAt = this.analyses.oldestQueuedCreatedAt();
    if (generationQueuedAt === undefined && analysisQueuedAt === undefined) {
      return false;
    }
    const claimAnalysis =
      analysisQueuedAt !== undefined &&
      (generationQueuedAt === undefined || analysisQueuedAt < generationQueuedAt);
    const run = () =>
      this.runQueued(generationQueuedAt, analysisQueuedAt, claimAnalysis);
    if (claimAnalysis) return run();
    return this.engineActivity ? this.engineActivity(run) : run();
  }

  private async runQueued(
    generationQueuedAt: number | undefined,
    analysisQueuedAt: number | undefined,
    claimAnalysis: boolean,
  ): Promise<boolean> {
    const health = claimAnalysis
      ? ({ status: "ready" as const, modelId: "semantic-analysis" })
      : await this.engine
          .health(AbortSignal.timeout(5_000))
          .catch(() => ({ status: "unavailable" as const }));
    if (
      !claimAnalysis &&
      health.status !== "ready" &&
      !this.ensureEngineReady
    ) {
      await this.logger
        .write({
          level: "warn",
          event: "generation.queue.blocked",
          context: {
            reason: "engine_not_ready",
            engineStatus: health.status,
            queuedJobs:
              this.jobs.countByStatus("queued") +
              this.analyses.countByStatus("queued"),
          },
        })
        .catch(() => undefined);
      return false;
    }

    const claimed = claimAnalysis
      ? this.analyses.claimOldestQueued()
      : this.jobs.claimOldestQueued()?.job;
    if (!claimed) return false;
    this.notifier.notify(claimed.conversationId);
    await this.logger
      .write({
        level: "info",
        event: `${claimed.kind}.job.claimed`,
        jobId: claimed.id,
        context: {
          ...(claimed.kind === "generation"
            ? { durationSeconds: claimed.request.durationSeconds }
            : {
                referenceId: claimed.request.referenceId,
                sourceDurationSeconds: claimed.reference.durationSeconds,
              }),
          attemptOfJobId: claimed.attemptOfJobId,
          engineStatus: health.status,
        },
      })
      .catch(() => undefined);

    if (claimed.kind === "generation" && isUnsafeAutomaticRetry(claimed)) {
      await this.fail(
        claimed.id,
        unsafeRetryError(claimed.request.durationSeconds),
      );
      return true;
    }

    if (!claimAnalysis && health.status !== "ready") {
      await this.logger
        .write({
          level: "info",
          event: `${claimed.kind}.engine.auto_starting`,
          jobId: claimed.id,
          context: { previousStatus: health.status },
        })
        .catch(() => undefined);
      try {
        const started = await this.ensureEngineReady!();
        if (started.status !== "ready") {
          throw new DomainError(
            "ENGINE_UNAVAILABLE",
            "The local engine did not become ready for the queued task.",
          );
        }
        await this.logger
          .write({
            level: "info",
            event: `${claimed.kind}.engine.ready`,
            jobId: claimed.id,
            context: {
              modelId: started.modelId,
              device: started.device,
            },
          })
          .catch(() => undefined);
      } catch (error) {
        await this.fail(claimed.id, error);
        return true;
      }
    }

    if (claimed.kind === "analysis") {
      await this.processAnalysis(claimed);
    } else {
      await this.process(claimed);
    }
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

  private async processAnalysis(claimed: AnalysisJob): Promise<void> {
    let temporarySource: string | undefined;
    let engineJobId: string | undefined;
    try {
      if (this.stopping) return;
      let job = this.transitionAnalysis(claimed.id, "planning");
      if (this.isAnalysisTerminal(job.id)) return;

      const reference = this.references.get(job.request.referenceId);
      if (!reference) {
        throw new DomainError("REFERENCE_NOT_FOUND", "Reference not found.");
      }
      let sourcePath = this.paths.assertManaged(reference.normalisedPath);
      if (reference.durationSeconds > 60) {
        temporarySource = this.paths.stagingJobFile(
          job.id,
          "analysis-excerpt.wav",
        );
        await mkdir(dirname(temporarySource), { recursive: true });
        const startSeconds = Math.max((reference.durationSeconds - 60) / 2, 0);
        await this.media.createAnalysisExcerpt(
          sourcePath,
          temporarySource,
          startSeconds,
          60,
        );
        sourcePath = temporarySource;
        await this.logger
          .write({
            level: "info",
            event: "analysis.audio.excerpt_created",
            jobId: job.id,
            context: {
              sourceDurationSeconds: reference.durationSeconds,
              excerptStartSeconds: startSeconds,
              excerptDurationSeconds: 60,
            },
          })
          .catch(() => undefined);
      }
      if (this.stopping || this.cancelAnalysisIfRequested(job.id)) return;

      job = this.transitionAnalysis(job.id, "generating");
      const submitted = await this.analysisEngine.analyse(
        {
          sourcePath,
          ...(job.request.modelId ? { modelId: job.request.modelId } : {}),
        },
        AbortSignal.timeout(60_000),
      );
      engineJobId = submitted.engineJobId;
      this.analyses.setEngineJobId(job.id, submitted.engineJobId);
      if (this.stopping || this.isAnalysisTerminal(job.id)) return;

      const startedAt = this.now();
      let previousProgress: number | undefined;
      while (true) {
        if (this.stopping) return;
        const current = this.analyses.get(job.id);
        if (
          !current ||
          ["failed", "cancelled", "completed"].includes(current.status)
        ) {
          return;
        }
        const status = await this.analysisEngine.analysisStatus(
          submitted.engineJobId,
          AbortSignal.timeout(15_000),
        );
        if (this.stopping) return;
        if (status.state === "completed") {
          await this.completeAnalysis(job.id, status);
          return;
        }
        if (status.state === "failed") {
          const fresh = this.analyses.get(job.id);
          if (
            !fresh ||
            ["failed", "cancelled", "completed"].includes(fresh.status)
          ) {
            return;
          }
          if (fresh.cancelRequestedAt) {
            this.transitionAnalysis(job.id, "cancelled");
          } else {
            await this.fail(
              job.id,
              new DomainError(
                status.code,
                "The local model could not describe this audio.",
                { workerCode: status.code },
              ),
            );
          }
          return;
        }
        if (status.progress !== previousProgress) {
          previousProgress = status.progress;
          this.analyses.recordProgress(
            job.id,
            status.progress,
            Math.max((this.now() - startedAt) / 1_000, 0),
          );
          this.notifier.notify(job.conversationId);
        }
        await this.sleep(this.pollIntervalMs);
      }
    } catch (error) {
      const current = this.analyses.get(claimed.id);
      if (
        current &&
        !["completed", "failed", "cancelled"].includes(current.status)
      ) {
        await this.fail(current.id, error);
      }
    } finally {
      if (this.stopping && engineJobId) {
        await this.analysisEngine.cancel(engineJobId).catch(() => undefined);
      }
      if (temporarySource) await unlink(temporarySource).catch(() => undefined);
    }
  }

  private async completeAnalysis(
    id: string,
    status: Extract<EngineAudioAnalysisStatus, { state: "completed" }>,
  ): Promise<void> {
    const current = this.analyses.get(id);
    if (!current) return;
    if (current.cancelRequestedAt) {
      this.transitionAnalysis(id, "cancelled");
      return;
    }
    this.transitionAnalysis(id, "encoding");
    const result = {
      ...status.result,
      durationSeconds: current.reference.durationSeconds,
    };
    this.analyses.recordResult(id, result, analysisResultCopy(result));
    this.transitionAnalysis(id, "cataloguing");
    this.transitionAnalysis(id, "completed");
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

  private transitionAnalysis(
    id: string,
    status: Parameters<AnalysisRepository["transition"]>[1],
  ) {
    const job = this.analyses.transition(id, status);
    this.notifier.notify(job.conversationId);
    void this.logger
      .write({
        level: "info",
        event: "analysis.job.stage_changed",
        jobId: id,
        context: { stage: status },
      })
      .catch(() => undefined);
    return job;
  }

  private async fail(id: string, error: unknown): Promise<void> {
    const { status: _status, ...publicError } = toPublicGenerationError(error);
    const current = this.jobs.get(id) ?? this.analyses.get(id);
    await this.logger
      .write({
        level: "error",
        diagnosticId: publicError.diagnosticId,
        code: publicError.code,
        jobId: id,
        context: {
          stage: current?.stage,
          kind: current?.kind,
          ...(current?.kind === "generation"
            ? {
                durationSeconds: current.request.durationSeconds,
                mode: current.request.mode,
                composition: current.request.composition,
                quality: current.request.quality,
                modelId: current.request.modelId,
              }
            : current?.kind === "analysis"
              ? {
                  referenceId: current.request.referenceId,
                  sourceDurationSeconds: current.reference.durationSeconds,
                  modelId: current.request.modelId,
                }
              : {}),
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
    if (current?.kind === "analysis") {
      const job = this.analyses.transition(id, "failed", { error: publicError });
      this.notifier.notify(job.conversationId);
    } else {
      const result = this.jobs.transition(id, "failed", { error: publicError });
      this.notifier.notify(result.job.conversationId);
    }
  }

  private isTerminal(id: string): boolean {
    const job = this.jobs.get(id);
    return !job || ["completed", "failed", "cancelled"].includes(job.status);
  }

  private isAnalysisTerminal(id: string): boolean {
    const job = this.analyses.get(id);
    return !job || ["completed", "failed", "cancelled"].includes(job.status);
  }

  private cancelAnalysisIfRequested(id: string): boolean {
    const job = this.analyses.get(id);
    if (!job || ["completed", "failed", "cancelled"].includes(job.status)) {
      return true;
    }
    if (!job.cancelRequestedAt) return false;
    this.transitionAnalysis(id, "cancelled");
    return true;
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
