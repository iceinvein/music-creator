import { DomainError } from "@music-creator/domain";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "../../diagnostics/logger";
import { generationRequestSchema } from "../../validation/generation";
import { toPublicGenerationError } from "./error-mapping";
import type { GenerationService } from "./service";

async function generationError(
  context: Parameters<Parameters<Hono["onError"]>[0]>[1],
  error: unknown,
  logger: DiagnosticLogger,
) {
  if (!(error instanceof DomainError)) throw error;
  const { status, ...publicError } = toPublicGenerationError(error);
  await logger
    .write({
      level: "warn",
      diagnosticId: publicError.diagnosticId,
      code: publicError.code,
      context: error.details,
    })
    .catch(() => undefined);
  return context.json(publicError, status);
}

export function createGenerationRoutes(
  service: GenerationService,
  logger: DiagnosticLogger = noopDiagnosticLogger,
) {
  return new Hono()
    .post(
      "/generations",
      zValidator("json", generationRequestSchema, (result, context) => {
        if (!result.success) {
          return context.json(
            { code: "INVALID_REQUEST" as const, issues: result.error.issues },
            400,
          );
        }
      }),
      async (context) => {
        try {
          return context.json(service.enqueue(context.req.valid("json")), 202);
        } catch (error) {
          return generationError(context, error, logger);
        }
      },
    )
    .get("/generations/:id", async (context) => {
      try {
        return context.json(service.get(context.req.param("id")));
      } catch (error) {
        return generationError(context, error, logger);
      }
    })
    .post("/generations/:id/cancel", async (context) => {
      try {
        return context.json(await service.cancel(context.req.param("id")));
      } catch (error) {
        return generationError(context, error, logger);
      }
    })
    .post("/generations/:id/retry", async (context) => {
      try {
        return context.json(service.retry(context.req.param("id")), 202);
      } catch (error) {
        return generationError(context, error, logger);
      }
    });
}
