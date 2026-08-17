import { useQuery } from "@tanstack/react-query";
import { Radio, RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link, useParams } from "react-router";
import { apiQueryOptions } from "@/api/query-options";
import { GenerationComposer } from "@/features/generation/generation-composer";
import { MessageList } from "./message-list";
import { useConversationEvents } from "./use-conversation-events";

const connectionCopy = {
  idle: "Opening local stream",
  connecting: "Opening local stream",
  connected: "Live from this Mac",
  reconnecting: "Reconnecting locally",
  closed: "Updates paused",
} as const;

export function ConversationPage() {
  const { conversationId = "" } = useParams<{ conversationId: string }>();
  const conversation = useQuery(apiQueryOptions.conversation(conversationId));
  const stream = useConversationEvents(conversationId, conversation.data);
  const pageRef = useRef<HTMLDivElement>(null);
  const previousContentCount = useRef(0);
  const contentCount =
    Object.keys(stream.messages).length +
    Object.keys(stream.jobs).length +
    Object.keys(stream.tracks).length;
  const terminalJobIds = new Set(
    Object.values(stream.jobs)
      .filter((job) =>
        ["completed", "failed", "cancelled"].includes(job.status),
      )
      .map((job) => job.id),
  );

  useEffect(() => {
    const messageList =
      pageRef.current?.querySelector<HTMLDivElement>(".message-list");
    if (!messageList) return;
    const distanceFromBottom =
      messageList.scrollHeight - messageList.scrollTop - messageList.clientHeight;
    const shouldFollowLatest =
      previousContentCount.current === 0 || distanceFromBottom < 320;
    previousContentCount.current = contentCount;
    if (!shouldFollowLatest) return;

    messageList.scrollTop = messageList.scrollHeight;
    const frame = requestAnimationFrame(() => {
      messageList.scrollTop = messageList.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [contentCount, conversationId]);

  if (conversation.isPending) {
    return (
      <div className="conversation-page conversation-page--loading" aria-busy="true">
        <div className="conversation-page__loading-line" />
        <div className="conversation-page__loading-message" />
      </div>
    );
  }

  if (conversation.isError) {
    return (
      <section className="conversation-page conversation-page--error">
        <p className="eyebrow">Conversation unavailable</p>
        <h1>This conversation could not be opened.</h1>
        <p>Your local generation data has not been changed.</p>
        <div>
          <button type="button" onClick={() => void conversation.refetch()}>
            <RefreshCw aria-hidden="true" /> Retry
          </button>
          <Link to="/">New track</Link>
        </div>
      </section>
    );
  }

  return (
    <div ref={pageRef} className="conversation-page">
      <header className="conversation-header">
        <div>
          <p className="eyebrow">Conversation</p>
          <h1>{conversation.data.title}</h1>
        </div>
        <span className={`conversation-connection is-${stream.connection}`}>
          <Radio aria-hidden="true" />
          {connectionCopy[stream.connection]}
        </span>
      </header>

      <MessageList state={stream} />

      <div className="conversation-composer-dock">
        <GenerationComposer
          conversationId={conversationId}
          terminalJobIds={terminalJobIds}
        />
      </div>
    </div>
  );
}
