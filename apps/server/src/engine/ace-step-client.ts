import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { DomainError } from "@music-creator/domain";
import { z } from "zod";
import type {
  EngineCapabilities,
  EngineAudioAnalysisRequest,
  EngineAudioAnalysisStatus,
  EngineCompositionPlan,
  EngineGenerationRequest,
  EngineHealth,
  EngineJobStatus,
  MusicEngine,
} from "./music-engine";

const responseWrapperSchema = z.object({
  data: z.unknown(),
  code: z.number(),
  error: z.string().nullable().optional(),
  timestamp: z.number().optional(),
  extra: z.unknown().optional(),
});

const planResponseSchema = z.object({
  caption: z.string().min(1),
  lyrics: z.string().optional(),
  bpm: z.number().optional(),
  key_scale: z.string().optional(),
  time_signature: z.string().optional(),
  duration: z.number().positive().optional(),
  vocal_language: z.string().optional(),
});

const releaseResponseSchema = z.object({
  task_id: z.string().min(1),
  status: z.string().optional(),
  queue_position: z.number().optional(),
});

const queryResponseSchema = z.array(
  z.object({
    task_id: z.string(),
    status: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    progress: z.number().min(0).max(1).optional(),
    result: z.string().optional(),
    error: z.string().nullable().optional(),
  }),
);

const completedResultSchema = z.array(
  z.object({
    file: z.string().min(1),
    metas: z.record(z.string(), z.unknown()).optional(),
  }),
);

const optionalNumber = z.preprocess(
  (value) =>
    value === "" || value === null || value === undefined
      ? undefined
      : typeof value === "string"
        ? Number(value)
        : value,
  z.number().finite().optional(),
);

const optionalText = z.preprocess(
  (value) => (value === null || value === undefined ? undefined : String(value)),
  z.string().optional(),
);

const analysisResultSchema = z.array(
  z.object({
    status_message: z.string().optional(),
    prompt: z.string().default(""),
    genre: z.union([z.string(), z.array(z.string())]).nullable().optional(),
    bpm: optionalNumber,
    keyscale: optionalText,
    timesignature: optionalText,
    duration: optionalNumber,
    lyrics: optionalText,
    language: optionalText,
  }),
);

const modelsResponseSchema = z.object({
  object: z.literal("list"),
  data: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1).optional(),
    }),
  ),
});

const healthResponseSchema = z.object({
  status: z.string(),
  device: z.string().optional(),
  model_id: z.string().optional(),
  model: z.string().optional(),
  models_initialized: z.boolean().optional(),
  llm_initialized: z.boolean().optional(),
  loaded_model: z.string().nullable().optional(),
  loaded_lm_model: z.string().nullable().optional(),
  message: z.string().optional(),
});

function upstreamErrorMessage(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const candidate = body as { detail?: unknown; error?: unknown };
  if (typeof candidate.detail === "string" && candidate.detail.length > 0) {
    return candidate.detail;
  }
  if (typeof candidate.error === "string" && candidate.error.length > 0) {
    return candidate.error;
  }
  return undefined;
}

export interface AceStepEngineOptions {
  baseUrl: string;
  outputDirectory: string;
  fetch?: EngineFetch;
}

export type EngineFetch = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
) => Promise<Response>;

function inputLyrics(request: EngineGenerationRequest): string {
  if (request.composition === "instrumental") return "[Instrumental]";
  if (request.lyricsMode === "automatic") return "";
  return request.lyrics ?? "";
}

function outputLyrics(
  request: EngineGenerationRequest,
  plan: EngineCompositionPlan,
): string {
  if (request.composition === "instrumental") return "[Instrumental]";
  return request.lyrics ?? plan.lyrics ?? "";
}

function planSummary(plan: Omit<EngineCompositionPlan, "summary">): string {
  const attributes = [
    plan.bpm === undefined ? undefined : `${plan.bpm} BPM`,
    plan.key,
    plan.timeSignature === undefined
      ? undefined
      : `${plan.timeSignature} time`,
    `${plan.durationSeconds} seconds`,
  ].filter((value): value is string => value !== undefined);

  return `${plan.caption}. ${attributes.join(", ")}.`;
}

function errorMessageFromResult(result: string | undefined): string | undefined {
  if (!result) return undefined;
  try {
    const parsed = JSON.parse(result) as unknown;
    const item = Array.isArray(parsed) ? parsed[0] : parsed;
    if (typeof item !== "object" || item === null) return undefined;
    const candidate = item as { error?: unknown; message?: unknown };
    if (typeof candidate.error === "string") return candidate.error;
    if (typeof candidate.message === "string") return candidate.message;
  } catch {
    return undefined;
  }
  return undefined;
}

