import type { JobStatus } from "./jobs";
import type { Message, PublicError, Track } from "./resources";

export interface JobSummary {
  id: string;
  conversationId: string;
  assistantMessageId: string;
  attemptOfJobId?: string;
  status: JobStatus;
  stage: JobStatus;
  progress?: number;
  error?: PublicError;
  createdAt: number;
}

interface GenerationEventEnvelope {
  id: string;
  conversationId: string;
  jobId: string;
  sequence: number;
  createdAt: number;
}

export type GenerationEvent = GenerationEventEnvelope &
  (
    | { type: "message.created"; payload: { message: Message } }
    | { type: "job.queued"; payload: { job: JobSummary } }
    | {
        type: "job.stage_changed";
        payload: { jobId: string; stage: JobStatus };
      }
    | {
        type: "job.progress";
        payload: { jobId: string; progress?: number; elapsedSeconds: number };
      }
    | { type: "job.plan_ready"; payload: { jobId: string; summary: string } }
    | {
        type: "job.completed" | "job.failed" | "job.cancelled";
        payload: { jobId: string; error?: PublicError };
      }
    | { type: "track.created"; payload: { jobId: string; track: Track } }
    | { type: "heartbeat"; payload: { serverTime: number } }
  );
