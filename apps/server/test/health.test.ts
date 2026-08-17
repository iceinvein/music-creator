import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { createDatabase, migrateDatabase } from "@music-creator/database";
import { createApp } from "../src/app";
import { loadServerConfig } from "../src/config";

describe("server foundation", () => {
  it("returns a typed local health response", async () => {
    const sqlite = new Database(":memory:");
    const database = createDatabase(sqlite);
    migrateDatabase(database);
    const response = await createApp({ database }).request("/api/health");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      version: "0.1.0",
      database: "pending",
      engine: "not_configured",
    });
    sqlite.close();
  });

  it("binds only to loopback by default", () => {
    expect(loadServerConfig({})).toMatchObject({
      host: "127.0.0.1",
      port: 3001,
      dataDirectory: resolve(import.meta.dir, "../../..", "data"),
      gitCommand: "git",
      uvCommand: "uv",
      ffmpegCommand: "ffmpeg",
      ffprobeCommand: "ffprobe",
      engine: "ace-step",
    });
  });

  it("rejects invalid ports", () => {
    expect(() =>
      loadServerConfig({ MUSIC_CREATOR_PORT: "not-a-port" }),
    ).toThrow("MUSIC_CREATOR_PORT");
    expect(() => loadServerConfig({ MUSIC_CREATOR_PORT: "70000" })).toThrow(
      "MUSIC_CREATOR_PORT",
    );
  });

  it("accepts only known engine implementations", () => {
    expect(loadServerConfig({ MUSIC_CREATOR_ENGINE: "fake" }).engine).toBe(
      "fake",
    );
    expect(() => loadServerConfig({ MUSIC_CREATOR_ENGINE: "remote" })).toThrow(
      "MUSIC_CREATOR_ENGINE",
    );
  });
});
