import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import {
  ConversationRepository,
  JobRepository,
  createDatabase,
  migrateDatabase,
} from "../src";

let sqlite: Database | undefined;

afterEach(() => {
  sqlite?.close();
  sqlite = undefined;
});

describe("database repositories", () => {
  it("creates the conversation, messages, job, and first event atomically", () => {
    sqlite = new Database(":memory:");
    const database = createDatabase(sqlite);
    migrateDatabase(database);
    const conversations = new ConversationRepository(database);
    const jobs = new JobRepository(database);

    const conversation = conversations.create({ title: "Midnight drive" });
    const result = jobs.enqueue({
      conversationId: conversation.id,
      prompt: "Nocturnal UK garage",
      mode: "create",
      composition: "instrumental",
      durationSeconds: 300,
      quality: "high",
    });

    expect(result.job.status).toBe("queued");
    expect(result.userMessage?.role).toBe("user");
    expect(result.assistantMessage.status).toBe("streaming");
    expect(result.events.map(({ sequence, type }) => ({ sequence, type }))).toEqual([
      { sequence: 1, type: "message.created" },
      { sequence: 2, type: "job.queued" },
    ]);
  });

  it("rolls back an invalid enqueue request", () => {
    sqlite = new Database(":memory:");
    const database = createDatabase(sqlite);
    migrateDatabase(database);
    const jobs = new JobRepository(database);

    expect(() =>
      jobs.enqueue({
        conversationId: Bun.randomUUIDv7(),
        prompt: "No conversation owns this request",
        mode: "create",
        composition: "instrumental",
        durationSeconds: 30,
        quality: "draft",
      }),
    ).toThrow();
  });
});
