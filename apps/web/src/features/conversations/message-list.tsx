import type { JobSummary, Message } from "@music-creator/domain";
import type { ConversationStreamState } from "./event-reducer";
import { GenerationProgress } from "@/features/generation/generation-progress";

function chronologicalMessages(messages: Record<string, Message>): Message[] {
  return Object.values(messages).sort((left, right) => {
    const timeDifference = left.createdAt - right.createdAt;
    if (timeDifference !== 0) return timeDifference;
    if (left.role !== right.role) return left.role === "user" ? -1 : 1;
    return left.id.localeCompare(right.id);
  });
}

function jobsByAssistantMessage(
  jobs: Record<string, JobSummary>,
): Record<string, JobSummary> {
  return Object.fromEntries(
    Object.values(jobs)
      .sort((left, right) => left.createdAt - right.createdAt)
      .map((job) => [job.assistantMessageId, job]),
  );
}

export function MessageList({ state }: { state: ConversationStreamState }) {
  const messages = chronologicalMessages(state.messages);
  const jobs = jobsByAssistantMessage(state.jobs);

  return (
    <ol className="message-list" aria-label="Conversation messages">
      {messages.map((message) => {
        const job = jobs[message.id];
        const repeatedFailure =
          job?.status === "failed" &&
          job.error?.message !== undefined &&
          job.error.message === message.content;
        return (
          <li
            key={message.id}
            className={`conversation-message conversation-message--${message.role}`}
          >
            {message.role === "assistant" ? (
              <span className="conversation-message__signal" aria-hidden="true">
                <span />
              </span>
            ) : null}
            <article aria-label={message.role === "user" ? "You" : "Music Creator"}>
              {message.content && !repeatedFailure ? (
                <p className="conversation-message__copy">{message.content}</p>
              ) : null}
              {job ? (
                <GenerationProgress
                  job={job}
                  {...(state.elapsedSeconds[job.id] === undefined
                    ? {}
                    : { elapsedSeconds: state.elapsedSeconds[job.id] })}
                />
              ) : null}
            </article>
          </li>
        );
      })}
    </ol>
  );
}
