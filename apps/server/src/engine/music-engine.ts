import type { AudioAnalysisResult } from "@music-creator/domain";

export type EngineCapabilities = {
  modes: Array<"create" | "inspired" | "remix">;
  minDurationSeconds: number;
  maxDurationSeconds: number;
  models: Array<{ id: string; name: string }>;
  cancellation: "supported" | "unsupported";
};

export type EngineHealth = {
  status: "ready" | "starting" | "unavailable";
  device?: string;
  modelId?: string;
  message?: string;
};

export type EngineGenerationRequest = {
  mode: "create" | "inspired" | "remix";
  prompt: string;
  composition: "instrumental" | "song";
  durationSeconds: number;
  quality: "draft" | "balanced" | "high";
  referencePath?: string;
  sourcePath?: string;
  sourceInfluence?: number;
  lyrics?: string;
  lyricsMode?: "none" | "written" | "automatic";
  language?: string;
  bpm?: number;
  key?: string;
  timeSignature?: string;
  seed?: number;
  modelId?: string;
  outputDirectory?: string;
};

export type EngineCompositionPlan = {
  caption: string;
  lyrics?: string;
  bpm?: number;
  key?: string;
  timeSignature?: string;
  durationSeconds: number;
  language?: string;
  summary: string;
};

export type EngineJobStatus =
  | {
      state: "queued" | "planning" | "generating";
      progress?: number;
      planSummary?: string;
    }
  | {
      state: "completed";
      outputPath: string;
      metadata: Record<string, unknown>;
    }
  | {
      state: "failed";
      code: string;
      message: string;
    };

export type EngineAudioAnalysisRequest = {
  sourcePath: string;
  modelId?: string;
};

export type EngineAudioAnalysisStatus =
  | {
      state: "queued" | "analysing";
      progress?: number;
    }
  | {
      state: "completed";
      result: AudioAnalysisResult;
    }
  | {
      state: "failed";
      code: string;
      message: string;
    };

export interface AudioAnalysisEngine {
  analyse(
    request: EngineAudioAnalysisRequest,
    signal?: AbortSignal,
  ): Promise<{ engineJobId: string }>;
  analysisStatus(
    engineJobId: string,
    signal?: AbortSignal,
  ): Promise<EngineAudioAnalysisStatus>;
  cancel(engineJobId: string): Promise<"cancelled" | "unsupported">;
}

export interface MusicEngine extends AudioAnalysisEngine {
  capabilities(signal?: AbortSignal): Promise<EngineCapabilities>;
  health(signal?: AbortSignal): Promise<EngineHealth>;
  plan(
    request: EngineGenerationRequest,
    signal?: AbortSignal,
  ): Promise<EngineCompositionPlan>;
  generate(
    request: EngineGenerationRequest,
    plan: EngineCompositionPlan,
    signal?: AbortSignal,
  ): Promise<{ engineJobId: string }>;
  status(engineJobId: string, signal?: AbortSignal): Promise<EngineJobStatus>;
}
