import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@music-creator/database";
import { createApp } from "./app";
import { loadServerConfig } from "./config";
import { createMediaTools } from "./features/media/ffmpeg";
import { ManagedPaths } from "./features/media/managed-paths";

const config = loadServerConfig(Bun.env);
mkdirSync(config.dataDirectory, { recursive: true });
const database = createDatabase(
  join(config.dataDirectory, "music-creator.sqlite"),
);
migrateDatabase(database);
const app = createApp({
  database,
  paths: new ManagedPaths(config.dataDirectory),
  media: createMediaTools({
    ffmpegCommand: config.ffmpegCommand,
    ffprobeCommand: config.ffprobeCommand,
  }),
});

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: app.fetch,
});

console.log(`Music Creator API listening on ${server.url}`);
