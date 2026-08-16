import type { ModelInstallProgress } from "@music-creator/domain";
import { Check, Circle, LoaderCircle, X } from "lucide-react";

const stageLabels: Record<string, string> = {
  checking_prerequisites: "Checking prerequisites",
  cloning: "Fetching source",
  verifying_source: "Verifying pinned source",
  installing_dependencies: "Installing dependencies",
  ready: "Installation ready",
  failed: "Installation failed",
};

export function InstallProgress({
  progress,
  active,
}: {
  progress: ModelInstallProgress[];
  active: boolean;
}) {
  const entries = progress.slice(-5);
  return (
    <section className="install-progress" aria-label="Installation progress">
      <header>
        <div>
          <p className="model-section-label">Install record</p>
          <h2>Local runtime</h2>
        </div>
        <span className={active ? "is-active" : undefined}>
          {active ? <LoaderCircle aria-hidden="true" /> : <Circle aria-hidden="true" />}
          {active ? "In progress" : "Idle"}
        </span>
      </header>
      {entries.length ? (
        <ol>
          {entries.map((entry, index) => {
            const failed = entry.stage === "failed";
            const current = active && index === entries.length - 1;
            return (
              <li key={`${entry.sequence}-${entry.createdAt}`}>
                <span className={`install-progress__mark${failed ? " is-failed" : ""}`}>
                  {failed ? <X /> : current ? <LoaderCircle /> : <Check />}
                </span>
                <div>
                  <strong>{stageLabels[entry.stage] ?? entry.stage}</strong>
                  <p>{entry.message}</p>
                </div>
                <time>{new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(entry.createdAt)}</time>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="install-progress__empty">
          Installation events will appear here while the pinned runtime is prepared.
        </p>
      )}
    </section>
  );
}
