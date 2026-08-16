import type {
  GenerationRequest,
  JobStatus,
  Message,
} from "@music-creator/domain";
import { eq, max } from "drizzle-orm";
import type { AppDatabase } from "../client";
import {
  conversations,
  generationEvents,
  generationJobs,
  messages,
} from "../schema";

export interface QueuedJob {
  id: string;
  conversationId: string;
  assistantMessageId: string;
  status: JobStatus;
  stage: JobStatus;
  request: GenerationRequest;
  createdAt: number;
}

export interface QueuedEvent {
  id: string;
  conversationId: string;
  jobId: string;
  sequence: number;
  type: "job.queued";
  createdAt: number;
}

export class JobRepository {
  constructor(private readonly database: AppDatabase) {}

  enqueue(input: GenerationRequest): {
    job: QueuedJob;
    userMessage: Message;
    assistantMessage: Message;
    event: QueuedEvent;
  } {
    const request = input;

    return this.database.transaction((transaction) => {
      const now = Date.now();
      const userMessage: Message = {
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
      const job: QueuedJob = {
        id: Bun.randomUUIDv7(),
        conversationId: request.conversationId,
        assistantMessageId: assistantMessage.id,
        status: "queued",
        stage: "queued",
        request,
        createdAt: now,
      };

      transaction.insert(messages).values([userMessage, assistantMessage]).run();
      transaction
        .insert(generationJobs)
        .values({
          id: job.id,
          conversationId: job.conversationId,
          assistantMessageId: job.assistantMessageId,
          status: job.status,
          stage: job.stage,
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
      const event: QueuedEvent = {
        id: Bun.randomUUIDv7(),
        conversationId: request.conversationId,
        jobId: job.id,
        sequence: (previous?.sequence ?? 0) + 1,
        type: "job.queued",
        createdAt: now,
      };

      transaction
        .insert(generationEvents)
        .values({
          ...event,
          payloadJson: JSON.stringify({ job }),
        })
        .run();
      transaction
        .update(conversations)
        .set({ updatedAt: now })
        .where(eq(conversations.id, request.conversationId))
        .run();

      return { job, userMessage, assistantMessage, event };
    });
  }
}
