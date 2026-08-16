import type { GenerationRequest, Track } from "@music-creator/domain";
import {
  conversations,
  generationJobs,
  messages,
  references,
  tracks,
  type AppDatabase,
} from "@music-creator/database";

export function seedTrack(
  database: AppDatabase,
  overrides: Partial<{
    title: string;
    genre: string;
    generationMode: GenerationRequest["mode"];
  }> = {},
): Track {
  const now = Date.now();
  const conversationId = Bun.randomUUIDv7();
  const assistantMessageId = Bun.randomUUIDv7();
  const jobId = Bun.randomUUIDv7();
  const trackId = Bun.randomUUIDv7();
  const generationMode = overrides.generationMode ?? "create";
  const referenceId = Bun.randomUUIDv7();
  const request: GenerationRequest = {
    conversationId,
    prompt: "Nocturnal UK garage with clipped drums",
    mode: generationMode,
    composition: "instrumental",
    durationSeconds: 180,
    quality: "high",
    ...(generationMode === "create"
      ? {}
      : { referenceId }),
  };
  const track: Track = {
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
    engineId: "fake",
    modelId: "test-model",
    waveformPeaks: [0.1, 0.4, 0.8, 0.3],
    isFavourite: false,
    playCount: 0,
    createdAt: now,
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
        createdAt: now,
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
          sha256: "fixture-sha256",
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
        wavPath: `/tmp/${track.id}.wav`,
        mp3Path: `/tmp/${track.id}.mp3`,
        durationSeconds: track.durationSeconds,
        genre: track.genre,
        compositionType: track.compositionType,
        generationMode: track.generationMode,
        referenceId: track.referenceId,
        engineId: track.engineId,
        modelId: track.modelId,
        parametersJson: JSON.stringify(request),
        waveformPeaksJson: JSON.stringify(track.waveformPeaks),
        isFavourite: false,
        playCount: 0,
        createdAt: now,
      })
      .run();
  });

  return track;
}
