import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Track } from "@music-creator/domain";
import { createDatabase, migrateDatabase } from "@music-creator/database";
import { createApp } from "../src/app";
import { ManagedPaths } from "../src/features/media/managed-paths";
import { seedTrack } from "./fixtures";

let sqlite: Database;
let database: ReturnType<typeof createDatabase>;
let app: ReturnType<typeof createApp>;
let dataDirectory: string;
let paths: ManagedPaths;

beforeEach(() => {
  sqlite = new Database(":memory:");
  database = createDatabase(sqlite);
  migrateDatabase(database);
  dataDirectory = mkdtempSync(join(tmpdir(), "music-creator-resources-"));
  paths = new ManagedPaths(dataDirectory);
  app = createApp({ database, paths });
});

afterEach(() => {
  sqlite.close();
  rmSync(dataDirectory, { recursive: true, force: true });
});

describe("resource API", () => {
  it("creates, lists, loads, and archives a conversation", async () => {
    const created = await app.request("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Midnight drive" }),
    });
    expect(created.status).toBe(201);
    const conversation = (await created.json()) as { id: string };

    expect(await (await app.request("/api/conversations")).json()).toMatchObject({
      items: [{ id: conversation.id, title: "Midnight drive" }],
    });
    expect(
      await (
        await app.request(`/api/conversations/${conversation.id}`)
      ).json(),
    ).toMatchObject({ id: conversation.id, messages: [], tracks: [] });
    expect(
      (
        await app.request(`/api/conversations/${conversation.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
  });

  it("filters, edits, trashes, and restores catalogue tracks", async () => {
    const track = seedTrack(database, {
      title: "Silver Static",
      genre: "UK garage",
      generationMode: "inspired",
    });
    const list = await app.request(
      "/api/tracks?search=silver&mode=inspired&sort=title",
    );
    expect(await list.json()).toMatchObject({ items: [{ id: track.id }] });

    const detail = await app.request(`/api/tracks/${track.id}`);
    expect(await detail.json()).toMatchObject({
      id: track.id,
      generationMode: "inspired",
      prompt: "Nocturnal UK garage with clipped drums",
      modelId: "test-model",
      seed: 4_242,
      reference: { originalName: "reference.wav" },
      generationElapsedSeconds: 4,
      generatedAt: track.createdAt,
    });

    const updated = await app.request(`/api/tracks/${track.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isFavourite: true, tags: ["night drive"] }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      id: track.id,
      isFavourite: true,
    });

    expect(
      (
        await app.request(`/api/tracks/${track.id}`, { method: "DELETE" })
      ).status,
    ).toBe(204);
    expect(
      (
        await app.request(`/api/tracks/${track.id}/restore`, { method: "POST" })
      ).status,
    ).toBe(200);
  });

  it("permanently deletes only tracks that are already in trash", async () => {
    const track = await seedTrack({
      database,
      paths,
      title: "Disposable master",
    });
    const trackDirectory = paths.trackDirectory(track.id);

    expect(
      (
        await app.request(`/api/tracks/${track.id}/permanent`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(404);

    await app.request(`/api/tracks/${track.id}`, { method: "DELETE" });
    expect(
      (
        await app.request(`/api/tracks/${track.id}/permanent`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    expect(existsSync(trackDirectory)).toBe(false);
    expect(
      (
        await app.request(`/api/tracks/${track.id}/restore`, { method: "POST" })
      ).status,
    ).toBe(404);
  });

  it("continues a catalogue query from the returned cursor", async () => {
    seedTrack(database, { title: "Aerial" });
    seedTrack(database, { title: "Bloom" });
    seedTrack(database, { title: "Cinder" });

    const first = (await (
      await app.request("/api/tracks?sort=title&limit=1")
    ).json()) as { items: Track[]; nextCursor?: string };
    expect(first.items.map((track) => track.title)).toEqual(["Aerial"]);
    expect(first.nextCursor).toBe(first.items[0]?.id);

    const second = (await (
      await app.request(
        `/api/tracks?sort=title&limit=1&cursor=${first.nextCursor}`,
      )
    ).json()) as { items: Track[]; nextCursor?: string };
    expect(second.items.map((track) => track.title)).toEqual(["Bloom"]);
  });

  it("returns actionable validation errors", async () => {
    const response = await app.request("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "" }),
    });

    expect(response.status).toBe(400);
  });
});
