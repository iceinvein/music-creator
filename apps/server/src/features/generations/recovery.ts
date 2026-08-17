import { JobRepository, type AppDatabase } from "@music-creator/database";
import { DomainError } from "@music-creator/domain";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "../../diagnostics/logger";
import type { EventNotifier } from "../../runtime/event-notifier";
import { toPublicGenerationError } from "./error-mapping";

export async function recoverInterruptedJobs(
  database: AppDatabase,
  notifier: EventNotifier,
  logger: DiagnosticLogger = noopDiagnosticLogger,
): Promise<number> {
  const jobs = new JobRepository(database);
  const interrupted = jobs.interrupted();
  for (const job of interrupted) {
    const { status: _status, ...error } = toPublicGenerationError(
      new DomainError(
        "APPLICATION_RESTARTED",
        "The application restarted while this generation was running.",
        { jobId: job.id, stage: job.stage },
      ),
    );
    await logger
      .write({
        level: "error",
        diagnosticId: error.diagnosticId,
        code: error.code,
        jobId: job.id,
        context: { stage: job.stage },
      })
      .catch(() => undefined);
    jobs.transition(job.id, "failed", {
      error,
    });
    notifier.notify(job.conversationId);
  }
  return interrupted.length;
}
