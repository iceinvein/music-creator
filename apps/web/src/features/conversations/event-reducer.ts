import type {
  GenerationEvent,
  JobStatus,
  JobSummary,
  Message,
  Track,
} from "@music-creator/domain";

type ConversationSeedTrack = Omit<
  Track,
  | "genre"
  | "bpm"
  | "key"
  | "timeSignature"
  | "referenceId"
  | "seed"
  | "trashedAt"
  | "deletionStatus"
  | "deletionDiagnosticId"
> & {
  genre?: string | undefined;
  bpm?: number | undefined;
  key?: string | undefined;
  timeSignature?: string | undefined;
  referenceId?: string | undefined;
  seed?: number | undefined;
  trashedAt?: number | undefined;
  deletionStatus?: "deleting" | "deletion_failed" | undefined;
  deletionDiagnosticId?: string | undefined;
};

export interface ConversationStreamSeed {
  messages: readonly Message[];
  tracks: readonly ConversationSeedTrack[];
}

export type ConversationConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "closed";

export interface ConversationStreamState {
  lastSequence: number;
  messages: Record<string, Message>;
  jobs: Record<string, JobSummary>;
  tracks: Record<string, Track>;
  planSummaries: Record<string, string>;
  elapsedSeconds: Record<string, number>;
  connection: ConversationConnectionState;
}

export const initialConversationStreamState: ConversationStreamState = {
  lastSequence: 0,
  messages: {},
  jobs: {},
  tracks: {},
  planSummaries: {},
  elapsedSeconds: {},
  connection: "idle",
};

export function seedConversationStreamState(
  state: ConversationStreamState,
  conversation: ConversationStreamSeed,
): ConversationStreamState {
  const messages = Object.fromEntries(
    conversation.messages.map((message) => [message.id, message]),
  );
  const tracks = Object.fromEntries(
    conversation.tracks.map((track) => {
      const {
        genre,
        bpm,
        key,
        timeSignature,
        referenceId,
        seed,
        trashedAt,
        deletionStatus,
        deletionDiagnosticId,
        ...requiredTrack
      } = track;
      const normalisedTrack: Track = {
        ...requiredTrack,
        ...(genre === undefined ? {} : { genre }),
        ...(bpm === undefined ? {} : { bpm }),
        ...(key === undefined ? {} : { key }),
        ...(timeSignature === undefined ? {} : { timeSignature }),
        ...(referenceId === undefined ? {} : { referenceId }),
        ...(seed === undefined ? {} : { seed }),
        ...(trashedAt === undefined ? {} : { trashedAt }),
        ...(deletionStatus === undefined ? {} : { deletionStatus }),
        ...(deletionDiagnosticId === undefined
          ? {}
          : { deletionDiagnosticId }),
      };
      return [normalisedTrack.id, normalisedTrack];
    }),
  );
  return {
    ...state,
    messages: { ...messages, ...state.messages },
    tracks: { ...tracks, ...state.tracks },
  };
}

function assertNever(value: never): never {
  throw new Error(`Unhandled generation event: ${JSON.stringify(value)}`);
}

function placeholderJob(
  state: ConversationStreamState,
  event: GenerationEvent,
  jobId: string,
  status: JobStatus,
): JobSummary {
  const assistantMessage = Object.values(state.messages)
    .filter((message) => message.role === "assistant")
    .sort((left, right) => left.createdAt - right.createdAt)
    .at(-1);
  return {
    id: jobId,
    kind: "generation",
    conversationId: event.conversationId,
    assistantMessageId: assistantMessage?.id ?? "",
    status,
    stage: status,
    createdAt: event.createdAt,
  };
}

function currentJob(
  state: ConversationStreamState,
  event: GenerationEvent,
  jobId: string,
  status: JobStatus,
): JobSummary {
  return state.jobs[jobId] ?? placeholderJob(state, event, jobId, status);
}

function updateAssistantMessage(
  state: ConversationStreamState,
  job: JobSummary,
  patch: Partial<Message>,
): Record<string, Message> {
  const message = state.messages[job.assistantMessageId];
  if (!message) return state.messages;
  return {
    ...state.messages,
    [message.id]: { ...message, ...patch },
  };
}

