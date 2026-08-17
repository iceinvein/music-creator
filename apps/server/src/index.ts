import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@music-creator/database";
import { createApp } from "./app";
import { loadServerConfig } from "./config";
import { createDiagnosticLogger } from "./diagnostics/logger";
import { AceStepEngine } from "./engine/ace-step-client";
import { FakeMusicEngine } from "./engine/fake-engine";
import type { MusicEngine } from "./engine/music-engine";
import { JobRunner } from "./features/generations/job-runner";
import { finaliseTrack } from "./features/generations/finalise-track";
import { recoverInterruptedJobs } from "./features/generations/recovery";
import { createMediaTools } from "./features/media/ffmpeg";
import { ManagedPaths } from "./features/media/managed-paths";
import { LocalModelRuntime } from "./features/models/runtime";
import { FakeModelRuntime } from "./features/models/fake-runtime";
import { ACE_STEP_MANIFEST } from "./features/models/manifest";
import type { ModelRuntime } from "./features/models/routes";
import { EventNotifier } from "./runtime/event-notifier";
import { shouldDisableRequestTimeout } from "./runtime/request-timeout";

const config = loadServerConfig(Bun.env);
mkdirSync(config.dataDirectory, { recursive: true });
const database = createDatabase(
  join(config.dataDirectory, "music-creator.sqlite"),
);
migrateDatabase(database);
const paths = new ManagedPaths(config.dataDirectory);
const logger = createDiagnosticLogger({ logsDirectory: paths.logsDirectory() });
const fakeEngine =
  config.engine === "fake"
    ? new FakeMusicEngine({
        outputDirectory: paths.engineOutputDirectory("fake"),
        pollsBeforeCompletion: 2,
        healthDelayMs: 750,
      })
    : undefined;
const engine: MusicEngine =
  fakeEngine ??
  new AceStepEngine({
    baseUrl: `http://${ACE_STEP_MANIFEST.host}:${ACE_STEP_MANIFEST.port}`,
    outputDirectory: paths.engineOutputDirectory(ACE_STEP_MANIFEST.engineId),
  });
const eventNotifier = new EventNotifier();
const localModelRuntime =
  config.engine === "fake"
    ? undefined
    : new LocalModelRuntime({
        database,
        paths,
        engine,
        logger,
        commands: {
          git: config.gitCommand,
          uv: config.uvCommand,
          ffmpeg: config.ffmpegCommand,
          ffprobe: config.ffprobeCommand,
        },
      });
const modelRuntime: ModelRuntime =
  config.engine === "fake"
    ? new FakeModelRuntime(paths)
    : localModelRuntime!;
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
  logger,
  ...(fakeEngine && Bun.env.MUSIC_CREATOR_E2E_CONTROLS === "1"
    ? {
        testControls: {
          engine: fakeEngine,
          restart: () => {
            void logger.flush().finally(() => process.exit(75));
          },
        },
      }
    : {}),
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
  logger,
  ...(localModelRuntime
    ? { engineDiagnostics: () => localModelRuntime.engineDiagnostics() }
    : {}),
});
await recoverInterruptedJobs(database, eventNotifier, logger);
jobRunner.start();

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch(request, server) {
    const path = new URL(request.url).pathname;
    if (shouldDisableRequestTimeout(request.method, path)) {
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
  await modelRuntime.shutdown?.();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
