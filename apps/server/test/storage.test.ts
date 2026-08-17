import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, rm, rmdir } from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDatabase,
  migrateDatabase,
  TrackRepository,
} from "@music-creator/database";
import { createApp } from "../src/app";
import { ManagedPaths } from "../src/features/media/managed-paths";
import {
  StorageService,
  type StorageFileSystem,
} from "../src/features/storage/cleanup";
import { seedTrack, seedTrashedTrack } from "./fixtures";

let sqlite: Database;
let database: ReturnType<typeof createDatabase>;
let dataDirectory: string;
let paths: ManagedPaths;
let storage: StorageService;

beforeEach(() => {
  sqlite = new Database(":memory:");
  database = createDatabase(sqlite);
  migrateDatabase(database);
  dataDirectory = mkdtempSync(join(tmpdir(), "music-creator-storage-"));
  paths = new ManagedPaths(dataDirectory);
  storage = new StorageService({ database, paths });
});

afterEach(() => {
  sqlite.close();
  rmSync(dataDirectory, { recursive: true, force: true });
});

describe("safe local storage", () => {
  it("deletes only trashed tracks selected by ID", async () => {
    const active = await seedTrack({ database, paths, trashed: false });
    const trashed = await seedTrack({ database, paths, trashed: true });

    const result = await storage.emptyTrash([trashed.id]);

    expect(result.deletedTrackIds).toEqual([trashed.id]);
    expect(result.skippedTrackIds).toEqual([]);
    expect(await Bun.file(active.wavPath).exists()).toBe(true);
    expect(await Bun.file(trashed.wavPath).exists()).toBe(false);
    expect(new TrackRepository(database).get(active.id)).toBeDefined();
  });

  it("refuses any resolved path outside the data root", async () => {
    const track = await seedTrashedTrack({
      database,
      paths,
      wavPath: "../../outside.wav",
    });

    await expect(storage.emptyTrash([track.id])).rejects.toMatchObject({
      code: "PATH_OUTSIDE_DATA_ROOT",
    });

    const retained = new TrackRepository(database).get(track.id, true);
    expect(retained?.id).toBe(track.id);
    expect(retained?.deletionStatus).toBeUndefined();
    expect(await Bun.file(track.mp3Path).exists()).toBe(true);
  });

  it("retains a diagnostic record after a partial filesystem failure", async () => {
    const track = await seedTrashedTrack({ database, paths });
    const failingFileSystem: StorageFileSystem = {
      async removeFile(path) {
        if (path === track.mp3Path) throw new Error("simulated I/O failure");
        await rm(path, { force: true });
      },
      async removeEmptyDirectory(path) {
        await rmdir(path);
      },
    };
    storage = new StorageService({ database, paths, fileSystem: failingFileSystem });

    const result = await storage.emptyTrash([track.id]);

    expect(result.deletedTrackIds).toEqual([]);
    expect(result.failures).toEqual([
      expect.objectContaining({
        trackId: track.id,
        code: "STORAGE_DELETE_FAILED",
        diagnosticId: expect.stringMatching(/^MC-[A-Z0-9]{8}$/),
      }),
    ]);
    expect(new TrackRepository(database).get(track.id, true)).toMatchObject({
      deletionStatus: "deletion_failed",
      deletionDiagnosticId: result.failures[0]?.diagnosticId,
    });
    expect(await Bun.file(track.wavPath).exists()).toBe(false);
    expect(await Bun.file(track.mp3Path).exists()).toBe(true);

    const retry = await new StorageService({ database, paths }).emptyTrash([
      track.id,
    ]);
    expect(retry.deletedTrackIds).toEqual([track.id]);
  });

  it("reports separate managed storage buckets", async () => {
    await mkdir(paths.runtimeRoot(), { recursive: true });
    await mkdir(paths.referencesRoot(), { recursive: true });
    await mkdir(paths.stagingRoot(), { recursive: true });
    await mkdir(paths.logsDirectory(), { recursive: true });
    await Bun.write(join(paths.runtimeRoot(), "model.bin"), Buffer.alloc(5));
    await Bun.write(join(paths.referencesRoot(), "reference.wav"), Buffer.alloc(7));
    await Bun.write(join(paths.stagingRoot(), "pending.wav"), Buffer.alloc(11));
    await Bun.write(paths.logFile("app.log"), Buffer.alloc(13));
    await seedTrack({
      database,
      paths,
      wavContents: Buffer.alloc(17),
      mp3Contents: Buffer.alloc(19),
    });
    await seedTrashedTrack({
      database,
      paths,
      wavContents: Buffer.alloc(23),
      mp3Contents: Buffer.alloc(29),
    });

    await expect(storage.summary()).resolves.toMatchObject({
      modelBytes: 5,
      referenceBytes: 7,
      trackBytes: 36,
      stagingBytes: 11,
      logsBytes: 13,
      trashBytes: 52,
    });
  });

  it("exposes ID-scoped cleanup through the storage API", async () => {
    const active = await seedTrack({ database, paths });
    const trashed = await seedTrashedTrack({ database, paths });
    const app = createApp({ database, paths });

    const summary = await app.request("/api/storage");
    expect(summary.status).toBe(200);
    expect(await summary.json()).toMatchObject({ trackBytes: 22, trashBytes: 22 });

    const response = await app.request("/api/storage/empty-trash", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [active.id, trashed.id] }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      deletedTrackIds: [trashed.id],
      skippedTrackIds: [active.id],
      failures: [],
    });
    expect(await Bun.file(active.wavPath).exists()).toBe(true);
  });
});
