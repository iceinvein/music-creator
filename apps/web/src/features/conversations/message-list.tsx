import type { JobSummary, Message } from "@music-creator/domain";
import { StatusAnnouncer } from "@/components/status-announcer";
import { GenerationProgress } from "@/features/generation/generation-progress";
import { TrackCard } from "@/features/player/track-card";
import type { ConversationStreamState } from "./event-reducer";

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
  const tracks = Object.values(state.tracks).sort(
    (left, right) => left.createdAt - right.createdAt,
  );
  const tracksByJob = Object.fromEntries(
    tracks.map((track) => [track.jobId, track]),
  );

  return (
    <>
      <StatusAnnouncer jobs={Object.values(state.jobs)} />
      <ol className="message-list" aria-label="Conversation messages">
        {messages.map((message, index) => {
          const job = jobs[message.id];
          const track = job ? tracksByJob[job.id] : undefined;
          const prompt = messages
            .slice(0, index)
            .reverse()
            .find((candidate) => candidate.role === "user")?.content;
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
                <span
                  className="conversation-message__signal"
                  aria-hidden="true"
                >
                  <span />
                </span>
              ) : null}
              <article
                aria-label={message.role === "user" ? "You" : "Music Creator"}
              >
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
                {track ? (
                  <TrackCard
                    track={track}
                    queue={tracks}
                    {...(prompt === undefined ? {} : { prompt })}
                  />
                ) : null}
              </article>
            </li>
          );
        })}
      </ol>
    </>
  );
}
