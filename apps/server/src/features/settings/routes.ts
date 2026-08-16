import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDatabase } from "@music-creator/database";
import type { ManagedPaths } from "../media/managed-paths";
import { cleanupStorage, storageStatus } from "./storage";

const cleanupSchema = z.object({
  categories: z.array(z.enum(["logs", "temporary", "trash"])).min(1),
});

export function createSettingsRoutes(
  database: AppDatabase,
  paths: ManagedPaths,
) {
  return new Hono()
    .get("/storage", async (context) =>
      context.json(await storageStatus(database, paths)),
    )
    .post(
      "/storage/cleanup",
      zValidator("json", cleanupSchema, (result, context) => {
        if (!result.success) {
          return context.json(
            { code: "INVALID_CLEANUP_CATEGORIES" as const },
            400,
          );
        }
      }),
      async (context) =>
        context.json(
          await cleanupStorage(
            database,
            paths,
            context.req.valid("json").categories,
          ),
        ),
    );
}
