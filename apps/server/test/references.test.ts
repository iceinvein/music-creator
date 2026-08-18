import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  ReferenceRepository,
  createDatabase,
  migrateDatabase,
  type AppDatabase,
} from "@music-creator/database";
import { testClient } from "hono/testing";
import type { MediaTools } from "../src/features/media/ffmpeg";
import { ManagedPaths } from "../src/features/media/managed-paths";
import { createApp } from "../src/app";

let sqlite: Database;
let database: AppDatabase;
let root: string;
let normalisationCount: number;

function fakeMediaTools(): MediaTools {
  return {
    async probeAudio(path) {
      if (Bun.file(path).size === 0) {
        throw new Error("INVALID_AUDIO");
      }
      return {
        codecName: "pcm_s16le",
        formatName: "wav",
        sampleRate: 48_000,
        channels: 2,
        durationSeconds: 1.25,
      };
    },
    async normaliseReference(input, output) {
      normalisationCount += 1;
      await Bun.write(output, Bun.file(input));
    },
    async createAnalysisExcerpt(input, output) {
      await Bun.write(output, Bun.file(input));
    },
    async encodeMp3() {},
    async extractWaveformPeaks() {
      return [];
    },
  };
}

function createTestApp() {
  return createApp({
    database,
    paths: new ManagedPaths(root),
    media: fakeMediaTools(),
  });
}

async function upload(file: File) {
  return testClient(createTestApp()).api.references.$post({
    form: { file },
  });
}

async function uploadWithoutFile() {
  return createTestApp().request("/api/references", {
    method: "POST",
    body: new FormData(),
  });
}

beforeEach(() => {
  sqlite = new Database(":memory:");
  database = createDatabase(sqlite);
  migrateDatabase(database);
  root = mkdtempSync(join(tmpdir(), "music-creator-references-"));
  normalisationCount = 0;
});

afterEach(() => {
  sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

describe("reference API", () => {
  it("stores original and normalised audio while returning public metadata", async () => {
    const response = await upload(
      new File(["RIFF fixture audio"], "night-drive.wav", {
        type: "audio/wav",
      }),
    );

    expect(response.status).toBe(201);
    const reference = (await response.json()) as { id: string };
    expect(reference).toMatchObject({
      originalName: "night-drive.wav",
      mimeType: "audio/wav",
      durationSeconds: 1.25,
    });
    expect(reference).not.toHaveProperty("originalPath");
    expect(reference).not.toHaveProperty("normalisedPath");

    const stored = new ReferenceRepository(database).get(reference.id);
    expect(stored).toBeDefined();
    expect(await Bun.file(stored?.originalPath ?? "").exists()).toBe(true);
    expect(await Bun.file(stored?.normalisedPath ?? "").exists()).toBe(true);
  });

  it("deduplicates physical files while creating distinct attachments", async () => {
    const contents = "RIFF identical fixture audio";
    const firstResponse = await upload(
      new File([contents], "first.wav", { type: "audio/wav" }),
    );
    const secondResponse = await upload(
      new File([contents], "second.wav", { type: "audio/wav" }),
    );
    const first = (await firstResponse.json()) as { id: string };
    const second = (await secondResponse.json()) as { id: string };
    const repository = new ReferenceRepository(database);
    const firstRow = repository.get(first.id);
    const secondRow = repository.get(second.id);

    expect(second.id).not.toBe(first.id);
    expect(secondRow?.originalPath).toBe(firstRow?.originalPath);
    expect(secondRow?.normalisedPath).toBe(firstRow?.normalisedPath);
    expect(normalisationCount).toBe(1);
  });

  it("rejects missing, unsupported, and empty uploads", async () => {
    expect((await uploadWithoutFile()).status).toBe(400);
    expect(
      (
        await upload(
          new File(["not audio"], "notes.txt", { type: "text/plain" }),
        )
      ).status,
    ).toBe(415);
    expect(
      (await upload(new File([], "empty.wav", { type: "audio/wav" }))).status,
    ).toBe(422);
  });

  it("loads a stored reference without exposing managed paths", async () => {
    const created = (await (
      await upload(
        new File(["RIFF fixture audio"], "sample.wav", {
          type: "audio/wav",
        }),
      )
    ).json()) as { id: string };

    const response = await createTestApp().request(
      `/api/references/${created.id}`,
    );
    expect(response.status).toBe(200);
    const reference = await response.json();
    expect(reference).toMatchObject({
      id: created.id,
      originalName: "sample.wav",
    });
    expect(reference).not.toHaveProperty("originalPath");
  });
});
