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
  deletionStatus?: "deleting" | "deletion_failed";
  deletionDiagnosticId?: string;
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
  generatedAt: number;
  generationStartedAt?: number;
  generationElapsedSeconds?: number;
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
  mediaLibraryBytes: number;
  engineProcess?: {
    pid: number;
    startedAt: number;
    uptimeMs: number;
    memoryBytes?: number;
    peakMemoryBytes?: number;
    activeOperations: number;
    idleShutdownAt?: number;
  };
  model: {
    engineId: string;
    modelId: string;
    displayName: string;
    installStatus:
      | "not_installed"
      | "pending"
      | "installing"
      | "ready"
      | "failed";
    repository: string;
    ref: string;
    commit: string;
    license: string;
    bytesOnDisk: number;
    progress: ModelInstallProgress[];
    benchmark?: ModelBenchmark;
    fallbackModelId: string;
    fallbackLmModelId: string;
  };
}

export interface ModelInstallProgress {
  sequence: number;
  stage: string;
  message: string;
  createdAt: number;
}

export interface ModelBenchmark {
  modelId: string;
  audioSeconds: number;
  elapsedSeconds: number;
  realtimeFactor: number;
}

export type StorageCleanupCategory = "logs" | "temporary" | "trash";

export interface StorageStatus {
  dataDirectory: string;
  logsDirectory: string;
  totalBytes: number;
  modelBytes: number;
  referenceBytes: number;
  trackBytes: number;
  stagingBytes: number;
  mediaBytes: number;
  logsBytes: number;
  temporaryBytes: number;
  trashBytes: number;
}

export type StorageSummary = StorageStatus;

export interface CleanupFailure {
  trackId: string;
  code: "STORAGE_DELETE_FAILED";
  message: string;
  diagnosticId: string;
}

export interface CleanupResult {
  deletedTrackIds: string[];
  skippedTrackIds: string[];
  failures: CleanupFailure[];
  summary: StorageSummary;
}
