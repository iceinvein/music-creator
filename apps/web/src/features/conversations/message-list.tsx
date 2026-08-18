import type {
  JobSummary,
  Message,
  Reference,
  Track,
} from "@music-creator/domain";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FileAudio } from "lucide-react";
import { useRef } from "react";
import { StatusAnnouncer } from "@/components/status-announcer";
import { AudioAnalysisResult } from "@/features/analysis/audio-analysis-result";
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

interface MessageRow {
  message: Message;
  job?: JobSummary;
  track?: Track;
  prompt?: string;
  repeatedFailure: boolean;
  attachment?: Reference;
}

function attachmentDuration(seconds: number): string {
  const total = Math.max(Math.round(seconds), 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function MessageAttachment({ reference }: { reference: Reference }) {
  return (
    <div className="message-attachment" aria-label={`Attached audio ${reference.originalName}`}>
      <span aria-hidden="true">
        <FileAudio />
      </span>
      <p>
        <strong>{reference.originalName}</strong>
        <small>{attachmentDuration(reference.durationSeconds)} · Audio</small>
      </p>
    </div>
  );
}

function ConversationMessage({
  row,
  tracks,
  elapsedSeconds,
}: {
  row: MessageRow;
  tracks: Track[];
  elapsedSeconds: Record<string, number>;
}) {
  const { message, job, track, prompt, repeatedFailure, attachment } = row;
  const completedAnalysis =
    job?.kind === "analysis" &&
    job.status === "completed" &&
    job.analysis &&
    job.reference;
  return (
    <>
      {message.role === "assistant" ? (
        <span className="conversation-message__signal" aria-hidden="true">
          <span />
        </span>
      ) : null}
      <article aria-label={message.role === "user" ? "You" : "Music Creator"}>
        {message.content && !repeatedFailure && !completedAnalysis ? (
          <p className="conversation-message__copy">{message.content}</p>
        ) : null}
        {attachment ? <MessageAttachment reference={attachment} /> : null}
        {job ? (
          <GenerationProgress
            job={job}
            {...(elapsedSeconds[job.id] === undefined
              ? {}
              : { elapsedSeconds: elapsedSeconds[job.id] })}
          />
        ) : null}
        {completedAnalysis ? (
          <AudioAnalysisResult
            result={job.analysis!}
            reference={job.reference!}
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
    </>
  );
}

export function MessageList({ state }: { state: ConversationStreamState }) {
  const scrollElement = useRef<HTMLDivElement>(null);
  const messages = chronologicalMessages(state.messages);
  const jobs = jobsByAssistantMessage(state.jobs);
  const attachmentsByUserMessage = Object.fromEntries(
    Object.values(state.jobs)
      .filter(
        (job) =>
          job.kind === "analysis" &&
          job.userMessageId !== undefined &&
          job.reference !== undefined,
      )
      .map((job) => [job.userMessageId!, job.reference!]),
  );
  const tracks = Object.values(state.tracks).sort(
    (left, right) => left.createdAt - right.createdAt,
  );
  const tracksByJob = Object.fromEntries(
    tracks.map((track) => [track.jobId, track]),
  );
  let latestPrompt: string | undefined;
  const rows: MessageRow[] = messages.map((message) => {
    const prompt = latestPrompt;
    if (message.role === "user") latestPrompt = message.content;
    const job = jobs[message.id];
    const track = job ? tracksByJob[job.id] : undefined;
    const repeatedFailure =
      job?.status === "failed" &&
      job.error?.message !== undefined &&
      job.error.message === message.content;
    return {
      message,
      ...(job === undefined ? {} : { job }),
      ...(track === undefined ? {} : { track }),
      ...(prompt === undefined ? {} : { prompt }),
      repeatedFailure,
      ...(attachmentsByUserMessage[message.id] === undefined
        ? {}
        : { attachment: attachmentsByUserMessage[message.id] }),
    };
  });
  const shouldVirtualize = rows.length > 200;
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollElement.current,
    estimateSize: () => 148,
    overscan: 8,
    enabled: shouldVirtualize,
  });
  const virtualRows = shouldVirtualize ? virtualizer.getVirtualItems() : [];

  return (
    <>
      <StatusAnnouncer jobs={Object.values(state.jobs)} />
      <div ref={scrollElement} className="message-list">
        <ol
          className={`message-list__items${shouldVirtualize ? " is-virtualized" : ""}`}
          aria-label="Conversation messages"
          data-virtualized={String(shouldVirtualize)}
          {...(shouldVirtualize
            ? {
                style: {
                  height: `${virtualizer.getTotalSize()}px`,
                  position: "relative" as const,
                },
              }
            : {})}
        >
          {shouldVirtualize
            ? virtualRows.map((virtualRow) => {
                const row = rows[virtualRow.index];
                if (!row) return null;
                return (
                  <li
                    key={row.message.id}
                    ref={virtualizer.measureElement}
                    data-index={virtualRow.index}
                    className={`conversation-message conversation-message--${row.message.role}`}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    <ConversationMessage
                      row={row}
                      tracks={tracks}
                      elapsedSeconds={state.elapsedSeconds}
                    />
                  </li>
                );
              })
            : rows.map((row, index) => (
                <li
                  key={row.message.id}
                  data-index={index}
                  className={`conversation-message conversation-message--${row.message.role}`}
                >
                  <ConversationMessage
                    row={row}
                    tracks={tracks}
                    elapsedSeconds={state.elapsedSeconds}
                  />
                </li>
              ))}
        </ol>
      </div>
    </>
  );
}
