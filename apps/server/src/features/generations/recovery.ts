import {
  AnalysisRepository,
  JobRepository,
  type AppDatabase,
} from "@music-creator/database";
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
  const analyses = new AnalysisRepository(database);
  const interrupted = [
    ...jobs.interrupted(),
    ...analyses.interrupted(),
  ].sort((left, right) => left.createdAt - right.createdAt);
  for (const job of interrupted) {
    const { status: _status, ...error } = toPublicGenerationError(
      new DomainError(
        "APPLICATION_RESTARTED",
        job.kind === "analysis"
          ? "The application restarted while this audio was being analysed."
          : "The application restarted while this generation was running.",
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
    if (job.kind === "analysis") {
      analyses.transition(job.id, "failed", { error });
    } else {
      jobs.transition(job.id, "failed", { error });
    }
    notifier.notify(job.conversationId);
  }
  return interrupted.length;
}
