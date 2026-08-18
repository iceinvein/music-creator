import {
  ConversationRepository,
  JobRepository,
  ReferenceRepository,
  type AppDatabase,
  type EnqueuedGeneration,
  type GenerationJob,
} from "@music-creator/database";
import { DomainError, type GenerationRequest } from "@music-creator/domain";
import type { MusicEngine } from "../../engine/music-engine";
import type { EventNotifier } from "../../runtime/event-notifier";
import { isUnsafeRetryDuration, unsafeRetryError } from "./safety";

export interface GenerationServiceOptions {
  database: AppDatabase;
  engine: MusicEngine;
  notifier: EventNotifier;
}

export class GenerationService {
  private readonly conversations: ConversationRepository;
  private readonly references: ReferenceRepository;
  private readonly jobs: JobRepository;
  private readonly engine: MusicEngine;
  private readonly notifier: EventNotifier;

  constructor(options: GenerationServiceOptions) {
    this.conversations = new ConversationRepository(options.database);
    this.references = new ReferenceRepository(options.database);
    this.jobs = new JobRepository(options.database);
    this.engine = options.engine;
    this.notifier = options.notifier;
  }

  enqueue(request: GenerationRequest): EnqueuedGeneration {
    if (!this.conversations.get(request.conversationId)) {
      throw new DomainError(
        "CONVERSATION_NOT_FOUND",
        "Conversation not found.",
      );
    }
    if (request.referenceId && !this.references.get(request.referenceId)) {
      throw new DomainError("REFERENCE_NOT_FOUND", "Reference not found.");
    }

    const created = this.jobs.enqueue(request);
    this.notifier.notify(request.conversationId);
    return created;
  }

  get(id: string): GenerationJob {
    const job = this.jobs.get(id);
    if (!job) {
      throw new DomainError("GENERATION_NOT_FOUND", "Generation not found.");
    }
    return job;
  }

  async cancel(id: string): Promise<GenerationJob> {
    const current = this.get(id);
    if (current.status === "encoding" || current.status === "cataloguing") {
      throw new DomainError(
        "JOB_NOT_CANCELLABLE",
        "This generation is already being added to the catalogue.",
      );
    }

    const requested = this.jobs.requestCancellation(id);
    if (requested.event) {
      this.notifier.notify(requested.job.conversationId);
      return requested.job;
    }

    if (!requested.job.engineJobId) {
      const cancelled = this.jobs.transition(id, "cancelled").job;
      this.notifier.notify(cancelled.conversationId);
      return cancelled;
    }

    const result = await this.engine.cancel(requested.job.engineJobId);
    if (result === "cancelled") {
      const fresh = this.get(id);
      if (!["completed", "failed", "cancelled"].includes(fresh.status)) {
        const cancelled = this.jobs.transition(id, "cancelled").job;
        this.notifier.notify(cancelled.conversationId);
        return cancelled;
      }
      return fresh;
    }
    return this.get(id);
  }

  retry(id: string): EnqueuedGeneration {
    const original = this.get(id);
    if (original.status !== "failed" && original.status !== "cancelled") {
      throw new DomainError(
        "JOB_NOT_RETRYABLE",
        "Only failed or cancelled generations can be retried.",
      );
    }
    if (isUnsafeRetryDuration(original.request.durationSeconds)) {
      throw unsafeRetryError(original.request.durationSeconds);
    }
    const created = this.jobs.enqueue(original.request, {
      attemptOfJobId: original.id,
      includeUserMessage: false,
    });
    this.notifier.notify(original.conversationId);
    return created;
  }
}
