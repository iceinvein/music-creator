import type {
  GenerationEvent,
  GenerationRequest,
  JobStatus,
  JobSummary,
  Message,
  PublicError,
} from "@music-creator/domain";
import { DomainError, transitionJob } from "@music-creator/domain";
import { and, asc, eq, gt, inArray, max } from "drizzle-orm";
import type { AppDatabase } from "../client";
import {
  conversations,
  generationEvents,
  generationJobs,
  messages,
} from "../schema";

const interruptedStatuses: JobStatus[] = [
  "loading_model",
  "planning",
  "generating",
  "encoding",
  "cataloguing",
];

export interface GenerationJob extends JobSummary {
  kind: "generation";
  request: GenerationRequest;
  engineId?: string;
  engineJobId?: string;
  startedAt?: number;
  finishedAt?: number;
  cancelRequestedAt?: number;
}

type StoredGenerationEvent = Exclude<GenerationEvent, { type: "heartbeat" }>;

export interface EnqueuedGeneration {
  job: GenerationJob;
  userMessage?: Message;
  assistantMessage: Message;
  events: StoredGenerationEvent[];
}

export interface TransitionOptions {
  error?: PublicError;
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

function toJob(row: typeof generationJobs.$inferSelect): GenerationJob {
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

  return {
    id: row.id,
    kind: "generation",
    conversationId: row.conversationId,
    assistantMessageId: row.assistantMessageId,
    ...(row.attemptOfJobId ? { attemptOfJobId: row.attemptOfJobId } : {}),
    status: row.status,
    stage: row.stage,
    ...(progress === undefined ? {} : { progress }),
    ...(error ? { error } : {}),
    request: parseJson<GenerationRequest>(row.requestJson),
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

function toEvent(
  row: typeof generationEvents.$inferSelect,
): StoredGenerationEvent {
  return {
    id: row.id,
    conversationId: row.conversationId,
    jobId: row.jobId,
    sequence: row.sequence,
    type: row.type,
    payload: parseJson(row.payloadJson),
    createdAt: row.createdAt,
  } as StoredGenerationEvent;
}

function publicJob(job: GenerationJob): JobSummary {
  return {
    id: job.id,
    kind: "generation",
    conversationId: job.conversationId,
    assistantMessageId: job.assistantMessageId,
    ...(job.attemptOfJobId ? { attemptOfJobId: job.attemptOfJobId } : {}),
    status: job.status,
    stage: job.stage,
    ...(job.progress === undefined ? {} : { progress: job.progress }),
    ...(job.error ? { error: job.error } : {}),
    createdAt: job.createdAt,
  };
}

export class JobRepository {
  constructor(private readonly database: AppDatabase) {}

  enqueue(
    request: GenerationRequest,
    options: { attemptOfJobId?: string; includeUserMessage?: boolean } = {},
  ): EnqueuedGeneration {
    return this.database.transaction((transaction) => {
      const now = Date.now();
      const userMessage: Message | undefined =
        options.includeUserMessage === false
          ? undefined
          : {
              id: Bun.randomUUIDv7(),
              conversationId: request.conversationId,
              role: "user",
              content: request.prompt,
              status: "complete",
              createdAt: now,
              updatedAt: now,
            };
      const assistantMessage: Message = {
        id: Bun.randomUUIDv7(),
        conversationId: request.conversationId,
        role: "assistant",
        content: "",
        status: "streaming",
        createdAt: now,
        updatedAt: now,
      };
      const job: GenerationJob = {
        id: Bun.randomUUIDv7(),
        kind: "generation",
        conversationId: request.conversationId,
        assistantMessageId: assistantMessage.id,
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
          conversationId: job.conversationId,
          assistantMessageId: job.assistantMessageId,
          userMessageId: userMessage?.id,
          attemptOfJobId: job.attemptOfJobId,
          status: job.status,
          stage: job.stage,
          kind: "generation",
          mode: request.mode,
          requestJson: JSON.stringify(request),
          engineId: request.engineId,
          createdAt: now,
        })
        .run();

      const previous = transaction
        .select({ sequence: max(generationEvents.sequence) })
        .from(generationEvents)
        .where(eq(generationEvents.conversationId, request.conversationId))
        .get();
      const firstSequence = (previous?.sequence ?? 0) + 1;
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
        payload: { job: publicJob(job) },
        createdAt: now,
      };
      transaction
        .insert(generationEvents)
        .values(
          [createdEvent, queuedEvent].map((event) => ({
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

  get(id: string): GenerationJob | undefined {
    const row = this.database
      .select()
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.id, id),
          eq(generationJobs.kind, "generation"),
        ),
      )
      .get();
    return row ? toJob(row) : undefined;
  }

  countByStatus(status: JobStatus): number {
    return this.database
      .select({ id: generationJobs.id })
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.status, status),
          eq(generationJobs.kind, "generation"),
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
          eq(generationJobs.kind, "generation"),
        ),
      )
      .orderBy(asc(generationJobs.createdAt), asc(generationJobs.id))
      .get()?.createdAt;
  }

  listEventsAfter(
    conversationId: string,
    sequence: number,
  ): StoredGenerationEvent[] {
    return this.database
      .select()
      .from(generationEvents)
      .where(
        and(
          eq(generationEvents.conversationId, conversationId),
          gt(generationEvents.sequence, sequence),
        ),
      )
      .orderBy(asc(generationEvents.sequence))
      .all()
      .map(toEvent);
  }

  claimOldestQueued():
    | { job: GenerationJob; event: StoredGenerationEvent }
    | undefined {
    return this.database.transaction((transaction) => {
      const candidate = transaction
        .select()
        .from(generationJobs)
        .where(
          and(
            eq(generationJobs.status, "queued"),
            eq(generationJobs.kind, "generation"),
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
          ),
        )
        .returning()
        .get();
      if (!updated) return undefined;

      const previous = transaction
        .select({ sequence: max(generationEvents.sequence) })
        .from(generationEvents)
        .where(eq(generationEvents.conversationId, updated.conversationId))
        .get();
      const event: StoredGenerationEvent = {
        id: Bun.randomUUIDv7(),
        conversationId: updated.conversationId,
        jobId: updated.id,
        sequence: (previous?.sequence ?? 0) + 1,
        type: "job.stage_changed",
        payload: { jobId: updated.id, stage: "loading_model" },
        createdAt: now,
      };
      transaction
        .insert(generationEvents)
        .values({
          id: event.id,
          conversationId: event.conversationId,
          jobId: event.jobId,
          sequence: event.sequence,
          type: event.type,
          payloadJson: JSON.stringify(event.payload),
          createdAt: event.createdAt,
        })
        .run();
      return { job: toJob(updated), event };
    });
  }

  transition(
    id: string,
    next: JobStatus,
    options: TransitionOptions = {},
  ): { job: GenerationJob; event: StoredGenerationEvent } {
    return this.database.transaction((transaction) => {
      const current = transaction
        .select()
        .from(generationJobs)
        .where(eq(generationJobs.id, id))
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
          ),
        )
        .returning()
        .get();
      if (!updated) {
        throw new DomainError(
          "JOB_STATE_CONFLICT",
          "The generation changed state before this operation completed.",
        );
      }

      if (terminal) {
        transaction
          .update(messages)
          .set({
            status: next === "completed" ? "complete" : "failed",
            ...(next === "cancelled" ? { content: "Generation cancelled." } : {}),
            ...(options.error ? { content: options.error.message } : {}),
            updatedAt: now,
          })
          .where(eq(messages.id, updated.assistantMessageId))
          .run();
      }

      const previous = transaction
        .select({ sequence: max(generationEvents.sequence) })
        .from(generationEvents)
        .where(eq(generationEvents.conversationId, updated.conversationId))
        .get();
      const type =
        next === "completed"
          ? "job.completed"
          : next === "failed"
            ? "job.failed"
            : next === "cancelled"
              ? "job.cancelled"
              : "job.stage_changed";
      const payload =
        type === "job.stage_changed"
          ? { jobId: id, stage: next }
          : { jobId: id, ...(options.error ? { error: options.error } : {}) };
      const event = {
        id: Bun.randomUUIDv7(),
        conversationId: updated.conversationId,
        jobId: id,
        sequence: (previous?.sequence ?? 0) + 1,
        type,
        payload,
        createdAt: now,
      } as StoredGenerationEvent;
      transaction
        .insert(generationEvents)
        .values({
          id: event.id,
          conversationId: event.conversationId,
          jobId: event.jobId,
          sequence: event.sequence,
          type: event.type,
          payloadJson: JSON.stringify(event.payload),
          createdAt: event.createdAt,
        })
        .run();
      return { job: toJob(updated), event };
    });
  }

