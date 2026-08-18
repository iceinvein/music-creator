import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import {
  AnalysisRepository,
  ConversationRepository,
  JobRepository,
  ReferenceRepository,
  createDatabase,
  migrateDatabase,
} from "@music-creator/database";
import { createApp } from "../src/app";
import { FakeMusicEngine } from "../src/engine/fake-engine";
import type { AudioAnalysisEngine } from "../src/engine/music-engine";
import { AnalysisService } from "../src/features/analyses/service";
import { JobRunner } from "../src/features/generations/job-runner";
import type { MediaTools } from "../src/features/media/ffmpeg";
import { ManagedPaths } from "../src/features/media/managed-paths";
import { EventNotifier } from "../src/runtime/event-notifier";

const databases: Database[] = [];
const temporaryDirectories: string[] = [];

async function testContext(durationSeconds = 30) {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  const database = createDatabase(sqlite);
  migrateDatabase(database);
  const root = mkdtempSync(join(tmpdir(), "music-creator-analyses-"));
  temporaryDirectories.push(root);
  const paths = new ManagedPaths(root);
  const conversation = new ConversationRepository(database).create({
    title: "Describe a track",
  });
  const normalisedPath = paths.referenceNormalised("analysis-fixture");
  const originalPath = paths.referenceOriginal("analysis-fixture", "wav");
  mkdirSync(dirname(normalisedPath), { recursive: true });
  mkdirSync(dirname(originalPath), { recursive: true });
  await Bun.write(normalisedPath, "normalised audio fixture");
  await Bun.write(originalPath, "original audio fixture");
  const reference = new ReferenceRepository(database).create({
    originalName: "warm-groove.wav",
    mimeType: "audio/wav",
    sha256: "analysis-fixture",
    durationSeconds,
    originalPath,
    normalisedPath,
  });
  const engine = new FakeMusicEngine({
    outputDirectory: paths.engineOutputDirectory("fake"),
    pollsBeforeCompletion: 1,
  });
  const notifier = new EventNotifier();
  return { database, paths, conversation, reference, engine, notifier };
}

