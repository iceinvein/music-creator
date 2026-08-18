import type {
  GenerationEvent,
  JobStatus,
  JobSummary,
  Message,
  PublicError,
  Track,
} from "@music-creator/domain";
import { useEffect, useReducer, useRef } from "react";
import { apiClient } from "@/api/client";
import {
  initialConversationStreamState,
  reduceConversationEvent,
  seedConversationStreamState,
  type ConversationConnectionState,
  type ConversationStreamSeed,
  type ConversationStreamState,
} from "./event-reducer";

const reconnectDelays = [1_000, 2_000, 4_000, 8_000, 15_000] as const;
const streamedEventTypes = [
  "message.created",
  "job.queued",
  "job.stage_changed",
  "job.progress",
  "job.plan_ready",
  "job.completed",
  "job.failed",
  "job.cancelled",
  "track.created",
] as const satisfies readonly Exclude<GenerationEvent["type"], "heartbeat">[];
type StreamedEventType = (typeof streamedEventTypes)[number];

export function conversationReconnectDelay(attempt: number): number {
  const index = Math.min(
    Math.max(Math.trunc(attempt), 0),
    reconnectDelays.length - 1,
  );
  return reconnectDelays[index] ?? reconnectDelays.at(-1)!;
}

const jobStatuses = new Set<JobStatus>([
  "queued",
  "loading_model",
  "planning",
  "generating",
  "encoding",
  "cataloguing",
  "completed",
  "failed",
  "cancelled",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isMessage(value: unknown): value is Message {
  if (!isRecord(value)) return false;
  return (
    isString(value.id) &&
    isString(value.conversationId) &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.content === "string" &&
    ["complete", "streaming", "failed"].includes(String(value.status)) &&
    isFiniteNumber(value.createdAt) &&
    isFiniteNumber(value.updatedAt)
  );
}

function isPublicError(value: unknown): value is PublicError {
  return (
    isRecord(value) && isString(value.code) && isString(value.message)
  );
}

function isJob(value: unknown): value is JobSummary {
  if (!isRecord(value)) return false;
  return (
    isString(value.id) &&
    isString(value.conversationId) &&
    isString(value.assistantMessageId) &&
    jobStatuses.has(value.status as JobStatus) &&
    jobStatuses.has(value.stage as JobStatus) &&
    isFiniteNumber(value.createdAt)
  );
}

function isTrack(value: unknown): value is Track {
  if (!isRecord(value)) return false;
  return (
    isString(value.id) &&
    isString(value.jobId) &&
    isString(value.title) &&
    isFiniteNumber(value.durationSeconds) &&
    Array.isArray(value.waveformPeaks)
  );
}

function validPayload(type: StreamedEventType, payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  switch (type) {
    case "message.created":
      return isMessage(payload.message);
    case "job.queued":
      return isJob(payload.job);
    case "job.stage_changed":
      return (
        isString(payload.jobId) && jobStatuses.has(payload.stage as JobStatus)
      );
    case "job.progress":
      return (
        isString(payload.jobId) &&
        isFiniteNumber(payload.elapsedSeconds) &&
        (payload.progress === undefined || isFiniteNumber(payload.progress))
      );
    case "job.plan_ready":
      return isString(payload.jobId) && typeof payload.summary === "string";
    case "job.completed":
    case "job.failed":
    case "job.cancelled":
      return (
        isString(payload.jobId) &&
        (payload.error === undefined || isPublicError(payload.error)) &&
        (payload.analysis === undefined || isRecord(payload.analysis))
      );
    case "track.created":
      return isString(payload.jobId) && isTrack(payload.track);
    default:
      return false;
  }
}

export function parseGenerationEvent(
  data: string,
  expectedType: StreamedEventType,
): GenerationEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value.type !== expectedType) return undefined;
  if (
    !isString(value.id) ||
    !isString(value.conversationId) ||
    !isString(value.jobId) ||
    !Number.isSafeInteger(value.sequence) ||
    Number(value.sequence) < 1 ||
    !isFiniteNumber(value.createdAt) ||
    !validPayload(expectedType, value.payload)
  ) {
    return undefined;
  }
  return value as unknown as GenerationEvent;
}

function isHeartbeat(data: string): boolean {
  try {
    const value: unknown = JSON.parse(data);
    return isRecord(value) && isFiniteNumber(value.serverTime);
  } catch {
    return false;
  }
}

type StreamAction =
  | { type: "event"; event: GenerationEvent }
  | {
      type: "seed";
      conversation: ConversationStreamSeed;
    }
  | { type: "connection"; connection: ConversationConnectionState }
  | { type: "reset" };

function streamReducer(
  state: ConversationStreamState,
  action: StreamAction,
): ConversationStreamState {
  switch (action.type) {
    case "event":
      return reduceConversationEvent(state, action.event);
    case "seed":
      return seedConversationStreamState(state, action.conversation);
    case "connection":
      return state.connection === action.connection
        ? state
        : { ...state, connection: action.connection };
    case "reset":
      return { ...initialConversationStreamState, connection: "connecting" };
  }
}

export function useConversationEvents(
  conversationId: string,
  conversation?: ConversationStreamSeed,
): ConversationStreamState {
  const [state, dispatch] = useReducer(
    streamReducer,
    initialConversationStreamState,
  );
  const lastSequence = useRef(0);

  useEffect(() => {
    let stopped = false;
    let source: EventSource | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let reconnectAttempt = 0;
    lastSequence.current = 0;
    dispatch({ type: "reset" });

    const validEventReceived = () => {
      reconnectAttempt = 0;
      dispatch({ type: "connection", connection: "connected" });
    };

    const connect = () => {
      if (stopped || !conversationId) return;
      if (typeof EventSource === "undefined") {
        dispatch({ type: "connection", connection: "closed" });
        return;
      }

      const path = apiClient.rpc.api.conversations[":id"].events.$path({
        param: { id: conversationId },
      });
      source = new EventSource(`${path}?after=${lastSequence.current}`);
      const currentSource = source;

      currentSource.onopen = () => {
        if (!stopped && source === currentSource) {
          dispatch({ type: "connection", connection: "connected" });
        }
      };

      for (const type of streamedEventTypes) {
        currentSource.addEventListener(type, (rawEvent) => {
          if (
            stopped ||
            source !== currentSource ||
            !(rawEvent instanceof MessageEvent)
          ) {
            return;
          }
          const event = parseGenerationEvent(String(rawEvent.data), type);
          if (!event || event.conversationId !== conversationId) return;
          lastSequence.current = Math.max(
            lastSequence.current,
            event.sequence,
          );
          validEventReceived();
          dispatch({ type: "event", event });
        });
      }

      currentSource.addEventListener("heartbeat", (rawEvent) => {
        if (
          stopped ||
          source !== currentSource ||
          !(rawEvent instanceof MessageEvent) ||
          !isHeartbeat(String(rawEvent.data))
        ) {
          return;
        }
        validEventReceived();
      });

      currentSource.onerror = () => {
        if (stopped || source !== currentSource || retryTimer !== undefined) {
          return;
        }
        currentSource.close();
        source = undefined;
        dispatch({ type: "connection", connection: "reconnecting" });
        const delay = conversationReconnectDelay(reconnectAttempt);
        reconnectAttempt += 1;
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          connect();
        }, delay);
      };
    };

    connect();
    return () => {
      stopped = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      source?.close();
      dispatch({ type: "connection", connection: "closed" });
    };
  }, [conversationId]);

  useEffect(() => {
    if (conversation) dispatch({ type: "seed", conversation });
  }, [conversationId, conversation]);

  return state;
}
