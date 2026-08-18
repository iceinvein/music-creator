import { Hono } from "hono";
import type { AppDatabase } from "@music-creator/database";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "./diagnostics/logger";
import { createCatalogueRoutes } from "./features/catalogue/routes";
import { createAnalysisRoutes } from "./features/analyses/routes";
import { AnalysisService } from "./features/analyses/service";
import { createConversationRoutes } from "./features/conversations/routes";
import { AceStepEngine } from "./engine/ace-step-client";
import type {
  AudioAnalysisEngine,
  MusicEngine,
} from "./engine/music-engine";
import { createGenerationEventRoutes } from "./features/generations/event-stream";
import { createGenerationRoutes } from "./features/generations/routes";
import { GenerationService } from "./features/generations/service";
import { healthRoutes } from "./features/health/routes";
import { createMediaTools, type MediaTools } from "./features/media/ffmpeg";
import { ManagedPaths } from "./features/media/managed-paths";
import { createMediaRoutes } from "./features/media/routes";
import { createReferenceRoutes } from "./features/references/routes";
import { createSettingsRoutes } from "./features/settings/routes";
import { StorageService } from "./features/storage/cleanup";
import { createStorageRoutes } from "./features/storage/routes";
import { LocalModelRuntime } from "./features/models/runtime";
import { createModelRoutes, type ModelRuntime } from "./features/models/routes";
import { ACE_STEP_MANIFEST } from "./features/models/manifest";
import { EventNotifier } from "./runtime/event-notifier";
import {
  createFakeEngineTestRoutes,
  type FakeEngineTestControls,
} from "./features/testing/routes";

export interface AppDependencies {
  database: AppDatabase;
  paths?: ManagedPaths;
  media?: MediaTools;
  modelRuntime?: ModelRuntime;
  engine?: MusicEngine;
  analysisEngine?: AudioAnalysisEngine;
  eventNotifier?: EventNotifier;
  eventHeartbeatMs?: number;
  logger?: DiagnosticLogger;
  testControls?: FakeEngineTestControls;
}

export function createApp(dependencies: AppDependencies) {
  const paths = dependencies.paths ?? new ManagedPaths("./data");
  const media = dependencies.media ?? createMediaTools();
  const engine =
    dependencies.engine ??
    new AceStepEngine({
      baseUrl: `http://${ACE_STEP_MANIFEST.host}:${ACE_STEP_MANIFEST.port}`,
      outputDirectory: paths.engineOutputDirectory(ACE_STEP_MANIFEST.engineId),
    });
  const eventNotifier = dependencies.eventNotifier ?? new EventNotifier();
  const modelRuntime =
    dependencies.modelRuntime ??
    new LocalModelRuntime({ database: dependencies.database, paths, engine });
  const generationService = new GenerationService({
    database: dependencies.database,
    engine,
    notifier: eventNotifier,
  });
  const analysisService = new AnalysisService({
    database: dependencies.database,
    engine: dependencies.analysisEngine ?? engine,
    notifier: eventNotifier,
  });
  const storageService = new StorageService({
    database: dependencies.database,
    paths,
    logger: dependencies.logger ?? noopDiagnosticLogger,
  });

  const app = new Hono()
    .route("/api/health", healthRoutes)
    .route("/api/setup", createModelRoutes(modelRuntime))
    .route(
      "/api",
      createGenerationRoutes(
        generationService,
        dependencies.logger ?? noopDiagnosticLogger,
      ),
    )
    .route(
      "/api",
      createAnalysisRoutes(
        analysisService,
        dependencies.logger ?? noopDiagnosticLogger,
      ),
    )
    .route(
      "/api",
      createGenerationEventRoutes(
        dependencies.database,
        eventNotifier,
        dependencies.eventHeartbeatMs,
      ),
    )
    .route(
      "/api/conversations",
      createConversationRoutes(dependencies.database),
    )
    .route(
      "/api/tracks",
      createCatalogueRoutes(dependencies.database, paths, storageService),
    )
    .route("/api/tracks", createMediaRoutes(dependencies.database, paths))
    .route("/api/settings", createSettingsRoutes(dependencies.database, paths))
    .route("/api/storage", createStorageRoutes(storageService))
    .route(
      "/api/references",
      createReferenceRoutes(dependencies.database, paths, media),
    );

  if (dependencies.testControls) {
    app.route(
      "/api/test",
      createFakeEngineTestRoutes(dependencies.testControls),
    );
  }
  return app;
}

export type AppType = ReturnType<typeof createApp>;