function terminalJob(
  state: ConversationStreamState,
  event: Extract<
    GenerationEvent,
    { type: "job.completed" | "job.failed" | "job.cancelled" }
  >,
): ConversationStreamState {
  const status =
    event.type === "job.completed"
      ? "completed"
      : event.type === "job.failed"
        ? "failed"
        : "cancelled";
  const existing = currentJob(
    state,
    event,
    event.payload.jobId,
    status,
  );
  const { error: _previousError, ...jobWithoutError } = existing;
  const job: JobSummary = {
    ...jobWithoutError,
    status,
    stage: status,
    ...(event.payload.error ? { error: event.payload.error } : {}),
    ...(event.payload.analysis ? { analysis: event.payload.analysis } : {}),
  };
  const messagePatch: Partial<Message> = {
    status: status === "completed" ? "complete" : "failed",
    updatedAt: event.createdAt,
    ...(event.payload.error ? { content: event.payload.error.message } : {}),
    ...(status === "cancelled" ? { content: "Generation cancelled." } : {}),
  };

  return {
    ...state,
    messages: updateAssistantMessage(state, job, messagePatch),
    jobs: { ...state.jobs, [job.id]: job },
  };
}

export function reduceConversationEvent(
  state: ConversationStreamState,
  event: GenerationEvent,
): ConversationStreamState {
  if (event.sequence <= state.lastSequence) return state;

  const sequencedState = { ...state, lastSequence: event.sequence };
  switch (event.type) {
    case "message.created":
      return {
        ...sequencedState,
        messages: {
          ...state.messages,
          [event.payload.message.id]: event.payload.message,
        },
      };
    case "job.queued":
      return {
        ...sequencedState,
        jobs: {
          ...state.jobs,
          [event.payload.job.id]: event.payload.job,
        },
      };
    case "job.stage_changed": {
      const current = currentJob(
        state,
        event,
        event.payload.jobId,
        event.payload.stage,
      );
      const job = {
        ...current,
        status: event.payload.stage,
        stage: event.payload.stage,
      };
      return {
        ...sequencedState,
        jobs: { ...state.jobs, [job.id]: job },
      };
    }
    case "job.progress": {
      const current = currentJob(
        state,
        event,
        event.payload.jobId,
        "generating",
      );
      const { progress: _previousProgress, ...jobWithoutProgress } = current;
      const job: JobSummary = {
        ...jobWithoutProgress,
        ...(event.payload.progress === undefined
          ? {}
          : { progress: event.payload.progress }),
      };
      return {
        ...sequencedState,
        jobs: { ...state.jobs, [job.id]: job },
        elapsedSeconds: {
          ...state.elapsedSeconds,
          [job.id]: event.payload.elapsedSeconds,
        },
      };
    }
    case "job.plan_ready": {
      const job = currentJob(
        state,
        event,
        event.payload.jobId,
        "planning",
      );
      return {
        ...sequencedState,
        messages: updateAssistantMessage(state, job, {
          content: event.payload.summary,
          updatedAt: event.createdAt,
        }),
        planSummaries: {
          ...state.planSummaries,
          [event.payload.jobId]: event.payload.summary,
        },
      };
    }
    case "job.completed":
    case "job.failed":
    case "job.cancelled":
      return { ...terminalJob(sequencedState, event) };
    case "track.created": {
      const jobId = event.payload.jobId || event.payload.track.jobId;
      const current = currentJob(state, event, jobId, "completed");
      const job: JobSummary = {
        ...current,
        status: "completed",
        stage: "completed",
      };
      return {
        ...sequencedState,
        messages: updateAssistantMessage(state, job, {
          status: "complete",
          updatedAt: event.createdAt,
        }),
        jobs: { ...state.jobs, [job.id]: job },
        tracks: {
          ...state.tracks,
          [event.payload.track.id]: event.payload.track,
        },
      };
    }
    case "heartbeat":
      return sequencedState;
    default:
      return assertNever(event);
  }
}
