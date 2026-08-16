import { JobRepository, type AppDatabase } from "@music-creator/database";
import type { EventNotifier } from "../../runtime/event-notifier";

export function recoverInterruptedJobs(
  database: AppDatabase,
  notifier: EventNotifier,
): number {
  const jobs = new JobRepository(database);
  const interrupted = jobs.interrupted();
  for (const job of interrupted) {
    jobs.transition(job.id, "failed", {
      error: {
        code: "APPLICATION_RESTARTED",
        message: "The application restarted while this generation was running.",
        action: "Retry the generation.",
      },
    });
    notifier.notify(job.conversationId);
  }
  return interrupted.length;
}
