import { AudioLines } from "lucide-react";
import { useParams } from "react-router";
import { GenerationComposer } from "@/features/generation/generation-composer";

export function ChatPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  return (
    <div className="chat-page">
      <header className="page-header page-header--chat">
        <div>
          <p className="eyebrow">New track</p>
          <h1>What should we make?</h1>
        </div>
        <span className="engine-badge">
          <span /> Local engine not configured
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
