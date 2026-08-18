import type {
  AudioAnalysisRequest,
  AudioAnalysisResult,
  GenerationEvent,
  JobStatus,
  JobSummary,
  Message,
  PublicError,
  Reference,
} from "@music-creator/domain";
import { DomainError, transitionJob } from "@music-creator/domain";
import { and, asc, eq, inArray, max } from "drizzle-orm";
import type { AppDatabase } from "../client";
import {
  conversations,
  generationEvents,
  generationJobs,
  messages,
} from "../schema";
import { ReferenceRepository } from "./references";

const interruptedStatuses: JobStatus[] = [
  "loading_model",
  "planning",
  "generating",
  "encoding",
  "cataloguing",
];

type StoredGenerationEvent = Exclude<GenerationEvent, { type: "heartbeat" }>;

export interface AnalysisJob extends JobSummary {
  kind: "analysis";
  userMessageId: string;
  reference: Reference;
  request: AudioAnalysisRequest;
  engineId?: string;
  engineJobId?: string;
  startedAt?: number;
  finishedAt?: number;
  cancelRequestedAt?: number;
}

export interface EnqueuedAnalysis {
  job: AnalysisJob;
  userMessage?: Message;
  assistantMessage: Message;
  events: StoredGenerationEvent[];
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

function toPublicJob(job: AnalysisJob): JobSummary {
  return {
    id: job.id,
    kind: "analysis",
    conversationId: job.conversationId,
    assistantMessageId: job.assistantMessageId,
    userMessageId: job.userMessageId,
    reference: job.reference,
    ...(job.attemptOfJobId ? { attemptOfJobId: job.attemptOfJobId } : {}),
    status: job.status,
    stage: job.stage,
    ...(job.progress === undefined ? {} : { progress: job.progress }),
    ...(job.error ? { error: job.error } : {}),
    ...(job.analysis ? { analysis: job.analysis } : {}),
    createdAt: job.createdAt,
  };
}

export class AnalysisRepository {
  private readonly references: ReferenceRepository;

  constructor(private readonly database: AppDatabase) {
    this.references = new ReferenceRepository(database);
  }

  enqueue(
    request: AudioAnalysisRequest,
    options: {
      attemptOfJobId?: string;
      includeUserMessage?: boolean;
      userMessageId?: string;
    } = {},
  ): EnqueuedAnalysis {
    const reference = this.references.getPublic(request.referenceId);
    if (!reference) {
      throw new DomainError("REFERENCE_NOT_FOUND", "Reference not found.");
    }

    return this.database.transaction((transaction) => {
      const now = Date.now();
      const userMessage: Message | undefined =
        options.includeUserMessage === false
          ? undefined
          : {
              id: Bun.randomUUIDv7(),
              conversationId: request.conversationId,
              role: "user",
              content: request.question?.trim() || "Describe this track",
              status: "complete",
              createdAt: now,
              updatedAt: now,
            };
      const userMessageId = userMessage?.id ?? options.userMessageId;
      if (!userMessageId) {
        throw new DomainError(
          "ANALYSIS_MESSAGE_REQUIRED",
          "Audio analysis must be linked to a user message.",
        );
      }
      const assistantMessage: Message = {
        id: Bun.randomUUIDv7(),
        conversationId: request.conversationId,
        role: "assistant",
        content: "",
        status: "streaming",
        createdAt: now,
        updatedAt: now,
      };
      const job: AnalysisJob = {
        id: Bun.randomUUIDv7(),
        kind: "analysis",
        conversationId: request.conversationId,
        assistantMessageId: assistantMessage.id,
        userMessageId,
        reference,
        ...(options.attemptOfJobId
          ? { attemptOfJobId: options.attemptOfJobId }
          : {}),
        status: "queued",
        stage: "queued",
        request,
        ...(request.engineId ? { engineId: request.engineId } : {}),
        createdAt: now,
      };

      transaction
        .insert(messages)
        .values(userMessage ? [userMessage, assistantMessage] : [assistantMessage])
        .run();
      transaction
        .insert(generationJobs)
        .values({
          id: job.id,
          kind: "analysis",
          conversationId: job.conversationId,
          assistantMessageId: job.assistantMessageId,
          userMessageId,
          attemptOfJobId: job.attemptOfJobId,
          status: job.status,
          stage: job.stage,
          mode: "create",
          requestJson: JSON.stringify(request),
          engineId: request.engineId,
          createdAt: now,
        })
        .run();

      const firstSequence = this.nextSequence(transaction, request.conversationId);
      const createdEvent: StoredGenerationEvent = {
        id: Bun.randomUUIDv7(),
        conversationId: request.conversationId,
        jobId: job.id,
        sequence: firstSequence,
        type: "message.created",
        payload: { message: assistantMessage },
        createdAt: now,
      };
      const queuedEvent: StoredGenerationEvent = {
        id: Bun.randomUUIDv7(),
        conversationId: request.conversationId,
        jobId: job.id,
        sequence: firstSequence + 1,
        type: "job.queued",
        payload: { job: toPublicJob(job) },
        createdAt: now,
      };
      this.insertEvents(transaction, [createdEvent, queuedEvent]);
      transaction
        .update(conversations)
        .set({ updatedAt: now })
        .where(eq(conversations.id, request.conversationId))
        .run();
      return {
        job,
        ...(userMessage ? { userMessage } : {}),
        assistantMessage,
        events: [createdEvent, queuedEvent],
      };
    });
  }

