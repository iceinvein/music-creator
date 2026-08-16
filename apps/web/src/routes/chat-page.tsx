import { ArrowUp, AudioLines, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ChatPage() {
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

      <form className="composer" onSubmit={(event) => event.preventDefault()}>
        <label htmlFor="track-prompt" className="sr-only">
          Describe your track
        </label>
        <textarea
          id="track-prompt"
          rows={3}
          placeholder="Nocturnal UK garage, clipped drums, distant vocal fragments..."
        />
        <div className="composer__actions">
          <div className="composer__chips">
            <button type="button">Instrumental</button>
            <button type="button">5 minutes</button>
            <button type="button" aria-label="Open advanced controls">
              <SlidersHorizontal size={14} /> Controls
            </button>
          </div>
          <Button type="submit" size="icon" aria-label="Create track">
            <ArrowUp size={17} />
          </Button>
        </div>
      </form>
    </div>
  );
}
