import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  createDatabase,
  migrateDatabase,
  type AppDatabase,
} from "@music-creator/database";
import { testClient } from "hono/testing";
import { createApp } from "../src/app";

let sqlite: Database;
const createRpcTestClient = (database: AppDatabase) =>
  testClient(createApp({ database }));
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
});
