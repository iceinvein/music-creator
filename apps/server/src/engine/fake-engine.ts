import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DomainError } from "@music-creator/domain";
import type {
  EngineAudioAnalysisRequest,
  EngineAudioAnalysisStatus,
  EngineCapabilities,
  EngineCompositionPlan,
  EngineGenerationRequest,
  EngineHealth,
  EngineJobStatus,
  MusicEngine,
} from "./music-engine";

interface FakeJob {
  polls: number;
  request: EngineGenerationRequest;
  plan: EngineCompositionPlan;
  cancelled: boolean;
  outputPath: string;
}

interface FakeAnalysisJob {
  polls: number;
  request: EngineAudioAnalysisRequest;
  cancelled: boolean;
}

export interface FakeMusicEngineOptions {
  outputDirectory: string;
  pollsBeforeCompletion?: number;
  healthDelayMs?: number;
  failure?: { code: string; message: string };
}

function silentWav(): Uint8Array {
  const sampleRate = 8_000;
  const channels = 1;
  const bitsPerSample = 16;
  const dataLength = sampleRate * channels * (bitsPerSample / 8);
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * (bitsPerSample / 8), true);
  view.setUint16(32, channels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeText(36, "data");
  view.setUint32(40, dataLength, true);
  return new Uint8Array(buffer);
}

export class FakeMusicEngine implements MusicEngine {
  private readonly jobs = new Map<string, FakeJob>();
  private readonly analysisJobs = new Map<string, FakeAnalysisJob>();
  private readonly outputDirectory: string;
  private pollsBeforeCompletion: number;
  private readonly healthDelayMs: number;
  private failure: FakeMusicEngineOptions["failure"];

  constructor(options: FakeMusicEngineOptions) {
    this.outputDirectory = resolve(options.outputDirectory);
    this.pollsBeforeCompletion = options.pollsBeforeCompletion ?? 1;
    this.healthDelayMs = options.healthDelayMs ?? 0;
    this.failure = options.failure;
  }

  configure(options: {
    pollsBeforeCompletion?: number | undefined;
    failure?: FakeMusicEngineOptions["failure"] | null | undefined;
  }): void {
    if (options.pollsBeforeCompletion !== undefined) {
      this.pollsBeforeCompletion = options.pollsBeforeCompletion;
    }
    if (options.failure !== undefined) {
      this.failure = options.failure ?? undefined;
    }
  }

  controlState() {
    return {
      pollsBeforeCompletion: this.pollsBeforeCompletion,
      failure: this.failure ?? null,
    };
  }

  async capabilities(signal?: AbortSignal): Promise<EngineCapabilities> {
    signal?.throwIfAborted();
    return {
      modes: ["create", "inspired", "remix"],
      minDurationSeconds: 10,
      maxDurationSeconds: 600,
      models: [{ id: "fake-model", name: "Deterministic fake model" }],
      cancellation: "supported",
    };
  }

  async health(signal?: AbortSignal): Promise<EngineHealth> {
    signal?.throwIfAborted();
    if (this.healthDelayMs > 0) await Bun.sleep(this.healthDelayMs);
    signal?.throwIfAborted();
    return { status: "ready", device: "test", modelId: "fake-model" };
  }

  async plan(
    request: EngineGenerationRequest,
    signal?: AbortSignal,
  ): Promise<EngineCompositionPlan> {
    signal?.throwIfAborted();
    return {
      caption: request.prompt,
      ...(request.lyrics ? { lyrics: request.lyrics } : {}),
      ...(request.bpm === undefined ? { bpm: 120 } : { bpm: request.bpm }),
      ...(request.key ? { key: request.key } : { key: "C major" }),
      ...(request.timeSignature
        ? { timeSignature: request.timeSignature }
        : { timeSignature: "4" }),
      durationSeconds: request.durationSeconds,
      ...(request.language ? { language: request.language } : {}),
      summary: `${request.durationSeconds} seconds of ${request.prompt}.`,
    };
  }

  async generate(
    request: EngineGenerationRequest,
    plan: EngineCompositionPlan,
    signal?: AbortSignal,
  ): Promise<{ engineJobId: string }> {
    signal?.throwIfAborted();
    const engineJobId = Bun.randomUUIDv7();
    this.jobs.set(engineJobId, {
      polls: 0,
      request,
      plan,
      cancelled: false,
      outputPath: join(this.outputDirectory, `${engineJobId}.wav`),
    });
    return { engineJobId };
  }

  async status(
    engineJobId: string,
    signal?: AbortSignal,
  ): Promise<EngineJobStatus> {
    signal?.throwIfAborted();
    const job = this.jobs.get(engineJobId);
    if (!job) {
      throw new DomainError("ENGINE_JOB_NOT_FOUND", "Fake engine job not found.");
    }
    if (job.cancelled) {
      return {
        state: "failed",
        code: "ENGINE_JOB_CANCELLED",
        message: "Generation was cancelled.",
      };
    }
    if (this.failure) return { state: "failed", ...this.failure };

    job.polls += 1;
    if (job.polls <= this.pollsBeforeCompletion) {
      return {
        state: "generating",
        progress: job.polls / (this.pollsBeforeCompletion + 1),
        planSummary: job.plan.summary,
      };
    }

    await mkdir(this.outputDirectory, { recursive: true });
    if (!(await Bun.file(job.outputPath).exists())) {
      await Bun.write(job.outputPath, silentWav());
    }
    return {
      state: "completed",
      outputPath: job.outputPath,
      metadata: {
        durationSeconds: job.request.durationSeconds,
        bpm: job.plan.bpm,
        key: job.plan.key,
      },
    };
  }

  async analyse(
    request: EngineAudioAnalysisRequest,
    signal?: AbortSignal,
  ): Promise<{ engineJobId: string }> {
    signal?.throwIfAborted();
    const engineJobId = Bun.randomUUIDv7();
    this.analysisJobs.set(engineJobId, {
      polls: 0,
      request,
      cancelled: false,
    });
    return { engineJobId };
  }

  async analysisStatus(
    engineJobId: string,
    signal?: AbortSignal,
  ): Promise<EngineAudioAnalysisStatus> {
    signal?.throwIfAborted();
    const job = this.analysisJobs.get(engineJobId);
    if (!job) {
      throw new DomainError("ENGINE_JOB_NOT_FOUND", "Fake engine job not found.");
    }
    if (job.cancelled) {
      return {
        state: "failed",
        code: "ENGINE_JOB_CANCELLED",
        message: "Audio analysis was cancelled.",
      };
    }
    if (this.failure) return { state: "failed", ...this.failure };
    job.polls += 1;
    if (job.polls <= this.pollsBeforeCompletion) {
      return {
        state: "analysing",
        progress: job.polls / (this.pollsBeforeCompletion + 1),
      };
    }
    return {
      state: "completed",
      result: {
        caption: "Warm electronic groove with a steady pulse and layered synth textures.",
        genres: ["electronic", "downtempo"],
        durationSeconds: 30,
        bpm: 118,
        key: "A minor",
        timeSignature: "4",
        language: "en",
      },
    };
  }

  async cancel(engineJobId: string): Promise<"cancelled"> {
    const job = this.jobs.get(engineJobId) ?? this.analysisJobs.get(engineJobId);
    if (!job) {
      throw new DomainError("ENGINE_JOB_NOT_FOUND", "Fake engine job not found.");
    }
    job.cancelled = true;
    return "cancelled";
  }
}
