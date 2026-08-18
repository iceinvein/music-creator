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
import { SemanticAudioAnalyzer } from "./features/analyses/semantic-analyzer";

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
const semanticAnalyzer = fakeEngine
  ? undefined
  : new SemanticAudioAnalyzer({
      paths,
      uvCommand: config.uvCommand,
      logger,
    });
const analysisEngine = semanticAnalyzer ?? engine;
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
await localModelRuntime?.recoverEngineProcess();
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
  analysisEngine,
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
  analysisEngine,
  notifier: eventNotifier,
  paths,
  media,
  completionHandler: async (job, completion) => {
    await finaliseTrack({ database, paths, media }, job, completion);
    return "completed";
  },
  logger,
  ...(localModelRuntime
    ? {
        engineDiagnostics: () => localModelRuntime.engineDiagnostics(),
        ensureEngineReady: () => localModelRuntime.ensureReady(),
        engineActivity: (operation) =>
          localModelRuntime.withEngineActivity(operation),
      }
    : {}),
});
await recoverInterruptedJobs(database, eventNotifier, logger);
jobRunner.start();

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  async fetch(request, server) {
    const startedAt = performance.now();
    const requestId = Bun.randomUUIDv7();
    const path = new URL(request.url).pathname;
    if (shouldDisableRequestTimeout(request.method, path)) {
      server.timeout(request, 0);
    }
    try {
      const response = await app.fetch(request);
      try {
        response.headers.set("x-request-id", requestId);
      } catch {
        // Some native responses expose immutable headers.
      }
      void logger
        .write({
          level:
            response.status >= 500
              ? "error"
              : response.status >= 400
                ? "warn"
                : "info",
          event: "http.request.completed",
          requestId,
          context: {
            method: request.method,
            route: path,
            status: response.status,
            durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
          },
        })
        .catch(() => undefined);
      return response;
    } catch (error) {
      void logger
        .write({
          level: "error",
          event: "http.request.failed",
          requestId,
          context: {
            method: request.method,
            route: path,
            durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
            error,
          },
        })
        .catch(() => undefined);
      throw error;
    }
  },
});

await logger.write({
  level: "info",
  event: "server.started",
  context: {
    url: server.url.toString(),
    engine: config.engine,
    dataDirectory: config.dataDirectory,
  },
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await logger
    .write({ level: "info", event: "server.stopping" })
    .catch(() => undefined);
  server.stop(false);
  await jobRunner.stop();
  await semanticAnalyzer?.shutdown();
  await modelRuntime.shutdown?.();
  await logger
    .write({ level: "info", event: "server.stopped" })
    .catch(() => undefined);
  await logger.flush();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
