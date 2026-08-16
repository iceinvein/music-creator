import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createDatabase, migrateDatabase } from "@music-creator/database";
import { createApp } from "../src/app";
import { seedTrack } from "./fixtures";

let sqlite: Database;
let database: ReturnType<typeof createDatabase>;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  sqlite = new Database(":memory:");
  database = createDatabase(sqlite);
  migrateDatabase(database);
  app = createApp({ database });
});

afterEach(() => sqlite.close());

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

  it("returns actionable validation errors", async () => {
    const response = await app.request("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "" }),
    });

    expect(response.status).toBe(400);
  });
});
