import type { SetupStatus } from "@music-creator/domain";
import { useQuery } from "@tanstack/react-query";
import { AudioLines } from "lucide-react";
import { useParams } from "react-router";
import { apiQueryOptions } from "@/api/query-options";
import { GenerationComposer } from "@/features/generation/generation-composer";

function engineReadiness(setup: SetupStatus | undefined) {
  if (!setup) return { state: "checking", label: "Checking local engine" };
  if (setup.engine === "ready") {
    return { state: "ready", label: "Local engine ready" };
  }
  if (setup.engine === "starting") {
    return { state: "starting", label: "Local engine starting" };
  }
  if (setup.engine === "failed") {
    return { state: "failed", label: "Local engine unavailable" };
  }
  if (setup.engine === "stopped" && setup.model.installStatus === "ready") {
    return { state: "stopped", label: "Local engine stopped" };
  }
  return { state: "not-installed", label: "Local engine not configured" };
}

export function ChatPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const setupQuery = useQuery(apiQueryOptions.setup());
  const readiness = setupQuery.isError
    ? { state: "failed", label: "Engine status unavailable" }
    : engineReadiness(setupQuery.data as SetupStatus | undefined);

  return (
    <div className="chat-page">
      <header className="page-header page-header--chat">
        <div>
          <p className="eyebrow">New track</p>
          <h1>What should we make?</h1>
        </div>
        <span
          className={`engine-badge engine-badge--${readiness.state}`}
          role="status"
        >
          <span /> {readiness.label}
        </span>
      </header>

      <section className="conversation-empty" aria-labelledby="conversation-title">
        <div className="conversation-empty__signal" aria-hidden="true">
          <AudioLines size={26} strokeWidth={1.5} />
        </div>
        <p className="eyebrow">Start from sound</p>
        <h2 id="conversation-title">Turn a scene into a complete track.</h2>
        <p>Describe a track or add a sample to begin.</p>
      </section>

      <GenerationComposer
        {...(conversationId === undefined ? {} : { conversationId })}
      />
    </div>
  );
}
