import type { JobSummary } from "@music-creator/domain";
import { useEffect, useRef, useState } from "react";

const terminalStatuses = new Set(["completed", "failed", "cancelled"]);

function terminalAnnouncement(job: JobSummary): string {
  if (job.kind === "analysis") {
    if (job.status === "completed") return "Audio analysis completed.";
    if (job.status === "cancelled") return "Audio analysis cancelled.";
    return `Audio analysis failed. ${job.error?.message ?? "The local model could not describe this audio."}`;
  }
  if (job.status === "completed") return "Generation completed. Track ready.";
  if (job.status === "cancelled") return "Generation cancelled.";
  return `Generation failed. ${job.error?.message ?? "The local render could not be completed."}`;
}

export function StatusAnnouncer({ jobs }: { jobs: readonly JobSummary[] }) {
  const previousStatuses = useRef(new Map<string, string>());
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    const changedTerminal = [...jobs]
      .sort((left, right) => left.createdAt - right.createdAt)
      .filter(
        (job) =>
          terminalStatuses.has(job.status) &&
          previousStatuses.current.get(job.id) !== job.status,
      )
      .at(-1);

    previousStatuses.current = new Map(
      jobs.map((job) => [job.id, job.status]),
    );
    if (changedTerminal) setAnnouncement(terminalAnnouncement(changedTerminal));
  }, [jobs]);

  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {announcement}
    </div>
  );
}