function fakeMedia(
  excerpts: Array<{ startSeconds: number; durationSeconds: number }>,
): MediaTools {
  return {
    async probeAudio() {
      return {
        codecName: "pcm_s16le",
        formatName: "wav",
        sampleRate: 48_000,
        channels: 2,
        durationSeconds: 30,
      };
    },
    async normaliseReference(input, output) {
      await Bun.write(output, Bun.file(input));
    },
    async createAnalysisExcerpt(input, output, startSeconds, durationSeconds) {
      excerpts.push({ startSeconds, durationSeconds });
      await Bun.write(output, Bun.file(input));
    },
    async encodeMp3() {},
    async extractWaveformPeaks() {
      return [];
    },
  };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("audio analysis", () => {
  it("queues an attached reference through the Hono RPC route", async () => {
    const context = await testContext();
    const app = createApp({
      database: context.database,
      paths: context.paths,
      engine: context.engine,
      eventNotifier: context.notifier,
    });
    const response = await app.request("/api/analyses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        conversationId: context.conversation.id,
        referenceId: context.reference.id,
        question: "Describe this track",
      }),
    });

    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({
      job: {
        kind: "analysis",
        status: "queued",
        userMessageId: expect.any(String),
        reference: { originalName: "warm-groove.wav" },
      },
      userMessage: { content: "Describe this track" },
      assistantMessage: { status: "streaming" },
    });
    expect(new AnalysisRepository(context.database).countByStatus("queued")).toBe(
      1,
    );
    expect(new JobRepository(context.database).countByStatus("queued")).toBe(0);
  });

  it("completes in the same event stream with a structured result", async () => {
    const context = await testContext();
    const service = new AnalysisService({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
    });
    const created = service.enqueue({
      conversationId: context.conversation.id,
      referenceId: context.reference.id,
    });
    const runner = new JobRunner({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
      paths: context.paths,
      media: fakeMedia([]),
      pollIntervalMs: 0,
    });

    await expect(runner.runNext()).resolves.toBe(true);
    expect(service.get(created.job.id)).toMatchObject({
      kind: "analysis",
      status: "completed",
      analysis: {
        bpm: 118,
        key: "A minor",
        durationSeconds: 30,
        genres: ["electronic", "downtempo"],
      },
    });
    expect(
      new ConversationRepository(context.database).get(context.conversation.id)
        ?.messages.at(-1)?.content,
    ).toContain("118 BPM · A minor · 4/4 · electronic, downtempo");
    expect(
      new JobRepository(context.database)
        .listEventsAfter(context.conversation.id, 0)
        .map(({ type }) => type),
    ).toEqual([
      "message.created",
      "job.queued",
      "job.stage_changed",
      "job.stage_changed",
      "job.stage_changed",
      "job.progress",
      "job.stage_changed",
      "job.stage_changed",
      "job.completed",
    ]);
  });

  it("bounds long-file model work to a middle 60-second excerpt", async () => {
    const context = await testContext(125);
    const service = new AnalysisService({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
    });
    const created = service.enqueue({
      conversationId: context.conversation.id,
      referenceId: context.reference.id,
    });
    const excerpts: Array<{ startSeconds: number; durationSeconds: number }> = [];
    const runner = new JobRunner({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
      paths: context.paths,
      media: fakeMedia(excerpts),
      pollIntervalMs: 0,
    });

    await runner.runNext();

    expect(excerpts).toEqual([{ startSeconds: 32.5, durationSeconds: 60 }]);
    expect(service.get(created.job.id).analysis?.durationSeconds).toBe(125);
  });

  it("keeps a long-file excerpt until the analysis worker completes", async () => {
    const context = await testContext(125);
    const service = new AnalysisService({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
    });
    service.enqueue({
      conversationId: context.conversation.id,
      referenceId: context.reference.id,
    });
    let submittedPath = "";
    let existedWhileAnalysing = false;
    const analysisEngine: AudioAnalysisEngine = {
      async analyse({ sourcePath }) {
        submittedPath = sourcePath;
        return { engineJobId: "semantic-job" };
      },
      async analysisStatus() {
        existedWhileAnalysing = await Bun.file(submittedPath).exists();
        return {
          state: "completed",
          result: {
            caption: "A dark industrial metal track.",
            genres: ["industrial metal"],
            durationSeconds: 60,
            bpm: 107,
            key: "E minor",
          },
        };
      },
      async cancel() {
        return "cancelled";
      },
    };
    const runner = new JobRunner({
      database: context.database,
      engine: context.engine,
      analysisEngine,
      notifier: context.notifier,
      paths: context.paths,
      media: fakeMedia([]),
      pollIntervalMs: 0,
    });

    await runner.runNext();

    expect(existedWhileAnalysing).toBe(true);
    expect(await Bun.file(submittedPath).exists()).toBe(false);
  });

  it("does not start the generation engine for audio description", async () => {
    const context = await testContext();
    context.engine.health = async () => ({ status: "unavailable" });
    const service = new AnalysisService({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
    });
    service.enqueue({
      conversationId: context.conversation.id,
      referenceId: context.reference.id,
    });
    let generationEngineStarts = 0;
    let generationEngineActivities = 0;
    const runner = new JobRunner({
      database: context.database,
      engine: context.engine,
      analysisEngine: context.engine,
      notifier: context.notifier,
      paths: context.paths,
      media: fakeMedia([]),
      pollIntervalMs: 0,
      ensureEngineReady: async () => {
        generationEngineStarts += 1;
        return { status: "ready" };
      },
      engineActivity: async (operation) => {
        generationEngineActivities += 1;
        return operation();
      },
    });

    await expect(runner.runNext()).resolves.toBe(true);
    expect(generationEngineStarts).toBe(0);
    expect(generationEngineActivities).toBe(0);
    expect(new AnalysisRepository(context.database).countByStatus("completed")).toBe(
      1,
    );
  });
});
