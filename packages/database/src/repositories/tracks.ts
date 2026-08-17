import {
  type GenerationRequest,
  type Reference,
  type Track,
  type TrackDetail,
  type TrackFilters,
  type TrackPatch,
  DomainError,
  transitionJob,
} from "@music-creator/domain";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  max,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { AppDatabase } from "../client";
import {
  generationEvents,
  generationJobs,
  messages,
  tags,
  trackTags,
  tracks,
} from "../schema";
import { ReferenceRepository } from "./references";

export interface FinalizedTrackInput {
  id: string;
  jobId: string;
  title: string;
  wavPath: string;
  mp3Path: string;
  durationSeconds: number;
  genre?: string;
  bpm?: number;
  key?: string;
  timeSignature?: string;
  compositionType: "instrumental" | "song";
  generationMode: "create" | "inspired" | "remix";
  referenceId?: string;
  seed?: number;
  engineId: string;
  modelId: string;
  parameters: GenerationRequest;
  waveformPeaks: number[];
  createdAt: number;
}

export interface TrackDeletionRecord {
  id: string;
  wavPath: string;
  mp3Path: string;
}

export interface MarkTracksDeletingResult {
  records: TrackDeletionRecord[];
  skippedTrackIds: string[];
}

export function toTrack(row: typeof tracks.$inferSelect): Track {
  return {
    id: row.id,
    jobId: row.jobId,
    title: row.title,
    durationSeconds: row.durationSeconds,
    ...(row.genre === null ? {} : { genre: row.genre }),
    ...(row.bpm === null ? {} : { bpm: row.bpm }),
    ...(row.key === null ? {} : { key: row.key }),
    ...(row.timeSignature === null
      ? {}
      : { timeSignature: row.timeSignature }),
    compositionType: row.compositionType,
    generationMode: row.generationMode,
    ...(row.referenceId === null ? {} : { referenceId: row.referenceId }),
    ...(row.seed === null ? {} : { seed: row.seed }),
    engineId: row.engineId,
    modelId: row.modelId,
    waveformPeaks: JSON.parse(row.waveformPeaksJson) as number[],
    isFavourite: row.isFavourite,
    playCount: row.playCount,
    createdAt: row.createdAt,
    ...(row.trashedAt === null ? {} : { trashedAt: row.trashedAt }),
    ...(row.deletionStatus === null
      ? {}
      : { deletionStatus: row.deletionStatus }),
    ...(row.deletionDiagnosticId === null
      ? {}
      : { deletionDiagnosticId: row.deletionDiagnosticId }),
  };
}

export class TrackRepository {
  constructor(private readonly database: AppDatabase) {}

