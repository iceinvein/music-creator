import type { GenerationRequest, Track } from "@music-creator/domain";
import {
  conversations,
  generationJobs,
  messages,
  references,
  tracks,
  type AppDatabase,
} from "@music-creator/database";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ManagedPaths } from "../src/features/media/managed-paths";

interface LegacySeedTrackOverrides {
  title: string;
  genre: string;
  generationMode: GenerationRequest["mode"];
}

export interface SeedTrackInput extends Partial<LegacySeedTrackOverrides> {
  database: AppDatabase;
  paths: ManagedPaths;
  trashed?: boolean;
  wavPath?: string;
  mp3Path?: string;
  wavContents?: string | Uint8Array;
  mp3Contents?: string | Uint8Array;
}

export interface SeededTrack extends Track {
  wavPath: string;
  mp3Path: string;
}

interface SeedTrackRowOptions extends Partial<LegacySeedTrackOverrides> {
  id?: string;
  wavPath?: string;
  mp3Path?: string;
  trashed?: boolean;
}

function insertTrack(
  database: AppDatabase,
  overrides: SeedTrackRowOptions = {},
): SeededTrack {
  const now = Date.now();
  const conversationId = Bun.randomUUIDv7();
  const assistantMessageId = Bun.randomUUIDv7();
  const jobId = Bun.randomUUIDv7();
  const trackId = overrides.id ?? Bun.randomUUIDv7();
  const generationMode = overrides.generationMode ?? "create";
  const referenceId = Bun.randomUUIDv7();
  const wavPath = overrides.wavPath ?? `/tmp/${trackId}.wav`;
  const mp3Path = overrides.mp3Path ?? `/tmp/${trackId}.mp3`;
  const request: GenerationRequest = {
    conversationId,
    prompt: "Nocturnal UK garage with clipped drums",
    mode: generationMode,
    composition: "instrumental",
    durationSeconds: 180,
    quality: "high",
    ...(generationMode === "create" ? {} : { referenceId }),
  };
  const track: SeededTrack = {
    id: trackId,
    jobId,
    title: overrides.title ?? "Untitled track",
    durationSeconds: 180,
    ...(overrides.genre === undefined ? {} : { genre: overrides.genre }),
    compositionType: "instrumental",
    generationMode,
    ...(request.referenceId === undefined
      ? {}
      : { referenceId: request.referenceId }),
    seed: 4_242,
    engineId: "fake",
    modelId: "test-model",
    waveformPeaks: [0.1, 0.4, 0.8, 0.3],
    isFavourite: false,
    playCount: 0,
    createdAt: now,
    ...(overrides.trashed ? { trashedAt: now } : {}),
    wavPath,
    mp3Path,
  };

  database.transaction((transaction) => {
    transaction
      .insert(conversations)
      .values({
        id: conversationId,
        title: "Fixture conversation",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    transaction
      .insert(messages)
      .values({
        id: assistantMessageId,
        conversationId,
        role: "assistant",
        content: "Generation complete.",
        status: "complete",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    transaction
      .insert(generationJobs)
      .values({
        id: jobId,
        conversationId,
        assistantMessageId,
        status: "completed",
        stage: "completed",
        mode: generationMode,
        requestJson: JSON.stringify(request),
        engineId: "fake",
        createdAt: now - 5_000,
        startedAt: now - 4_000,
        finishedAt: now,
      })
      .run();
    if (request.referenceId !== undefined) {
      transaction
        .insert(references)
        .values({
          id: request.referenceId,
          originalName: "reference.wav",
          mimeType: "audio/wav",
          sha256: `fixture-${request.referenceId}`,
          durationSeconds: 180,
          originalPath: "/tmp/reference.wav",
          normalisedPath: "/tmp/reference-normalised.wav",
          createdAt: now,
        })
        .run();
    }
    transaction
      .insert(tracks)
      .values({
        id: track.id,
        jobId,
        title: track.title,
        wavPath,
        mp3Path,
        durationSeconds: track.durationSeconds,
        genre: track.genre,
        compositionType: track.compositionType,
        generationMode: track.generationMode,
        referenceId: track.referenceId,
        seed: track.seed,
        engineId: track.engineId,
        modelId: track.modelId,
        parametersJson: JSON.stringify(request),
        waveformPeaksJson: JSON.stringify(track.waveformPeaks),
        isFavourite: false,
        playCount: 0,
        createdAt: now,
        trashedAt: track.trashedAt,
      })
      .run();
  });

  return track;
}

async function seedManagedTrack(input: SeedTrackInput): Promise<SeededTrack> {
  const trackId = Bun.randomUUIDv7();
  const wavPath = resolve(
    input.wavPath ?? input.paths.trackMaster(trackId),
  );
  const mp3Path = resolve(
    input.mp3Path ?? input.paths.trackPlayback(trackId),
  );
  const track = insertTrack(input.database, {
    id: trackId,
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.genre === undefined ? {} : { genre: input.genre }),
    ...(input.generationMode === undefined
      ? {}
      : { generationMode: input.generationMode }),
    ...(input.trashed === undefined ? {} : { trashed: input.trashed }),
    wavPath,
    mp3Path,
  });

  for (const [path, contents] of [
    [wavPath, input.wavContents ?? "wav fixture"],
    [mp3Path, input.mp3Contents ?? "mp3 fixture"],
  ] as const) {
    try {
      input.paths.assertManaged(path);
    } catch {
      continue;
    }
    await mkdir(dirname(path), { recursive: true });
    await Bun.write(path, contents);
  }

  return track;
}

export function seedTrack(
  database: AppDatabase,
  overrides?: Partial<LegacySeedTrackOverrides>,
): Track;
export function seedTrack(input: SeedTrackInput): Promise<SeededTrack>;
export function seedTrack(
  databaseOrInput: AppDatabase | SeedTrackInput,
  overrides: Partial<LegacySeedTrackOverrides> = {},
): Track | Promise<SeededTrack> {
  if ("database" in databaseOrInput && "paths" in databaseOrInput) {
    return seedManagedTrack(databaseOrInput);
  }
  return insertTrack(databaseOrInput, overrides);
}

export function seedTrashedTrack(
  input: Omit<SeedTrackInput, "trashed">,
): Promise<SeededTrack> {
  return seedTrack({ ...input, trashed: true });
}
