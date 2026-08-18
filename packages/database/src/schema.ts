import type { JobStatus } from "@music-creator/domain";
import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const conversations = sqliteTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    archivedAt: integer("archived_at"),
  },
  (table) => [index("conversations_updated_at_idx").on(table.updatedAt)],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    status: text("status", {
      enum: ["complete", "streaming", "failed"],
    }).notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("messages_conversation_created_at_idx").on(
      table.conversationId,
      table.createdAt,
    ),
  ],
);

export const references = sqliteTable(
  "references",
  {
    id: text("id").primaryKey(),
    originalName: text("original_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sha256: text("sha256").notNull(),
    durationSeconds: real("duration_seconds").notNull(),
    originalPath: text("original_path").notNull(),
    normalisedPath: text("normalised_path").notNull(),
    createdAt: integer("created_at").notNull(),
    trashedAt: integer("trashed_at"),
  },
  (table) => [index("references_sha256_idx").on(table.sha256)],
);

export const generationJobs = sqliteTable(
  "generation_jobs",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    assistantMessageId: text("assistant_message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userMessageId: text("user_message_id").references(() => messages.id, {
      onDelete: "cascade",
    }),
    attemptOfJobId: text("attempt_of_job_id").references(
      (): AnySQLiteColumn => generationJobs.id,
    ),
    status: text("status").$type<JobStatus>().notNull(),
    stage: text("stage").$type<JobStatus>().notNull(),
    kind: text("kind", { enum: ["generation", "analysis"] })
      .notNull()
      .default("generation"),
    mode: text("mode", { enum: ["create", "inspired", "remix"] }).notNull(),
    requestJson: text("request_json").notNull(),
    engineId: text("engine_id"),
    engineJobId: text("engine_job_id"),
    progressJson: text("progress_json"),
    resultJson: text("result_json"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    errorAction: text("error_action"),
    errorDiagnosticId: text("error_diagnostic_id"),
    createdAt: integer("created_at").notNull(),
    startedAt: integer("started_at"),
    finishedAt: integer("finished_at"),
    cancelRequestedAt: integer("cancel_requested_at"),
  },
  (table) => [
    index("generation_jobs_status_created_at_idx").on(
      table.status,
      table.createdAt,
    ),
    index("generation_jobs_conversation_idx").on(table.conversationId),
  ],
);

export const generationEvents = sqliteTable(
  "generation_events",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    jobId: text("job_id")
      .notNull()
      .references(() => generationJobs.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    type: text("type").notNull(),
    payloadJson: text("payload_json").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("generation_events_conversation_sequence_uq").on(
      table.conversationId,
      table.sequence,
    ),
    index("generation_events_job_idx").on(table.jobId),
  ],
);

export const tracks = sqliteTable(
  "tracks",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => generationJobs.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    wavPath: text("wav_path").notNull(),
    mp3Path: text("mp3_path").notNull(),
    durationSeconds: real("duration_seconds").notNull(),
    genre: text("genre"),
    bpm: integer("bpm"),
    key: text("key"),
    timeSignature: text("time_signature"),
    compositionType: text("composition_type", {
      enum: ["instrumental", "song"],
    }).notNull(),
    generationMode: text("generation_mode", {
      enum: ["create", "inspired", "remix"],
    }).notNull(),
    referenceId: text("reference_id").references(() => references.id),
    seed: integer("seed"),
    engineId: text("engine_id").notNull(),
    modelId: text("model_id").notNull(),
    parametersJson: text("parameters_json").notNull(),
    waveformPeaksJson: text("waveform_peaks_json").notNull(),
    isFavourite: integer("is_favourite", { mode: "boolean" })
      .notNull()
      .default(false),
    playCount: integer("play_count").notNull().default(0),
    lastPlayedAt: integer("last_played_at"),
    createdAt: integer("created_at").notNull(),
    trashedAt: integer("trashed_at"),
    deletionStatus: text("deletion_status", {
      enum: ["deleting", "deletion_failed"],
    }),
    deletionDiagnosticId: text("deletion_diagnostic_id"),
  },
  (table) => [
    uniqueIndex("tracks_job_uq").on(table.jobId),
    index("tracks_created_at_idx").on(table.createdAt),
    index("tracks_trashed_at_idx").on(table.trashedAt),
    index("tracks_is_favourite_idx").on(table.isFavourite),
  ],
);

export const tags = sqliteTable(
  "tags",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [uniqueIndex("tags_name_uq").on(table.name)],
);

export const trackTags = sqliteTable(
  "track_tags",
  {
    trackId: text("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.trackId, table.tagId] })],
);

export const modelInstallations = sqliteTable(
  "model_installations",
  {
    id: text("id").primaryKey(),
    engineId: text("engine_id").notNull(),
    modelId: text("model_id").notNull(),
    manifestJson: text("manifest_json").notNull(),
    installStatus: text("install_status", {
      enum: ["pending", "installing", "ready", "failed"],
    }).notNull(),
    localPath: text("local_path"),
    bytesOnDisk: integer("bytes_on_disk").notNull().default(0),
    lastHealthCheckAt: integer("last_health_check_at"),
    benchmarkJson: text("benchmark_json"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("model_installations_engine_model_uq").on(
      table.engineId,
      table.modelId,
    ),
  ],
);
