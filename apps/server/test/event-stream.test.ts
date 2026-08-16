import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "bun:test";
import {
  ConversationRepository,
  JobRepository,
  createDatabase,
  migrateDatabase,
} from "@music-creator/database";
import { createApp } from "../src/app";
import { FakeMusicEngine } from "../src/engine/fake-engine";
import { GenerationService } from "../src/features/generations/service";
import { ManagedPaths } from "../src/features/media/managed-paths";
import { EventNotifier } from "../src/runtime/event-notifier";

const databases: Database[] = [];
const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("replays missed events, then emits heartbeats", async () => {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  const database = createDatabase(sqlite);
  migrateDatabase(database);
  const root = mkdtempSync(join(tmpdir(), "music-creator-events-"));
  temporaryDirectories.push(root);
  const paths = new ManagedPaths(root);
  const engine = new FakeMusicEngine({
    outputDirectory: paths.engineOutputDirectory("fake"),
  });
  const notifier = new EventNotifier();
  const conversation = new ConversationRepository(database).create({
    title: "Replay",
  });
  const service = new GenerationService({ database, engine, notifier });
  const created = service.enqueue({
    conversationId: conversation.id,
    prompt: "Replay these events",
    mode: "create",
    composition: "instrumental",
    durationSeconds: 30,
    quality: "draft",
  });
  new JobRepository(database).transition(created.job.id, "loading_model");
  const app = createApp({
    database,
    paths,
    engine,
    eventNotifier: notifier,
    eventHeartbeatMs: 5,
  });

  const response = await app.request(
    `/api/conversations/${conversation.id}/events`,
    { headers: { "Last-Event-ID": "1" } },
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/event-stream");

  const reader = response.body?.getReader();
  if (!reader) throw new Error("Expected an SSE response body.");
  const decoder = new TextDecoder();
  let body = "";
  for (let reads = 0; reads < 10 && !body.includes("event: heartbeat"); reads += 1) {
    const result = await Promise.race([
      reader.read(),
      Bun.sleep(1_000).then(() => {
        throw new Error("Timed out waiting for SSE data.");
      }),
    ]);
    if (result.done) break;
    body += decoder.decode(result.value, { stream: true });
  }
  await reader.cancel();

  expect(body).not.toContain("id: 1\n");
  expect(body).toContain("event: job.queued");
  expect(body).toContain("id: 2");
  expect(body).toContain("event: job.stage_changed");
  expect(body).toContain("id: 3");
  expect(body).toContain("event: heartbeat");
});

it("switches from replay to live database events", async () => {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  const database = createDatabase(sqlite);
  migrateDatabase(database);
  const root = mkdtempSync(join(tmpdir(), "music-creator-live-events-"));
  temporaryDirectories.push(root);
  const paths = new ManagedPaths(root);
  const engine = new FakeMusicEngine({
    outputDirectory: paths.engineOutputDirectory("fake"),
  });
  const notifier = new EventNotifier();
  const conversation = new ConversationRepository(database).create({
    title: "Live events",
  });
  const service = new GenerationService({ database, engine, notifier });
  const created = service.enqueue({
    conversationId: conversation.id,
    prompt: "Stream the next event",
    mode: "create",
    composition: "instrumental",
    durationSeconds: 30,
    quality: "draft",
  });
  const app = createApp({
    database,
    paths,
    engine,
    eventNotifier: notifier,
    eventHeartbeatMs: 1_000,
  });
  const response = await app.request(
    `/api/conversations/${conversation.id}/events`,
    { headers: { "Last-Event-ID": "2" } },
  );
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Expected an SSE response body.");

  new JobRepository(database).transition(created.job.id, "loading_model");
  notifier.notify(conversation.id);
  const result = await reader.read();
  await reader.cancel();
  const body = new TextDecoder().decode(result.value);

  expect(body).toContain("event: job.stage_changed");
  expect(body).toContain("id: 3");
});
