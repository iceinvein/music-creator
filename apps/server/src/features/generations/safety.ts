import type { GenerationJob } from "@music-creator/database";
import { DomainError } from "@music-creator/domain";

export const MAX_AUTOMATIC_RETRY_SECONDS = 60;
export const RECOMMENDED_RETRY_SECONDS = 30;

export function isUnsafeRetryDuration(durationSeconds: number): boolean {
  return durationSeconds > MAX_AUTOMATIC_RETRY_SECONDS;
}

export function isUnsafeAutomaticRetry(job: GenerationJob): boolean {
  return (
    job.attemptOfJobId !== undefined &&
    isUnsafeRetryDuration(job.request.durationSeconds)
  );
}

export function unsafeRetryError(durationSeconds: number): DomainError {
  return new DomainError(
    "RETRY_DURATION_UNSAFE",
    `This saved retry is ${durationSeconds} seconds long and is unsafe to run automatically on the local model.`,
    {
      durationSeconds,
      maximumAutomaticRetrySeconds: MAX_AUTOMATIC_RETRY_SECONDS,
      recommendedRetrySeconds: RECOMMENDED_RETRY_SECONDS,
    },
  );
}