  list(filters: TrackFilters): { items: Track[]; nextCursor?: string } {
    const conditions: SQL[] = [
      filters.trashed ? isNotNull(tracks.trashedAt) : isNull(tracks.trashedAt),
    ];

    if (filters.search) {
      conditions.push(like(tracks.title, `%${filters.search}%`));
    }
    if (filters.favourite !== undefined) {
      conditions.push(eq(tracks.isFavourite, filters.favourite));
    }
    if (filters.genre) {
      conditions.push(eq(tracks.genre, filters.genre));
    }
    if (filters.tag) {
      conditions.push(sql`exists (
        select 1
        from ${trackTags}
        inner join ${tags} on ${tags.id} = ${trackTags.tagId}
        where ${trackTags.trackId} = ${tracks.id}
          and ${tags.name} = ${filters.tag}
      )`);
    }
    if (filters.composition) {
      conditions.push(eq(tracks.compositionType, filters.composition));
    }
    if (filters.mode) {
      conditions.push(eq(tracks.generationMode, filters.mode));
    }
    if (filters.referenceId) {
      conditions.push(eq(tracks.referenceId, filters.referenceId));
    }
    if (filters.minDuration !== undefined) {
      conditions.push(gte(tracks.durationSeconds, filters.minDuration));
    }
    if (filters.maxDuration !== undefined) {
      conditions.push(lte(tracks.durationSeconds, filters.maxDuration));
    }
    if (filters.createdAfter !== undefined) {
      conditions.push(gte(tracks.createdAt, filters.createdAfter));
    }
    if (filters.createdBefore !== undefined) {
      conditions.push(lte(tracks.createdAt, filters.createdBefore));
    }

    if (filters.cursor) {
      const cursor = this.database
        .select()
        .from(tracks)
        .where(eq(tracks.id, filters.cursor))
        .get();

      if (!cursor) {
        conditions.push(sql`0`);
      } else if (filters.sort === "newest") {
        conditions.push(
          sql`(${lt(tracks.createdAt, cursor.createdAt)} or (${eq(tracks.createdAt, cursor.createdAt)} and ${lt(tracks.id, cursor.id)}))`,
        );
      } else if (filters.sort === "oldest") {
        conditions.push(
          sql`(${gt(tracks.createdAt, cursor.createdAt)} or (${eq(tracks.createdAt, cursor.createdAt)} and ${gt(tracks.id, cursor.id)}))`,
        );
      } else if (filters.sort === "title") {
        conditions.push(
          sql`(${gt(tracks.title, cursor.title)} or (${eq(tracks.title, cursor.title)} and ${gt(tracks.id, cursor.id)}))`,
        );
      } else if (filters.sort === "duration") {
        conditions.push(
          sql`(${gt(tracks.durationSeconds, cursor.durationSeconds)} or (${eq(tracks.durationSeconds, cursor.durationSeconds)} and ${gt(tracks.id, cursor.id)}))`,
        );
      } else if (cursor.lastPlayedAt === null) {
        conditions.push(
          sql`${isNull(tracks.lastPlayedAt)} and (${lt(tracks.createdAt, cursor.createdAt)} or (${eq(tracks.createdAt, cursor.createdAt)} and ${lt(tracks.id, cursor.id)}))`,
        );
      } else {
        conditions.push(
          sql`(${lt(tracks.lastPlayedAt, cursor.lastPlayedAt)} or ${isNull(tracks.lastPlayedAt)} or (${eq(tracks.lastPlayedAt, cursor.lastPlayedAt)} and (${lt(tracks.createdAt, cursor.createdAt)} or (${eq(tracks.createdAt, cursor.createdAt)} and ${lt(tracks.id, cursor.id)}))))`,
        );
      }
    }

    const order = {
      newest: [desc(tracks.createdAt), desc(tracks.id)],
      oldest: [asc(tracks.createdAt), asc(tracks.id)],
      title: [asc(tracks.title), asc(tracks.id)],
      duration: [asc(tracks.durationSeconds), asc(tracks.id)],
      recently_played: [
        desc(tracks.lastPlayedAt),
        desc(tracks.createdAt),
        desc(tracks.id),
      ],
    }[filters.sort];

    const rows = this.database
      .select()
      .from(tracks)
      .where(and(...conditions))
      .orderBy(...order)
      .limit(filters.limit + 1)
      .all();
    const hasMore = rows.length > filters.limit;
    const pageRows = hasMore ? rows.slice(0, filters.limit) : rows;
    const items = pageRows.map(toTrack);
    const last = pageRows.at(-1);

    return {
      items,
      ...(hasMore && last ? { nextCursor: last.id } : {}),
    };
  }

  get(id: string, includeTrashed = false): Track | undefined {
    const row = this.database
      .select()
      .from(tracks)
      .where(
        includeTrashed
          ? eq(tracks.id, id)
          : and(eq(tracks.id, id), isNull(tracks.trashedAt)),
      )
      .get();

    return row ? toTrack(row) : undefined;
  }

  getMedia(
    id: string,
  ): { track: Track; wavPath: string; mp3Path: string } | undefined {
    const row = this.database
      .select()
      .from(tracks)
      .where(and(eq(tracks.id, id), isNull(tracks.trashedAt)))
      .get();

    return row
      ? { track: toTrack(row), wavPath: row.wavPath, mp3Path: row.mp3Path }
      : undefined;
  }

