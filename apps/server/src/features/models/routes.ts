import { DomainError, type SetupStatus } from "@music-creator/domain";
import { Hono } from "hono";
import type { EngineHealth } from "../../engine/music-engine";
import type { ModelInstallationResult } from "./installer";

export interface ModelBenchmarkResult {
  modelId: string;
  audioSeconds: number;
  elapsedSeconds: number;
  realtimeFactor: number;
}

export interface ModelRuntime {
  setup(): Promise<SetupStatus>;
  install(modelId: string): Promise<ModelInstallationResult>;
  start(modelId: string): Promise<EngineHealth>;
  stop(modelId: string): Promise<{ status: "stopped" }>;
  benchmark(): Promise<ModelBenchmarkResult>;
  shutdown?(): Promise<void>;
}

function modelError(
  context: Parameters<Parameters<Hono["onError"]>[0]>[1],
  error: unknown,
) {
  if (!(error instanceof DomainError)) throw error;

  const body = {
    code: error.code,
    message: error.publicMessage,
    details: error.details,
  };
  switch (error.code) {
    case "MODEL_NOT_SUPPORTED":
      return context.json(body, 404);
    case "PREREQUISITE_MISSING":
      return context.json(body, 424);
    case "MODEL_INSTALL_ALREADY_RUNNING":
    case "BENCHMARK_ALREADY_RUNNING":
    case "ENGINE_ALREADY_RUNNING":
    case "ENGINE_BUSY":
    case "MODEL_NOT_INSTALLED":
    case "MODEL_SOURCE_MISMATCH":
      return context.json(body, 409);
    case "ENGINE_START_FAILED":
    case "ENGINE_START_TIMEOUT":
    case "ENGINE_UNAVAILABLE":
      return context.json(body, 503);
    default:
      return context.json(body, 400);
  }
}

export function createModelRoutes(runtime: ModelRuntime) {
  return new Hono()
    .get("/", async (context) => context.json(await runtime.setup()))
    .post("/models/:modelId/install", async (context) => {
      try {
        return context.json(await runtime.install(context.req.param("modelId")));
      } catch (error) {
        return modelError(context, error);
      }
    })
    .post("/models/:modelId/start", async (context) => {
      try {
        return context.json(await runtime.start(context.req.param("modelId")));
      } catch (error) {
        return modelError(context, error);
      }
    })
    .post("/models/:modelId/stop", async (context) => {
      try {
        return context.json(await runtime.stop(context.req.param("modelId")));
      } catch (error) {
        return modelError(context, error);
      }
    })
    .post("/benchmark", async (context) => {
      try {
        return context.json(await runtime.benchmark());
      } catch (error) {
        return modelError(context, error);
      }
    });
}
