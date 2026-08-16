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
  }),
  install: async () => ({
    engineId: "ace-step",
    modelId: "acestep-v15-xl-sft",
    status: "ready" as const,
    localPath: "/managed/runtime",
    bytesOnDisk: 100,
  }),
  start: async () => ({ status: "ready" as const, device: "mps" }),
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
  });
});