export class AceStepEngine implements MusicEngine {
  private readonly baseUrl: string;
  private readonly outputDirectory: string;
  private readonly fetchImplementation: EngineFetch;

  constructor(options: AceStepEngineOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.outputDirectory = resolve(options.outputDirectory);
    this.fetchImplementation = options.fetch ?? fetch;
  }

  async capabilities(signal?: AbortSignal): Promise<EngineCapabilities> {
    const models = await this.rawRequest(
      "/v1/models",
      modelsResponseSchema,
      { method: "GET" },
      signal,
    );
    await this.request("/v1/stats", z.unknown(), { method: "GET" }, signal);

    return {
      modes: ["create", "inspired", "remix"],
      minDurationSeconds: 10,
      maxDurationSeconds: 600,
      models: models.data.map(({ id, name }) => ({
        id: id.replace(/^acestep\//u, ""),
        name: name ?? id,
      })),
      cancellation: "unsupported",
    };
  }

  async health(signal?: AbortSignal): Promise<EngineHealth> {
    try {
      const health = await this.request(
        "/health",
        healthResponseSchema,
        { method: "GET" },
        signal,
      );
      const status = health.status.toLowerCase();
      const serviceReady = status === "ok" || status === "ready";
      const modelsReady = health.models_initialized ?? true;
      const plannerReady = health.llm_initialized ?? true;
      const modelId =
        health.model_id ?? health.model ?? health.loaded_model ?? undefined;
      return {
        status:
          serviceReady && modelsReady && plannerReady
            ? "ready"
            : serviceReady || status === "starting"
              ? "starting"
              : "unavailable",
        ...(health.device ? { device: health.device } : {}),
        ...(modelId ? { modelId } : {}),
        ...(health.message
          ? { message: health.message }
          : serviceReady && (!modelsReady || !plannerReady)
            ? { message: "ACE-Step is loading the selected model and planner." }
            : {}),
      };
    } catch (error) {
      return {
        status: "unavailable",
        message:
          error instanceof DomainError
            ? error.publicMessage
            : "ACE-Step is unavailable.",
      };
    }
  }

  async plan(
    request: EngineGenerationRequest,
    signal?: AbortSignal,
  ): Promise<EngineCompositionPlan> {
    const data = await this.request(
      "/format_input",
      planResponseSchema,
      {
        method: "POST",
        body: JSON.stringify({
          prompt: request.prompt,
          lyrics: inputLyrics(request),
          param_obj: JSON.stringify({
            duration: request.durationSeconds,
            ...(request.bpm === undefined ? {} : { bpm: request.bpm }),
            ...(request.key === undefined ? {} : { key: request.key }),
            ...(request.timeSignature === undefined
              ? {}
              : { time_signature: request.timeSignature }),
            ...(request.language === undefined
              ? {}
              : { language: request.language }),
          }),
        }),
      },
      signal,
    );
    const plan = {
      caption: data.caption,
      ...(data.lyrics ? { lyrics: data.lyrics } : {}),
      ...(data.bpm === undefined ? {} : { bpm: data.bpm }),
      ...(data.key_scale ? { key: data.key_scale } : {}),
      ...(data.time_signature
        ? { timeSignature: data.time_signature }
        : {}),
      durationSeconds: data.duration ?? request.durationSeconds,
      ...(data.vocal_language ? { language: data.vocal_language } : {}),
    };

    return { ...plan, summary: planSummary(plan) };
  }

  async generate(
    request: EngineGenerationRequest,
    plan: EngineCompositionPlan,
    signal?: AbortSignal,
  ): Promise<{ engineJobId: string }> {
    if (request.mode === "inspired" && !request.referencePath) {
      throw new DomainError(
        "ENGINE_REQUEST_INVALID",
        "Inspired generation requires a reference audio path.",
      );
    }
    if (request.mode === "remix" && !request.sourcePath) {
      throw new DomainError(
        "ENGINE_REQUEST_INVALID",
        "Remix generation requires a source audio path.",
      );
    }

    const payload = {
      prompt: request.prompt,
      lyrics: outputLyrics(request, plan),
      task_type: request.mode === "remix" ? "cover" : "text2music",
      ...(request.sourceInfluence === undefined
        ? {}
        : { audio_cover_strength: request.sourceInfluence }),
      audio_duration: request.durationSeconds,
      audio_format: "wav",
      ...(request.bpm ?? plan.bpm ? { bpm: request.bpm ?? plan.bpm } : {}),
      ...(request.key ?? plan.key
        ? { key_scale: request.key ?? plan.key }
        : {}),
      ...(request.timeSignature ?? plan.timeSignature
        ? { time_signature: request.timeSignature ?? plan.timeSignature }
        : {}),
      vocal_language: request.language ?? plan.language ?? "en",
      thinking: request.mode !== "remix" && request.quality !== "draft",
      lm_backend: "pt",
      inference_steps:
        request.quality === "draft"
          ? 4
          : request.quality === "balanced"
            ? 8
            : 12,
      batch_size: 1,
      ...(request.seed === undefined
        ? { use_random_seed: true }
        : { seed: request.seed, use_random_seed: false }),
      ...(request.modelId ? { model: request.modelId } : {}),
    };
    let body: BodyInit;
    if (request.referencePath || request.sourcePath) {
      const form = new FormData();
      for (const [key, value] of Object.entries(payload)) {
        if (value !== undefined) form.set(key, String(value));
      }
      if (request.referencePath) {
        form.set(
          "reference_audio",
          new File([Bun.file(request.referencePath)], basename(request.referencePath)),
        );
      }
      if (request.sourcePath) {
        form.set(
          "src_audio",
          new File([Bun.file(request.sourcePath)], basename(request.sourcePath)),
        );
      }
      body = form;
    } else {
      body = JSON.stringify(payload);
    }

    const result = await this.request(
      "/release_task",
      releaseResponseSchema,
      { method: "POST", body },
      signal,
    );

    return { engineJobId: result.task_id };
  }

  async status(
    engineJobId: string,
    signal?: AbortSignal,
  ): Promise<EngineJobStatus> {
    const rows = await this.request(
      "/query_result",
      queryResponseSchema,
      {
        method: "POST",
        body: JSON.stringify({ task_id_list: [engineJobId] }),
      },
      signal,
    );
    const job = rows.find((row) => row.task_id === engineJobId);
    if (!job) {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step did not return the requested job.",
      );
    }

    if (job.status === 0) {
      return {
        state: "generating",
        ...(job.progress === undefined ? {} : { progress: job.progress }),
      };
    }
    if (job.status === 2) {
      return {
        state: "failed",
        code: "ENGINE_GENERATION_FAILED",
        message:
          job.error ??
          errorMessageFromResult(job.result) ??
          "ACE-Step generation failed.",
      };
    }

    let parsedResult: z.infer<typeof completedResultSchema>;
    try {
      parsedResult = completedResultSchema.parse(JSON.parse(job.result ?? ""));
    } catch {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step returned a malformed generation result.",
      );
    }
    const result = parsedResult[0];
    if (!result) {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step returned an empty generation result.",
      );
    }

    return {
      state: "completed",
      outputPath: this.resolveOutputPath(result.file),
      metadata: result.metas ?? {},
    };
  }

  async analyse(
    request: EngineAudioAnalysisRequest,
    signal?: AbortSignal,
  ): Promise<{ engineJobId: string }> {
    if (!(await Bun.file(request.sourcePath).exists())) {
      throw new DomainError(
        "ENGINE_REQUEST_INVALID",
        "The audio file selected for analysis could not be read.",
      );
    }

    const form = new FormData();
    form.set("full_analysis_only", "true");
    form.set("lm_backend", "pt");
    if (request.modelId) form.set("model", request.modelId);
    form.set(
      "src_audio",
      new File([Bun.file(request.sourcePath)], basename(request.sourcePath)),
    );
    const result = await this.request(
      "/release_task",
      releaseResponseSchema,
      { method: "POST", body: form },
      signal,
    );
    return { engineJobId: result.task_id };
  }

  async analysisStatus(
    engineJobId: string,
    signal?: AbortSignal,
  ): Promise<EngineAudioAnalysisStatus> {
    const rows = await this.request(
      "/query_result",
      queryResponseSchema,
      {
        method: "POST",
        body: JSON.stringify({ task_id_list: [engineJobId] }),
      },
      signal,
    );
    const job = rows.find((row) => row.task_id === engineJobId);
    if (!job) {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step did not return the requested analysis job.",
      );
    }
    if (job.status === 0) {
      return {
        state: "analysing",
        ...(job.progress === undefined ? {} : { progress: job.progress }),
      };
    }
    if (job.status === 2) {
      return {
        state: "failed",
        code: "ENGINE_ANALYSIS_FAILED",
        message:
          job.error ??
          errorMessageFromResult(job.result) ??
          "ACE-Step audio analysis failed.",
      };
    }

    let parsed: z.infer<typeof analysisResultSchema>;
    try {
      parsed = analysisResultSchema.parse(JSON.parse(job.result ?? ""));
    } catch {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step returned a malformed audio analysis result.",
      );
    }
    const result = parsed[0];
    if (!result) {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step returned an empty audio analysis result.",
      );
    }
    const genres = Array.isArray(result.genre)
      ? result.genre
      : result.genre
        ? result.genre.split(/[,;]\s*/u)
        : [];
    return {
      state: "completed",
      result: {
        caption: result.prompt.trim() || "Audio analysis complete.",
        genres: genres.map((genre) => genre.trim()).filter(Boolean),
        durationSeconds: result.duration ?? 0,
        ...(result.bpm === undefined ? {} : { bpm: result.bpm }),
        ...(result.keyscale?.trim() ? { key: result.keyscale.trim() } : {}),
        ...(result.timesignature?.trim()
          ? { timeSignature: result.timesignature.trim() }
          : {}),
        ...(result.lyrics?.trim() ? { lyrics: result.lyrics.trim() } : {}),
        ...(result.language?.trim() && result.language !== "unknown"
          ? { language: result.language.trim() }
          : {}),
      },
    };
  }

  async cancel(_engineJobId: string): Promise<"unsupported"> {
    return "unsupported";
  }

  private async request<T>(
    path: string,
    dataSchema: z.ZodType<T>,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<T> {
    const { response, body } = await this.fetchJson(path, init, signal);
    if (!response.ok) {
      const upstreamMessage = upstreamErrorMessage(body);
      throw new DomainError(
        "ENGINE_API_ERROR",
        "ACE-Step rejected the request.",
        {
          status: response.status,
          ...(upstreamMessage ? { upstreamMessage } : {}),
        },
      );
    }
    const wrapper = responseWrapperSchema.safeParse(body);
    if (!wrapper.success) {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step returned a malformed response wrapper.",
      );
    }
    if (wrapper.data.code !== 200 || wrapper.data.error) {
      throw new DomainError(
        "ENGINE_API_ERROR",
        "ACE-Step rejected the request.",
        {
          status: response.status,
          code: wrapper.data.code,
          ...(wrapper.data.error
            ? { upstreamMessage: wrapper.data.error }
            : {}),
        },
      );
    }

    const data = dataSchema.safeParse(wrapper.data.data);
    if (!data.success) {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step returned malformed response data.",
      );
    }
    return data.data;
  }

  private async rawRequest<T>(
    path: string,
    schema: z.ZodType<T>,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<T> {
    const { response, body } = await this.fetchJson(path, init, signal);
    if (!response.ok) {
      throw new DomainError(
        "ENGINE_API_ERROR",
        "ACE-Step rejected the request.",
        { status: response.status },
      );
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step returned malformed response data.",
      );
    }
    return parsed.data;
  }

  private async fetchJson(
    path: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<{ response: Response; body: unknown }> {
    let response: Response;
    try {
      response = await this.fetchImplementation(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          accept: "application/json",
          ...(init.body && !(init.body instanceof FormData)
            ? { "content-type": "application/json" }
            : {}),
          ...init.headers,
        },
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      throw new DomainError(
        "ENGINE_UNAVAILABLE",
        "ACE-Step could not be reached on the local machine.",
        { reason: error instanceof Error ? error.message : String(error) },
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new DomainError(
        "ENGINE_RESPONSE_INVALID",
        "ACE-Step returned a non-JSON response.",
        { status: response.status },
      );
    }
    return { response, body };
  }

  private resolveOutputPath(file: string): string {
    let candidate = file;
    if (file.startsWith("/v1/audio?") || /^https?:\/\//u.test(file)) {
      const url = new URL(file, this.baseUrl);
      if (url.pathname !== "/v1/audio") {
        throw this.invalidOutputPath();
      }
      candidate = url.searchParams.get("path") ?? "";
    }
    if (!isAbsolute(candidate)) throw this.invalidOutputPath();

    const resolvedPath = resolve(candidate);
    const pathFromRoot = relative(this.outputDirectory, resolvedPath);
    if (
      pathFromRoot.length === 0 ||
      pathFromRoot === ".." ||
      pathFromRoot.startsWith(`..${sep}`) ||
      isAbsolute(pathFromRoot)
    ) {
      throw this.invalidOutputPath();
    }
    return resolvedPath;
  }

  private invalidOutputPath(): DomainError {
    return new DomainError(
      "ENGINE_OUTPUT_PATH_INVALID",
      "ACE-Step returned an output path outside its managed directory.",
    );
  }
}
