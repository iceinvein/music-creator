import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@music-creator/database";
import { createApp } from "./app";
import { loadServerConfig } from "./config";
import { createMediaTools } from "./features/media/ffmpeg";
import { ManagedPaths } from "./features/media/managed-paths";
import { LocalModelRuntime } from "./features/models/runtime";

const config = loadServerConfig(Bun.env);
mkdirSync(config.dataDirectory, { recursive: true });
const database = createDatabase(
  join(config.dataDirectory, "music-creator.sqlite"),
);
migrateDatabase(database);
const paths = new ManagedPaths(config.dataDirectory);
const modelRuntime = new LocalModelRuntime({
  database,
  paths,
  commands: {
    git: config.gitCommand,
    uv: config.uvCommand,
    ffmpeg: config.ffmpegCommand,
    ffprobe: config.ffprobeCommand,
  },
});
const app = createApp({
  database,
  paths,
  media: createMediaTools({
    ffmpegCommand: config.ffmpegCommand,
    ffprobeCommand: config.ffprobeCommand,
  }),
  modelRuntime,
});

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch(request, server) {
    const path = new URL(request.url).pathname;
    if (
      request.method === "POST" &&
      (path.endsWith("/install") ||
        path.endsWith("/start") ||
        path === "/api/setup/benchmark")
    ) {
      server.timeout(request, 0);
    }
    return app.fetch(request);
  },
});

console.log(`Music Creator API listening on ${server.url}`);

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.stop(false);
  await modelRuntime.shutdown();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
