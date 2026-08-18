import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  createDatabase,
  migrateDatabase,
  type AppDatabase,
} from "@music-creator/database";
import { testClient } from "hono/testing";
import { createApp } from "../src/app";
import type { ModelRuntime } from "../src/features/models/routes";

let sqlite: Database;
const modelRuntime = {
  setup: async () => ({
    prerequisites: [],
    engine: "not_installed" as const,
    mpsAvailable: true,
    freeDiskBytes: 1_000,
    mediaLibraryBytes: 0,
    model: {
      engineId: "ace-step",
      modelId: "acestep-v15-xl-sft",
      displayName: "ACE-Step test model",
      installStatus: "not_installed" as const,
      repository: "https://example.test/ace-step.git",
      ref: "test",
      commit: "test",
      license: "MIT",
      bytesOnDisk: 0,
      progress: [],
      fallbackModelId: "fallback",
      fallbackLmModelId: "fallback-lm",
    },
  }),
  install: async () => ({
    engineId: "ace-step",
    modelId: "acestep-v15-xl-sft",
    status: "ready" as const,
    localPath: "/managed/runtime",
    bytesOnDisk: 100,
  }),
  start: async () => ({ status: "ready" as const, device: "mps" }),
  stop: async () => ({ status: "stopped" as const }),
  benchmark: async () => ({
    modelId: "acestep-v15-xl-sft",
    audioSeconds: 10,
    elapsedSeconds: 2,
    realtimeFactor: 5,
  }),
} satisfies ModelRuntime;
const createRpcTestClient = (database: AppDatabase) =>
  testClient(createApp({ database, modelRuntime }));
let client: ReturnType<typeof createRpcTestClient>;

beforeEach(() => {
  sqlite = new Database(":memory:");
  const database = createDatabase(sqlite);
  migrateDatabase(database);
  client = createRpcTestClient(database);
});

afterEach(() => sqlite.close());

describe("Hono RPC contract", () => {
  it("infers health and conversation requests from the route tree", async () => {
    const healthResponse = await client.api.health.$get();
    expect(await healthResponse.json()).toMatchObject({ status: "ok" });

    const createdResponse = await client.api.conversations.$post({
      json: { title: "Midnight drive" },
    });
    expect(createdResponse.status).toBe(201);

    const listResponse = await client.api.conversations.$get();
    const list = await listResponse.json();
    expect(list.items[0]?.title).toBe("Midnight drive");
  });

  it("infers catalogue query parameters", async () => {
    const response = await client.api.tracks.$get({
      query: {
        search: "silver",
        mode: "inspired",
        sort: "title",
      },
    });

    expect(response.status).toBe(200);
  });

  it("infers setup and model lifecycle parameters", async () => {
    const setupResponse = await client.api.setup.$get();
    expect((await setupResponse.json()).engine).toBe("not_installed");

    const installResponse = await client.api.setup.models[
      ":modelId"
    ].install.$post({ param: { modelId: "ace-step" } });
    expect(installResponse.status).toBe(200);
    const installation = await installResponse.json();
    expect("status" in installation && installation.status).toBe("ready");

    const stopResponse = await client.api.setup.models[":modelId"].stop.$post({
      param: { modelId: "ace-step" },
    });
    expect(stopResponse.status).toBe(200);
  });

  it("infers generation lifecycle requests from the route tree", async () => {
    const conversationResponse = await client.api.conversations.$post({
      json: { title: "Typed generation" },
    });
    const conversation = await conversationResponse.json();
    if (!("id" in conversation)) throw new Error("Expected a conversation.");

    const createdResponse = await client.api.generations.$post({
      json: {
        conversationId: conversation.id,
        prompt: "Slowly evolving ambient pulse",
        mode: "create",
        composition: "instrumental",
        durationSeconds: 30,
        quality: "draft",
      },
    });
    expect(createdResponse.status).toBe(202);
    const created = await createdResponse.json();
    if (!("job" in created)) throw new Error("Expected a generation job.");

    const jobResponse = await client.api.generations[":id"].$get({
      param: { id: created.job.id },
    });
    expect(jobResponse.status).toBe(200);

    const cancelResponse = await client.api.generations[":id"].cancel.$post({
      param: { id: created.job.id },
    });
    expect(cancelResponse.status).toBe(200);
  });
});