  get(id: string): AnalysisJob | undefined {
    const row = this.database
      .select()
      .from(generationJobs)
      .where(
        and(eq(generationJobs.id, id), eq(generationJobs.kind, "analysis")),
      )
      .get();
    if (!row || !row.userMessageId) return undefined;
    const request = parseJson<AudioAnalysisRequest>(row.requestJson);
    const reference = this.references.getPublic(request.referenceId);
    if (!reference) return undefined;
    const progress = row.progressJson
      ? parseJson<{ progress?: number }>(row.progressJson).progress
      : undefined;
    const error =
      row.errorCode && row.errorMessage
        ? {
            code: row.errorCode,
            message: row.errorMessage,
            ...(row.errorAction ? { action: row.errorAction } : {}),
            ...(row.errorDiagnosticId
              ? { diagnosticId: row.errorDiagnosticId }
              : {}),
          }
        : undefined;
    const analysis = row.resultJson
      ? parseJson<AudioAnalysisResult>(row.resultJson)
      : undefined;
    return {
      id: row.id,
      kind: "analysis",
      conversationId: row.conversationId,
      assistantMessageId: row.assistantMessageId,
      userMessageId: row.userMessageId,
      reference,
      ...(row.attemptOfJobId ? { attemptOfJobId: row.attemptOfJobId } : {}),
      status: row.status,
      stage: row.stage,
      ...(progress === undefined ? {} : { progress }),
      ...(error ? { error } : {}),
      ...(analysis ? { analysis } : {}),
      request,
      ...(row.engineId ? { engineId: row.engineId } : {}),
      ...(row.engineJobId ? { engineJobId: row.engineJobId } : {}),
      createdAt: row.createdAt,
      ...(row.startedAt === null ? {} : { startedAt: row.startedAt }),
      ...(row.finishedAt === null ? {} : { finishedAt: row.finishedAt }),
      ...(row.cancelRequestedAt === null
        ? {}
        : { cancelRequestedAt: row.cancelRequestedAt }),
    };
  }

