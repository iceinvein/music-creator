import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import {
  ConversationRepository,
  JobRepository,
  TrackRepository,
  createDatabase,
  migrateDatabase,
} from "@music-creator/database";
import { createApp } from "../src/app";
import { FakeMusicEngine } from "../src/engine/fake-engine";
import {
  finaliseTrack,
  trackTitle,
} from "../src/features/generations/finalise-track";
import { createMediaTools, runProcess } from "../src/features/media/ffmpeg";
import { ManagedPaths } from "../src/features/media/managed-paths";

const databases: Database[] = [];
const temporaryDirectories: string[] = [];

function context() {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  const database = createDatabase(sqlite);
  migrateDatabase(database);
  const root = mkdtempSync(join(tmpdir(), "music-creator-finalise-"));
  temporaryDirectories.push(root);
  const paths = new ManagedPaths(root);
  const conversation = new ConversationRepository(database).create({
    title: "Finalisation",
  });
  const jobs = new JobRepository(database);
  const created = jobs.enqueue({
    conversationId: conversation.id,
    prompt: "Nocturnal pulse; with a long second phrase that is not the title",
    mode: "create",
    composition: "instrumental",
    durationSeconds: 10,
    quality: "draft",
    engineId: "ace-step",
    modelId: "acestep-v15-turbo",
  });
  jobs.transition(created.job.id, "loading_model");
  jobs.transition(created.job.id, "planning");
  jobs.transition(created.job.id, "generating");
  const job = jobs.transition(created.job.id, "encoding").job;
  return { database, paths, conversation, jobs, job };
}

async function sineWave(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  await runProcess({
    command: "ffmpeg",
    arguments: [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-ar",
      "48000",
      "-ac",
      "2",
      path,
    ],
  });
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("track finalisation", () => {
  it("stages WAV and MP3 files, extracts peaks, and completes the job", async () => {
    const test = context();
    const engineOutput = join(
      test.paths.engineOutputDirectory("ace-step"),
      "generated.wav",
    );
    await sineWave(engineOutput);

    const track = await finaliseTrack(
      {
        database: test.database,
        paths: test.paths,
        media: createMediaTools(),
      },
      test.job,
      {
        outputPath: engineOutput,
        metadata: { title: " ", genre: "ambient", bpm: 120 },
      },
    );

    expect(track).toMatchObject({
      title: "Nocturnal pulse",
      generationMode: "create",
      compositionType: "instrumental",
      durationSeconds: expect.any(Number),
      genre: "ambient",
      bpm: 120,
    });
    expect(track.waveformPeaks).toHaveLength(320);
    expect(await Bun.file(test.paths.trackMaster(track.id)).exists()).toBe(true);
    expect(await Bun.file(test.paths.trackPlayback(track.id)).exists()).toBe(true);
    expect(test.jobs.get(test.job.id)).toMatchObject({ status: "completed" });
    expect(
      test.jobs
        .listEventsAfter(test.conversation.id, 0)
        .slice(-3)
        .map(({ type }) => type),
    ).toEqual(["job.stage_changed", "track.created", "job.completed"]);
  });

  it("uses bounded engine titles and meaningful prompt fallbacks", () => {
    expect(trackTitle({ title: "  Violet Current  " }, "ignored")).toBe(
      "Violet Current",
    );
    expect(trackTitle({ title: "x".repeat(121) }, "  First phrase. Second"))
      .toBe("First phrase");
    expect(trackTitle({}, "   ")).toBe("Untitled track");
  });
});

describe("track media routes", () => {
  it("serves full, partial, suffix, and download responses", async () => {
    const test = context();
    const engineOutput = join(
      test.paths.engineOutputDirectory("ace-step"),
      "generated.wav",
    );
    await sineWave(engineOutput);
    const media = createMediaTools();
    const track = await finaliseTrack(
      { database: test.database, paths: test.paths, media },
      test.job,
      { outputPath: engineOutput, metadata: { title: "Range test" } },
    );
    const engine = new FakeMusicEngine({
      outputDirectory: test.paths.engineOutputDirectory("fake"),
    });
    const app = createApp({
      database: test.database,
      paths: test.paths,
      media,
      engine,
    });

    const full = await app.request(`/api/tracks/${track.id}/audio/mp3`);
    expect(full.status).toBe(200);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("content-type")).toContain("audio/mpeg");
    expect(full.headers.get("content-disposition")).toBeNull();
    expect((await full.arrayBuffer()).byteLength).toBeGreaterThan(100);

    const partial = await app.request(`/api/tracks/${track.id}/audio/mp3`, {
      headers: { Range: "bytes=0-99" },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get("accept-ranges")).toBe("bytes");
    expect(partial.headers.get("content-range")).toMatch(/^bytes 0-99\//);
    expect((await partial.arrayBuffer()).byteLength).toBe(100);

    const suffix = await app.request(`/api/tracks/${track.id}/audio/mp3`, {
      headers: { Range: "bytes=-32" },
    });
    expect(suffix.status).toBe(206);
    expect((await suffix.arrayBuffer()).byteLength).toBe(32);

    const download = await app.request(
      `/api/tracks/${track.id}/download/wav`,
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toContain("attachment");
  });

  it("rejects invalid ranges and hides trashed tracks", async () => {
    const test = context();
    const engineOutput = join(
      test.paths.engineOutputDirectory("ace-step"),
      "generated.wav",
    );
    await sineWave(engineOutput);
    const media = createMediaTools();
    const track = await finaliseTrack(
      { database: test.database, paths: test.paths, media },
      test.job,
      { outputPath: engineOutput, metadata: {} },
    );
    const app = createApp({ database: test.database, paths: test.paths, media });

    for (const range of ["bytes=999999-", "bytes=9-1", "bytes=0-1,4-5"]) {
      const response = await app.request(
        `/api/tracks/${track.id}/audio/wav`,
        { headers: { Range: range } },
      );
      expect(response.status).toBe(416);
      expect(response.headers.get("content-range")).toMatch(/^bytes \*\//);
    }

    new TrackRepository(test.database).trash(track.id);
    expect(
      (await app.request(`/api/tracks/${track.id}/audio/wav`)).status,
    ).toBe(404);
  });
});
