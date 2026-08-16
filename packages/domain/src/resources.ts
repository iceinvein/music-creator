import type { GenerationMode, GenerationRequest } from "./generation";
import type { JobStatus } from "./jobs";

export interface PublicError {
  code: string;
  message: string;
  action?: string;
  diagnosticId?: string;
}

export interface Message {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  status: "complete" | "streaming" | "failed";
  createdAt: number;
  updatedAt: number;
}

export interface Reference {
  id: string;
  originalName: string;
  mimeType: string;
  durationSeconds: number;
  createdAt: number;
}

export interface Track {
  id: string;
  jobId: string;
  title: string;
  durationSeconds: number;
  genre?: string;
  bpm?: number;
  key?: string;
  timeSignature?: string;
  compositionType: "instrumental" | "song";
  generationMode: GenerationMode;
  referenceId?: string;
  seed?: number;
  engineId: string;
  modelId: string;
  waveformPeaks: number[];
  isFavourite: boolean;
  playCount: number;
  createdAt: number;
  trashedAt?: number;
}

export interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  tracks: Track[];
  createdAt: number;
  updatedAt: number;
}

export type ConversationSummary = Pick<
  Conversation,
  "id" | "title" | "createdAt" | "updatedAt"
>;

export type TrackSort =
  | "newest"
  | "oldest"
  | "title"
  | "duration"
  | "recently_played";

export interface TrackFilters {
  search?: string | undefined;
  sort: TrackSort;
  favourite?: boolean | undefined;
  genre?: string | undefined;
  tag?: string | undefined;
  composition?: "instrumental" | "song" | undefined;
  mode?: GenerationMode | undefined;
  referenceId?: string | undefined;
  minDuration?: number | undefined;
  maxDuration?: number | undefined;
  createdAfter?: number | undefined;
  createdBefore?: number | undefined;
  trashed: boolean;
  cursor?: string | undefined;
  limit: number;
}

export interface TrackPatch {
  title?: string | undefined;
  isFavourite?: boolean | undefined;
  tags?: string[] | undefined;
}

export interface TrackAttempt {
  jobId: string;
  status: JobStatus;
  error?: PublicError;
  createdAt: number;
}

export interface TrackDetail extends Track {
  conversationId: string;
  prompt: string;
  blueprintSummary?: string;
  parameters: GenerationRequest;
  reference?: Reference;
  attempts: TrackAttempt[];
  files: {
    wavBytes: number;
    mp3Bytes: number;
  };
  lastPlayedAt?: number;
}

export interface SetupStatus {
  prerequisites: Array<{
    name: "git" | "uv" | "ffmpeg" | "ffprobe";
    status: "ready" | "missing";
  }>;
  engine: "not_installed" | "stopped" | "starting" | "ready" | "failed";
  mpsAvailable: boolean;
  selectedModelId?: string;
  freeDiskBytes: number;
}