  countByStatus(status: JobStatus): number {
    return this.database
      .select({ id: generationJobs.id })
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.status, status),
          eq(generationJobs.kind, "analysis"),
        ),
      )
      .all().length;
  }

  oldestQueuedCreatedAt(): number | undefined {
    return this.database
      .select({ createdAt: generationJobs.createdAt })
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.status, "queued"),
          eq(generationJobs.kind, "analysis"),
        ),
      )
      .orderBy(asc(generationJobs.createdAt), asc(generationJobs.id))
      .get()?.createdAt;
  }

  claimOldestQueued(): AnalysisJob | undefined {
    return this.database.transaction((transaction) => {
      const candidate = transaction
        .select()
        .from(generationJobs)
        .where(
          and(
            eq(generationJobs.status, "queued"),
            eq(generationJobs.kind, "analysis"),
          ),
        )
        .orderBy(asc(generationJobs.createdAt), asc(generationJobs.id))
        .get();
      if (!candidate) return undefined;
      const now = Date.now();
      const updated = transaction
        .update(generationJobs)
        .set({ status: "loading_model", stage: "loading_model", startedAt: now })
        .where(
          and(
            eq(generationJobs.id, candidate.id),
            eq(generationJobs.status, "queued"),
            eq(generationJobs.kind, "analysis"),
          ),
        )
        .returning()
        .get();
      if (!updated) return undefined;
      this.appendEvent(transaction, updated.conversationId, updated.id, {
        type: "job.stage_changed",
        payload: { jobId: updated.id, stage: "loading_model" },
        createdAt: now,
      });
      return this.get(updated.id);
    });
  }

  transition(
    id: string,
    next: JobStatus,
    options: { error?: PublicError } = {},
  ): AnalysisJob {
    return this.database.transaction((transaction) => {
      const current = transaction
        .select()
        .from(generationJobs)
        .where(
          and(eq(generationJobs.id, id), eq(generationJobs.kind, "analysis")),
        )
        .get();
      if (!current) throw this.notFound();
      transitionJob(current.status, next);
      const now = Date.now();
      const terminal = ["completed", "failed", "cancelled"].includes(next);
      const updated = transaction
        .update(generationJobs)
        .set({
          status: next,
          stage: next,
          ...(terminal ? { finishedAt: now } : {}),
          ...(options.error
            ? {
                errorCode: options.error.code,
                errorMessage: options.error.message,
                errorAction: options.error.action,
                errorDiagnosticId: options.error.diagnosticId,
              }
            : {}),
        })
        .where(
          and(
            eq(generationJobs.id, id),
            eq(generationJobs.status, current.status),
            eq(generationJobs.kind, "analysis"),
          ),
        )
        .returning()
        .get();
      if (!updated) {
        throw new DomainError(
          "JOB_STATE_CONFLICT",
          "The audio analysis changed state before this operation completed.",
        );
      }
      if (terminal) {
        transaction
          .update(messages)
          .set({
            status: next === "completed" ? "complete" : "failed",
            ...(next === "cancelled"
              ? { content: "Audio analysis cancelled." }
              : {}),
            ...(options.error ? { content: options.error.message } : {}),
            updatedAt: now,
          })
          .where(eq(messages.id, updated.assistantMessageId))
          .run();
      }
      const type =
        next === "completed"
          ? "job.completed"
          : next === "failed"
            ? "job.failed"
            : next === "cancelled"
              ? "job.cancelled"
              : "job.stage_changed";
      const result = updated.resultJson
        ? parseJson<AudioAnalysisResult>(updated.resultJson)
        : undefined;
      this.appendEvent(transaction, updated.conversationId, updated.id, {
        type,
        payload:
          type === "job.stage_changed"
            ? { jobId: id, stage: next }
            : {
                jobId: id,
                ...(options.error ? { error: options.error } : {}),
                ...(type === "job.completed" && result
                  ? { analysis: result }
                  : {}),
              },
        createdAt: now,
      } as Omit<StoredGenerationEvent, "id" | "conversationId" | "jobId" | "sequence">);
      return this.get(id)!;
    });
  }

  setEngineJobId(id: string, engineJobId: string): AnalysisJob {
    const row = this.database
      .update(generationJobs)
      .set({ engineJobId })
      .where(
        and(eq(generationJobs.id, id), eq(generationJobs.kind, "analysis")),
      )
      .returning({ id: generationJobs.id })
      .get();
    if (!row) throw this.notFound();
    return this.get(id)!;
  }

  recordProgress(id: string, progress: number | undefined, elapsedSeconds: number) {
    this.database
      .update(generationJobs)
      .set({ progressJson: JSON.stringify({ progress, elapsedSeconds }) })
      .where(
        and(eq(generationJobs.id, id), eq(generationJobs.kind, "analysis")),
      )
      .run();
    const job = this.getRequired(id);
    return this.database.transaction((transaction) =>
      this.appendEvent(transaction, job.conversationId, id, {
        type: "job.progress",
        payload: {
          jobId: id,
          ...(progress === undefined ? {} : { progress }),
          elapsedSeconds,
        },
        createdAt: Date.now(),
      }),
    );
  }

  recordResult(id: string, result: AudioAnalysisResult, content: string): AnalysisJob {
    const job = this.getRequired(id);
    const now = Date.now();
    this.database.transaction((transaction) => {
      transaction
        .update(generationJobs)
        .set({ resultJson: JSON.stringify(result) })
        .where(
          and(eq(generationJobs.id, id), eq(generationJobs.kind, "analysis")),
        )
        .run();
      transaction
        .update(messages)
        .set({ content, updatedAt: now })
        .where(eq(messages.id, job.assistantMessageId))
        .run();
    });
    return this.getRequired(id);
  }

  requestCancellation(id: string): AnalysisJob {
    const job = this.getRequired(id);
    if (job.status === "queued") return this.transition(id, "cancelled");
    if (["completed", "failed", "cancelled"].includes(job.status)) {
      throw new DomainError(
        "JOB_NOT_CANCELLABLE",
        "This audio analysis has already finished.",
      );
    }
    this.database
      .update(generationJobs)
      .set({ cancelRequestedAt: Date.now() })
      .where(
        and(eq(generationJobs.id, id), eq(generationJobs.kind, "analysis")),
      )
      .run();
    return this.getRequired(id);
  }

  interrupted(): AnalysisJob[] {
    return this.database
      .select({ id: generationJobs.id })
      .from(generationJobs)
      .where(
        and(
          inArray(generationJobs.status, interruptedStatuses),
          eq(generationJobs.kind, "analysis"),
        ),
      )
      .orderBy(asc(generationJobs.createdAt))
      .all()
      .map(({ id }) => this.get(id))
      .filter((job): job is AnalysisJob => job !== undefined);
  }

  private nextSequence(transaction: AppDatabase, conversationId: string): number {
    const previous = transaction
      .select({ sequence: max(generationEvents.sequence) })
      .from(generationEvents)
      .where(eq(generationEvents.conversationId, conversationId))
      .get();
    return (previous?.sequence ?? 0) + 1;
  }

  private insertEvents(transaction: AppDatabase, events: StoredGenerationEvent[]) {
    transaction
      .insert(generationEvents)
      .values(
        events.map((event) => ({
          id: event.id,
          conversationId: event.conversationId,
          jobId: event.jobId,
          sequence: event.sequence,
          type: event.type,
          payloadJson: JSON.stringify(event.payload),
          createdAt: event.createdAt,
        })),
      )
      .run();
  }

  private appendEvent(
    transaction: AppDatabase,
    conversationId: string,
    jobId: string,
    event: Omit<StoredGenerationEvent, "id" | "conversationId" | "jobId" | "sequence">,
  ): StoredGenerationEvent {
    const stored = {
      id: Bun.randomUUIDv7(),
      conversationId,
      jobId,
      sequence: this.nextSequence(transaction, conversationId),
      ...event,
    } as StoredGenerationEvent;
    this.insertEvents(transaction, [stored]);
    return stored;
  }

  private getRequired(id: string): AnalysisJob {
    const job = this.get(id);
    if (!job) throw this.notFound();
    return job;
  }

  private notFound(): DomainError {
    return new DomainError("ANALYSIS_NOT_FOUND", "Audio analysis not found.");
  }
}
