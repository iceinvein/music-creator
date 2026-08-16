import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@music-creator/database";
import { createApp } from "./app";
import { loadServerConfig } from "./config";
import { AceStepEngine } from "./engine/ace-step-client";
import { JobRunner } from "./features/generations/job-runner";
import { finaliseTrack } from "./features/generations/finalise-track";
import { recoverInterruptedJobs } from "./features/generations/recovery";
import { createMediaTools } from "./features/media/ffmpeg";
import { ManagedPaths } from "./features/media/managed-paths";
import { LocalModelRuntime } from "./features/models/runtime";
import { ACE_STEP_MANIFEST } from "./features/models/manifest";
import { EventNotifier } from "./runtime/event-notifier";

const config = loadServerConfig(Bun.env);
mkdirSync(config.dataDirectory, { recursive: true });
const database = createDatabase(
  join(config.dataDirectory, "music-creator.sqlite"),
);
migrateDatabase(database);
const paths = new ManagedPaths(config.dataDirectory);
const engine = new AceStepEngine({
  baseUrl: `http://${ACE_STEP_MANIFEST.host}:${ACE_STEP_MANIFEST.port}`,
  outputDirectory: paths.engineOutputDirectory(ACE_STEP_MANIFEST.engineId),
});
const eventNotifier = new EventNotifier();
const modelRuntime = new LocalModelRuntime({
  database,
  paths,
  engine,
  commands: {
    git: config.gitCommand,
    uv: config.uvCommand,
    ffmpeg: config.ffmpegCommand,
    ffprobe: config.ffprobeCommand,
  },
});
const media = createMediaTools({
  ffmpegCommand: config.ffmpegCommand,
  ffprobeCommand: config.ffprobeCommand,
});
const app = createApp({
  database,
  paths,
  media,
  modelRuntime,
  engine,
  eventNotifier,
});
const jobRunner = new JobRunner({
  database,
  engine,
  notifier: eventNotifier,
  paths,
  completionHandler: async (job, completion) => {
    await finaliseTrack({ database, paths, media }, job, completion);
    return "completed";
  },
});
recoverInterruptedJobs(database, eventNotifier);
jobRunner.start();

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
  await jobRunner.stop();
  await modelRuntime.shutdown();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
