import { Hono } from "hono";
import type { AppDatabase } from "@music-creator/database";
import { createCatalogueRoutes } from "./features/catalogue/routes";
import { createConversationRoutes } from "./features/conversations/routes";
import { healthRoutes } from "./features/health/routes";
import { createMediaTools, type MediaTools } from "./features/media/ffmpeg";
import { ManagedPaths } from "./features/media/managed-paths";
import { createReferenceRoutes } from "./features/references/routes";

export interface AppDependencies {
  database: AppDatabase;
  paths?: ManagedPaths;
  media?: MediaTools;
}

export function createApp(dependencies: AppDependencies) {
  const paths = dependencies.paths ?? new ManagedPaths("./data");
  const media = dependencies.media ?? createMediaTools();

  return new Hono()
    .route("/api/health", healthRoutes)
    .route(
      "/api/conversations",
      createConversationRoutes(dependencies.database),
    )
    .route("/api/tracks", createCatalogueRoutes(dependencies.database))
    .route(
      "/api/references",
      createReferenceRoutes(dependencies.database, paths, media),
    );
}

export type AppType = ReturnType<typeof createApp>;
