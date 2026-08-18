import {
  AnalysisRepository,
  ConversationRepository,
  type AnalysisJob,
  type AppDatabase,
  type EnqueuedAnalysis,
} from "@music-creator/database";
import { DomainError, type AudioAnalysisRequest } from "@music-creator/domain";
import type { AudioAnalysisEngine } from "../../engine/music-engine";
import type { EventNotifier } from "../../runtime/event-notifier";

export interface AnalysisServiceOptions {
  database: AppDatabase;
  engine: AudioAnalysisEngine;
  notifier: EventNotifier;
}

export class AnalysisService {
  private readonly conversations: ConversationRepository;
  private readonly analyses: AnalysisRepository;
  private readonly engine: AudioAnalysisEngine;
  private readonly notifier: EventNotifier;

  constructor(options: AnalysisServiceOptions) {
    this.conversations = new ConversationRepository(options.database);
    this.analyses = new AnalysisRepository(options.database);
    this.engine = options.engine;
    this.notifier = options.notifier;
  }

  enqueue(request: AudioAnalysisRequest): EnqueuedAnalysis {
    if (!this.conversations.get(request.conversationId)) {
      throw new DomainError(
        "CONVERSATION_NOT_FOUND",
        "Conversation not found.",
      );
    }
    const created = this.analyses.enqueue(request);
    this.notifier.notify(request.conversationId);
    return created;
  }

  get(id: string): AnalysisJob {
    const job = this.analyses.get(id);
    if (!job) {
      throw new DomainError("ANALYSIS_NOT_FOUND", "Audio analysis not found.");
    }
    return job;
  }

  async cancel(id: string): Promise<AnalysisJob> {
    const requested = this.analyses.requestCancellation(id);
    this.notifier.notify(requested.conversationId);
    if (["completed", "failed", "cancelled"].includes(requested.status)) {
      return requested;
    }
    if (!requested.engineJobId) return requested;
    const result = await this.engine.cancel(requested.engineJobId);
    if (result === "cancelled") {
      const fresh = this.get(id);
      if (!["completed", "failed", "cancelled"].includes(fresh.status)) {
        const cancelled = this.analyses.transition(id, "cancelled");
        this.notifier.notify(cancelled.conversationId);
        return cancelled;
      }
      return fresh;
    }
    return this.get(id);
  }

  retry(id: string): EnqueuedAnalysis {
    const original = this.get(id);
    if (original.status !== "failed" && original.status !== "cancelled") {
      throw new DomainError(
        "JOB_NOT_RETRYABLE",
        "Only failed or cancelled audio analyses can be retried.",
      );
    }
    const created = this.analyses.enqueue(original.request, {
      attemptOfJobId: original.id,
      includeUserMessage: false,
      userMessageId: original.userMessageId,
    });
    this.notifier.notify(original.conversationId);
    return created;
  }
}