  completeGeneration(input: FinalizedTrackInput): Track {
    return this.database.transaction((transaction) => {
      const job = transaction
        .select()
        .from(generationJobs)
        .where(eq(generationJobs.id, input.jobId))
        .get();
      if (!job) {
        throw new DomainError("JOB_NOT_FOUND", "Generation job not found.");
      }
      transitionJob(job.status, "completed");

      const row = transaction
        .insert(tracks)
        .values({
          id: input.id,
          jobId: input.jobId,
          title: input.title,
          wavPath: input.wavPath,
          mp3Path: input.mp3Path,
          durationSeconds: input.durationSeconds,
          genre: input.genre ?? null,
          bpm: input.bpm ?? null,
          key: input.key ?? null,
          timeSignature: input.timeSignature ?? null,
          compositionType: input.compositionType,
          generationMode: input.generationMode,
          referenceId: input.referenceId ?? null,
          seed: input.seed ?? null,
          engineId: input.engineId,
          modelId: input.modelId,
          parametersJson: JSON.stringify(input.parameters),
          waveformPeaksJson: JSON.stringify(input.waveformPeaks),
          createdAt: input.createdAt,
        })
        .returning()
        .get();
      const track = toTrack(row);
      const now = Date.now();
      const completed = transaction
        .update(generationJobs)
        .set({ status: "completed", stage: "completed", finishedAt: now })
        .where(
          and(
            eq(generationJobs.id, input.jobId),
            eq(generationJobs.status, job.status),
          ),
        )
        .returning({ id: generationJobs.id })
        .get();
      if (!completed) {
        throw new DomainError(
          "JOB_STATE_CONFLICT",
          "The generation changed state before this operation completed.",
        );
      }

      transaction
        .update(messages)
        .set({ status: "complete", updatedAt: now })
        .where(eq(messages.id, job.assistantMessageId))
        .run();

      const previous = transaction
        .select({ sequence: max(generationEvents.sequence) })
        .from(generationEvents)
        .where(eq(generationEvents.conversationId, job.conversationId))
        .get();
      const sequence = previous?.sequence ?? 0;
      transaction
        .insert(generationEvents)
        .values([
          {
            id: Bun.randomUUIDv7(),
            conversationId: job.conversationId,
            jobId: job.id,
            sequence: sequence + 1,
            type: "track.created",
            payloadJson: JSON.stringify({ jobId: job.id, track }),
            createdAt: now,
          },
          {
            id: Bun.randomUUIDv7(),
            conversationId: job.conversationId,
            jobId: job.id,
            sequence: sequence + 2,
            type: "job.completed",
            payloadJson: JSON.stringify({ jobId: job.id }),
            createdAt: now,
          },
        ])
        .run();

      return track;
    });
  }

  getDetail(id: string): TrackDetail | undefined {
    const result = this.database
      .select({ track: tracks, job: generationJobs })
      .from(tracks)
      .innerJoin(generationJobs, eq(tracks.jobId, generationJobs.id))
      .where(and(eq(tracks.id, id), isNull(tracks.trashedAt)))
      .get();

    if (!result) {
      return undefined;
    }

    const track = toTrack(result.track);
    const reference: Reference | undefined = result.track.referenceId
      ? new ReferenceRepository(this.database).getPublic(result.track.referenceId)
      : undefined;
    const parameters = JSON.parse(result.job.requestJson) as GenerationRequest;
    const error =
      result.job.errorCode && result.job.errorMessage
        ? {
            code: result.job.errorCode,
            message: result.job.errorMessage,
            ...(result.job.errorAction
              ? { action: result.job.errorAction }
              : {}),
            ...(result.job.errorDiagnosticId
              ? { diagnosticId: result.job.errorDiagnosticId }
              : {}),
          }
        : undefined;
    const generatedAt = result.job.finishedAt ?? result.track.createdAt;
    const generationElapsedSeconds =
      result.job.startedAt === null || result.job.finishedAt === null
        ? undefined
        : Math.max((result.job.finishedAt - result.job.startedAt) / 1_000, 0);

    return {
      ...track,
      conversationId: result.job.conversationId,
      prompt: parameters.prompt,
      parameters,
      ...(reference ? { reference } : {}),
      attempts: [
        {
          jobId: result.job.id,
          status: result.job.status,
          ...(error ? { error } : {}),
          createdAt: result.job.createdAt,
        },
      ],
      files: {
        wavBytes: Bun.file(result.track.wavPath).size,
        mp3Bytes: Bun.file(result.track.mp3Path).size,
      },
      generatedAt,
      ...(result.job.startedAt === null
        ? {}
        : { generationStartedAt: result.job.startedAt }),
      ...(generationElapsedSeconds === undefined
        ? {}
        : { generationElapsedSeconds }),
      ...(result.track.lastPlayedAt === null
        ? {}
        : { lastPlayedAt: result.track.lastPlayedAt }),
    };
  }

