import type { AppDatabase } from "@music-creator/database";
import { DomainError } from "@music-creator/domain";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { MediaTools } from "../media/ffmpeg";
import { ManagedPaths } from "../media/managed-paths";
import { ReferenceService } from "./service";

const uploadSchema = z.object({ file: z.instanceof(File) });
const statusByCode = {
  REFERENCE_TOO_LARGE: 413,
  UNSUPPORTED_AUDIO: 415,
  INVALID_AUDIO: 422,
} as const;

export function createReferenceRoutes(
  database: AppDatabase,
  paths: ManagedPaths,
  media: MediaTools,
) {
  const references = new ReferenceService(database, paths, media);

  return new Hono()
    .post(
      "/",
      zValidator("form", uploadSchema, (result, context) => {
        if (!result.success) {
          return context.json(
            {
              code: "REFERENCE_FILE_REQUIRED" as const,
              message: "Choose an audio file to upload.",
            },
            400,
          );
        }
      }),
      async (context) => {
        try {
          const reference = await references.store(context.req.valid("form").file);
          return context.json(reference, 201);
        } catch (error) {
          if (error instanceof DomainError && error.code in statusByCode) {
            const code = error.code as keyof typeof statusByCode;
            return context.json(
              { code, message: error.publicMessage },
              statusByCode[code],
            );
          }
          throw error;
        }
      },
    )
    .get("/:id", (context) => {
      const reference = references.get(context.req.param("id"));
      return reference
        ? context.json(reference)
        : context.json({ code: "REFERENCE_NOT_FOUND" as const }, 404);
    });
}
