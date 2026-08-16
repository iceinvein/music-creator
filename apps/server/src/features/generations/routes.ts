import { DomainError } from "@music-creator/domain";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { generationRequestSchema } from "../../validation/generation";
import type { GenerationService } from "./service";

const errorStatuses = {
  CONVERSATION_NOT_FOUND: 404,
  REFERENCE_NOT_FOUND: 404,
  GENERATION_NOT_FOUND: 404,
  JOB_NOT_CANCELLABLE: 409,
  JOB_NOT_RETRYABLE: 409,
  JOB_STATE_CONFLICT: 409,
} as const;

function generationError(
  context: Parameters<Parameters<Hono["onError"]>[0]>[1],
  error: unknown,
) {
  if (!(error instanceof DomainError)) throw error;
  const status =
    error.code in errorStatuses
      ? errorStatuses[error.code as keyof typeof errorStatuses]
      : 400;
  return context.json(
    {
      code: error.code,
      message: error.publicMessage,
      details: error.details,
    },
    status,
  );
}

export function createGenerationRoutes(service: GenerationService) {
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
      (context) => {
        try {
          return context.json(service.enqueue(context.req.valid("json")), 202);
        } catch (error) {
          return generationError(context, error);
        }
      },
    )
    .get("/generations/:id", (context) => {
      try {
        return context.json(service.get(context.req.param("id")));
      } catch (error) {
        return generationError(context, error);
      }
    })
    .post("/generations/:id/cancel", async (context) => {
      try {
        return context.json(await service.cancel(context.req.param("id")));
      } catch (error) {
        return generationError(context, error);
      }
    })
    .post("/generations/:id/retry", (context) => {
      try {
        return context.json(service.retry(context.req.param("id")), 202);
      } catch (error) {
        return generationError(context, error);
      }
    });
}
