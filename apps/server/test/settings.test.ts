import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@music-creator/database";
import { createApp } from "../src/app";
import { ManagedPaths } from "../src/features/media/managed-paths";

let sqlite: Database;
let dataDirectory: string;
let paths: ManagedPaths;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  sqlite = new Database(":memory:");
  const database = createDatabase(sqlite);
  migrateDatabase(database);
  dataDirectory = mkdtempSync(join(tmpdir(), "music-creator-settings-"));
  paths = new ManagedPaths(dataDirectory);
  app = createApp({ database, paths });

  mkdirSync(paths.logsDirectory(), { recursive: true });
  mkdirSync(paths.stagingRoot(), { recursive: true });
  writeFileSync(paths.logFile("runtime.log"), Buffer.alloc(1024));
  writeFileSync(join(paths.stagingRoot(), "unfinished.wav"), Buffer.alloc(2048));
});

afterEach(() => {
  sqlite.close();
  rmSync(dataDirectory, { recursive: true, force: true });
});

describe("settings storage API", () => {
  it("reports managed paths and category sizes without exposing unrelated files", async () => {
    const response = await app.request("/api/settings/storage");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      dataDirectory,
      logsDirectory: paths.logsDirectory(),
      logsBytes: 1024,
      temporaryBytes: 2048,
    });
  });

  it("cleans only explicitly selected categories", async () => {
    const response = await app.request("/api/settings/storage/cleanup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ categories: ["logs"] }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      logsBytes: 0,
      temporaryBytes: 2048,
    });
  });

  it("rejects an empty or unknown cleanup category list", async () => {
    for (const categories of [[], ["models"]]) {
      const response = await app.request("/api/settings/storage/cleanup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ categories }),
      });
      expect(response.status).toBe(400);
    }
  });
});