  recordPlan(
    id: string,
    summary: string,
  ): { job: GenerationJob; event: StoredGenerationEvent } {
    const job = this.getRequired(id);
    this.database
      .update(messages)
      .set({ content: summary, updatedAt: Date.now() })
      .where(eq(messages.id, job.assistantMessageId))
      .run();
    return this.appendUpdateEvent(id, "job.plan_ready", {
      jobId: id,
      summary,
    });
  }

  recordProgress(
    id: string,
    progress: number | undefined,
    elapsedSeconds: number,
  ): { job: GenerationJob; event: StoredGenerationEvent } {
    this.database
      .update(generationJobs)
      .set({ progressJson: JSON.stringify({ progress, elapsedSeconds }) })
      .where(eq(generationJobs.id, id))
      .run();
    return this.appendUpdateEvent(id, "job.progress", {
      jobId: id,
      ...(progress === undefined ? {} : { progress }),
      elapsedSeconds,
    });
  }

  setEngineJobId(id: string, engineJobId: string): GenerationJob {
    const row = this.database
      .update(generationJobs)
      .set({ engineJobId })
      .where(eq(generationJobs.id, id))
      .returning()
      .get();
    if (!row) throw this.notFound();
    return toJob(row);
  }

  requestCancellation(id: string): {
    job: GenerationJob;
    event?: StoredGenerationEvent;
  } {
    const job = this.getRequired(id);
    if (job.status === "queued") return this.transition(id, "cancelled");
    if (["completed", "failed", "cancelled"].includes(job.status)) {
      throw new DomainError(
        "JOB_NOT_CANCELLABLE",
        "This generation has already finished.",
      );
    }
    const row = this.database
      .update(generationJobs)
      .set({ cancelRequestedAt: Date.now() })
      .where(eq(generationJobs.id, id))
      .returning()
      .get();
    if (!row) throw this.notFound();
    return { job: toJob(row) };
  }

