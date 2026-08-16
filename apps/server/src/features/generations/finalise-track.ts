import { copyFile, mkdir, rename, rm } from "node:fs/promises";
import {
  JobRepository,
  TrackRepository,
  type AppDatabase,
  type GenerationJob,
} from "@music-creator/database";
import { DomainError, type Track } from "@music-creator/domain";
import type { MediaTools } from "../media/ffmpeg";
import { ManagedPaths } from "../media/managed-paths";
import { ACE_STEP_MANIFEST } from "../models/manifest";
import type { GenerationCompletion } from "./job-runner";

export interface TrackFinalisationDependencies {
  database: AppDatabase;
  paths: ManagedPaths;
  media: MediaTools;
}

function trimmedString(value: unknown, maximumLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maximumLength
    ? trimmed
    : undefined;
}

function finiteInteger(value: unknown): number | undefined {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(number) ? Math.round(number) : undefined;
}

export function trackTitle(
  metadata: Record<string, unknown>,
  prompt: string,
): string {
  const engineTitle = trimmedString(metadata.title, 120);
  if (engineTitle) return engineTitle;

  const phrase = prompt
    .split(/[.!?;\n]+/)
    .map((part) => part.trim().replace(/\s+/g, " "))
    .find(Boolean);
  return phrase ? phrase.slice(0, 60).trim() : "Untitled track";
}

function metadataString(
  metadata: Record<string, unknown>,
  keys: string[],
  maximumLength: number,
): string | undefined {
  for (const key of keys) {
    const value = trimmedString(metadata[key], maximumLength);
    if (value) return value;
  }
  return undefined;
}

export async function finaliseTrack(
  dependencies: TrackFinalisationDependencies,
  job: GenerationJob,
  completion: GenerationCompletion,
): Promise<Track> {
  const source = dependencies.paths.assertManaged(completion.outputPath);
  const sourceFile = Bun.file(source);
  if (!(await sourceFile.exists()) || sourceFile.size === 0) {
    throw new DomainError(
      "ENGINE_OUTPUT_MISSING",
      "ACE-Step completed without a readable output file.",
    );
  }

  const trackId = Bun.randomUUIDv7();
  const stagingDirectory = dependencies.paths.stagingDirectory(job.id);
  const stagedMaster = dependencies.paths.stagingJobFile(job.id, "master.wav");
  const stagedPlayback = dependencies.paths.stagingJobFile(
    job.id,
    "playback.mp3",
  );
  const trackDirectory = dependencies.paths.trackDirectory(trackId);
  const master = dependencies.paths.trackMaster(trackId);
  const playback = dependencies.paths.trackPlayback(trackId);
  let finalDirectoryCreated = false;

  await rm(stagingDirectory, { recursive: true, force: true });
  await mkdir(stagingDirectory, { recursive: true });

  try {
    await copyFile(source, stagedMaster);
    const probe = await dependencies.media.probeAudio(stagedMaster);
    const [waveformPeaks] = await Promise.all([
      dependencies.media.extractWaveformPeaks(stagedMaster, 320),
      dependencies.media.encodeMp3(stagedMaster, stagedPlayback),
    ]);
    const stagedPlaybackFile = Bun.file(stagedPlayback);
    if (!(await stagedPlaybackFile.exists()) || stagedPlaybackFile.size === 0) {
      throw new DomainError(
        "MEDIA_COMMAND_FAILED",
        "The playback copy could not be created.",
      );
    }

    await mkdir(trackDirectory, { recursive: true });
    finalDirectoryCreated = true;
    await rename(stagedMaster, master);
    await rename(stagedPlayback, playback);

    new JobRepository(dependencies.database).transition(job.id, "cataloguing");
    const metadata = completion.metadata;
    const genre = metadataString(metadata, ["genre", "genres"], 100);
    const key =
      metadataString(metadata, ["key", "key_scale"], 30) ?? job.request.key;
    const timeSignature =
      metadataString(metadata, ["timeSignature", "time_signature"], 20) ??
      job.request.timeSignature;
    const metadataBpm = finiteInteger(metadata.bpm);
    const metadataSeed = finiteInteger(metadata.seed);
    const bpm = metadataBpm ?? job.request.bpm;
    const seed = metadataSeed ?? job.request.seed;

    return new TrackRepository(dependencies.database).completeGeneration({
      id: trackId,
      jobId: job.id,
      title: trackTitle(metadata, job.request.prompt),
      wavPath: master,
      mp3Path: playback,
      durationSeconds: probe.durationSeconds,
      ...(genre ? { genre } : {}),
      ...(bpm === undefined ? {} : { bpm }),
      ...(key ? { key } : {}),
      ...(timeSignature ? { timeSignature } : {}),
      compositionType: job.request.composition,
      generationMode: job.request.mode,
      ...(job.request.referenceId
        ? { referenceId: job.request.referenceId }
        : {}),
      ...(seed === undefined ? {} : { seed }),
      engineId:
        job.request.engineId ?? job.engineId ?? ACE_STEP_MANIFEST.engineId,
      modelId: job.request.modelId ?? ACE_STEP_MANIFEST.modelId,
      parameters: job.request,
      waveformPeaks,
      createdAt: Date.now(),
    });
  } catch (error) {
    if (finalDirectoryCreated) {
      await rm(trackDirectory, { recursive: true, force: true });
    }
    throw error;
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true });
  }
}
