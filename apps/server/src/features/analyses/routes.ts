import { DomainError } from "@music-creator/domain";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "../../diagnostics/logger";
import { toPublicGenerationError } from "../generations/error-mapping";
import { audioAnalysisRequestSchema } from "../../validation/analysis";
import type { AnalysisService } from "./service";

async function analysisError(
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

export function createAnalysisRoutes(
  service: AnalysisService,
  logger: DiagnosticLogger = noopDiagnosticLogger,
) {
  return new Hono()
    .post(
      "/analyses",
      zValidator("json", audioAnalysisRequestSchema, (result, context) => {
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
          return analysisError(context, error, logger);
        }
      },
    )
    .get("/analyses/:id", async (context) => {
      try {
        return context.json(service.get(context.req.param("id")));
      } catch (error) {
        return analysisError(context, error, logger);
      }
    })
    .post("/analyses/:id/cancel", async (context) => {
      try {
        return context.json(await service.cancel(context.req.param("id")));
      } catch (error) {
        return analysisError(context, error, logger);
      }
    })
    .post("/analyses/:id/retry", async (context) => {
      try {
        return context.json(service.retry(context.req.param("id")), 202);
      } catch (error) {
        return analysisError(context, error, logger);
      }
    });
}