  interrupted(): GenerationJob[] {
    return this.database
      .select()
      .from(generationJobs)
      .where(
        and(
          inArray(generationJobs.status, interruptedStatuses),
          eq(generationJobs.kind, "generation"),
        ),
      )
      .orderBy(asc(generationJobs.createdAt))
      .all()
      .map(toJob);
  }

  private appendUpdateEvent(
    id: string,
    type: StoredGenerationEvent["type"],
    payload: StoredGenerationEvent["payload"],
  ): { job: GenerationJob; event: StoredGenerationEvent } {
    return this.database.transaction((transaction) => {
      const row = transaction
        .select()
        .from(generationJobs)
        .where(eq(generationJobs.id, id))
        .get();
      if (!row) throw this.notFound();
      const previous = transaction
        .select({ sequence: max(generationEvents.sequence) })
        .from(generationEvents)
        .where(eq(generationEvents.conversationId, row.conversationId))
        .get();
      const event = {
        id: Bun.randomUUIDv7(),
        conversationId: row.conversationId,
        jobId: id,
        sequence: (previous?.sequence ?? 0) + 1,
        type,
        payload,
        createdAt: Date.now(),
      } as StoredGenerationEvent;
      transaction
        .insert(generationEvents)
        .values({
          id: event.id,
          conversationId: event.conversationId,
          jobId: event.jobId,
          sequence: event.sequence,
          type: event.type,
          payloadJson: JSON.stringify(event.payload),
          createdAt: event.createdAt,
        })
        .run();
      return { job: toJob(row), event };
    });
  }

  private getRequired(id: string): GenerationJob {
    const job = this.get(id);
    if (!job) throw this.notFound();
    return job;
  }

  private notFound() {
    return new DomainError("GENERATION_NOT_FOUND", "Generation not found.");
  }
}
