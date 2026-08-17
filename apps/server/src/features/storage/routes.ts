import { DomainError } from "@music-creator/domain";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { StorageService } from "./cleanup";

const emptyTrashSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
});

export function createStorageRoutes(storage: StorageService) {
  return new Hono()
    .get("/", async (context) => context.json(await storage.summary()))
    .post(
      "/empty-trash",
      zValidator("json", emptyTrashSchema, (result, context) => {
        if (!result.success) {
          return context.json(
            { code: "INVALID_STORAGE_SELECTION" as const },
            400,
          );
        }
      }),
      async (context) => {
        try {
          return context.json(
            await storage.emptyTrash(context.req.valid("json").ids),
          );
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          return context.json(
            {
              code: error.code,
              message: error.publicMessage,
              action:
                "No files were removed. Check the managed data directory before retrying.",
            },
            409,
          );
        }
      },
    );
}