  update(id: string, patch: TrackPatch): Track | undefined {
    if (!this.get(id)) {
      return undefined;
    }

    const { tags: nextTags, ...trackPatch } = patch;

    this.database.transaction((transaction) => {
      if (Object.keys(trackPatch).length > 0) {
        transaction
          .update(tracks)
          .set(trackPatch)
          .where(and(eq(tracks.id, id), isNull(tracks.trashedAt)))
          .run();
      }

      if (nextTags !== undefined) {
        transaction.delete(trackTags).where(eq(trackTags.trackId, id)).run();

        for (const name of new Set(nextTags.map((tag) => tag.trim()))) {
          const existing = transaction
            .select({ id: tags.id })
            .from(tags)
            .where(eq(tags.name, name))
            .get();
          const tagId = existing?.id ?? Bun.randomUUIDv7();

          if (!existing) {
            transaction
              .insert(tags)
              .values({ id: tagId, name, createdAt: Date.now() })
              .run();
          }
          transaction
            .insert(trackTags)
            .values({ trackId: id, tagId })
            .onConflictDoNothing()
            .run();
        }
      }
    });

    return this.get(id);
  }

  trash(id: string): boolean {
    return (
      this.database
        .update(tracks)
        .set({
          trashedAt: Date.now(),
          deletionStatus: null,
          deletionDiagnosticId: null,
        })
        .where(and(eq(tracks.id, id), isNull(tracks.trashedAt)))
        .returning({ id: tracks.id })
        .get() !== undefined
    );
  }

  restore(id: string): Track | undefined {
    this.database
      .update(tracks)
      .set({ trashedAt: null })
      .where(
        and(
          eq(tracks.id, id),
          isNotNull(tracks.trashedAt),
          isNull(tracks.deletionStatus),
        ),
      )
      .run();

    return this.get(id);
  }

  trashedIds(): string[] {
    return this.database
      .select({ id: tracks.id })
      .from(tracks)
      .where(isNotNull(tracks.trashedAt))
      .all()
      .map(({ id }) => id);
  }

  trashedMedia(): TrackDeletionRecord[] {
    return this.database
      .select({ id: tracks.id, wavPath: tracks.wavPath, mp3Path: tracks.mp3Path })
      .from(tracks)
      .where(isNotNull(tracks.trashedAt))
      .all();
  }

  markDeleting(ids: string[]): MarkTracksDeletingResult {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return { records: [], skippedTrackIds: [] };
    }

    return this.database.transaction((transaction) => {
      const candidates = transaction
        .select({ id: tracks.id, wavPath: tracks.wavPath, mp3Path: tracks.mp3Path })
        .from(tracks)
        .where(
          and(
            inArray(tracks.id, uniqueIds),
            isNotNull(tracks.trashedAt),
            or(
              isNull(tracks.deletionStatus),
              eq(tracks.deletionStatus, "deletion_failed"),
            ),
          ),
        )
        .all();
      const candidateIds = candidates.map(({ id }) => id);

      if (candidateIds.length > 0) {
        transaction
          .update(tracks)
          .set({ deletionStatus: "deleting", deletionDiagnosticId: null })
          .where(inArray(tracks.id, candidateIds))
          .run();
      }

      const selected = new Set(candidateIds);
      return {
        records: candidates,
        skippedTrackIds: uniqueIds.filter((id) => !selected.has(id)),
      };
    });
  }

  resetDeleting(ids: string[]): void {
    if (ids.length === 0) return;
    this.database
      .update(tracks)
      .set({ deletionStatus: null, deletionDiagnosticId: null })
      .where(
        and(
          inArray(tracks.id, ids),
          eq(tracks.deletionStatus, "deleting"),
        ),
      )
      .run();
  }

  markDeletionFailed(id: string, diagnosticId: string): void {
    this.database
      .update(tracks)
      .set({
        deletionStatus: "deletion_failed",
        deletionDiagnosticId: diagnosticId,
      })
      .where(
        and(eq(tracks.id, id), eq(tracks.deletionStatus, "deleting")),
      )
      .run();
  }

  deletePermanently(id: string): boolean {
    return (
      this.database
        .delete(tracks)
        .where(
          and(
            eq(tracks.id, id),
            isNotNull(tracks.trashedAt),
            eq(tracks.deletionStatus, "deleting"),
          ),
        )
        .returning({ id: tracks.id })
        .get() !== undefined
    );
  }
}
