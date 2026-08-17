import { useQuery } from "@tanstack/react-query";
import { MessageSquareText } from "lucide-react";
import { NavLink } from "react-router";
import { apiQueryOptions } from "@/api/query-options";
import { cn } from "@/lib/utils";

export function ConversationList({
  onNavigate,
}: {
  onNavigate?: () => void;
}) {
  const conversations = useQuery(apiQueryOptions.conversations());

  if (conversations.isPending) {
    return <p className="recent-conversations__empty">Loading conversations…</p>;
  }
  if (conversations.isError) {
    return <p className="recent-conversations__empty">Recent unavailable</p>;
  }
  if (conversations.data.items.length === 0) {
    return <p className="recent-conversations__empty">No conversations yet</p>;
  }

  return (
    <div className="recent-conversations__list">
      {conversations.data.items.slice(0, 8).map((conversation) => (
        <NavLink
          key={conversation.id}
          to={`/chat/${conversation.id}`}
          {...(onNavigate === undefined ? {} : { onClick: onNavigate })}
          title={conversation.title}
          className={({ isActive }) =>
            cn("recent-conversation", isActive && "is-active")
          }
        >
          <MessageSquareText aria-hidden="true" />
          <span>{conversation.title}</span>
        </NavLink>
      ))}
    </div>
  );
}
