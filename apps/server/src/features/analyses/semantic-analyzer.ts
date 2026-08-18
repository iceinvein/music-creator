import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DomainError, type AudioAnalysisResult } from "@music-creator/domain";
import { z } from "zod";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "../../diagnostics/logger";
import type {
  AudioAnalysisEngine,
  EngineAudioAnalysisRequest,
  EngineAudioAnalysisStatus,
} from "../../engine/music-engine";
import type { ManagedPaths } from "../media/managed-paths";
import {
  SEMANTIC_ANALYSIS_MANIFEST,
  type SemanticModelAsset,
} from "./semantic-model-manifest";

const predictionSchema = z.object({
  label: z.string().min(1),
  score: z.number().finite().min(0).max(1),
});

const workerResultSchema = z.object({
  schemaVersion: z.literal(1),
  durationSeconds: z.number().finite().positive(),
  bpm: z.number().finite().positive(),
  bpmConfidence: z.number().finite(),
  key: z.string().min(1),
  scale: z.enum(["major", "minor"]),
  keyStrength: z.number().finite(),
  dynamicComplexity: z.number().finite(),
  loudness: z.number().finite(),
  styles: z.array(predictionSchema).min(1),
  instruments: z.array(predictionSchema).min(1),
  moods: z.array(predictionSchema).min(1),
});

export type SemanticWorkerResult = z.infer<typeof workerResultSchema>;

export interface SemanticWorkerInvocation {
  uvCommand: string;
  workerPath: string;
  audioPath: string;
  modelDirectory: string;
  signal: AbortSignal;
}

export type SemanticWorkerRunner = (
  invocation: SemanticWorkerInvocation,
) => Promise<string>;

export type SemanticModelFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface SemanticAudioAnalyzerOptions {
  paths: ManagedPaths;
  uvCommand?: string;
  workerPath?: string;
  assets?: readonly SemanticModelAsset[];
  fetch?: SemanticModelFetch;
  runWorker?: SemanticWorkerRunner;
  logger?: DiagnosticLogger;
}

interface SemanticAnalysisJob {
  controller: AbortController;
  cancelled: boolean;
  status: EngineAudioAnalysisStatus;
  completion?: Promise<void>;
}

const maximumWorkerOutputBytes = 1024 * 1024;
const maximumWorkerDiagnosticBytes = 8 * 1024;

function spawnWorker(invocation: SemanticWorkerInvocation) {
  return Bun.spawn(
    [
      invocation.uvCommand,
      "run",
      "--isolated",
      "--python",
      SEMANTIC_ANALYSIS_MANIFEST.python,
      "--with",
      SEMANTIC_ANALYSIS_MANIFEST.pythonPackage,
      "python",
      invocation.workerPath,
      "--audio",
      invocation.audioPath,
      "--models",
      invocation.modelDirectory,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
}

async function boundedText(
  stream: ReadableStream<Uint8Array>,
  maximumBytes: number,
) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output = (output + decoder.decode(value, { stream: true })).slice(
      -maximumBytes,
    );
  }
  return (output + decoder.decode()).slice(-maximumBytes);
}

export const runSemanticWorker: SemanticWorkerRunner = async (invocation) => {
  let child: ReturnType<typeof spawnWorker>;
  try {
    child = spawnWorker(invocation);
  } catch (error) {
    throw new DomainError(
      "ANALYSIS_WORKER_UNAVAILABLE",
      "The local music-analysis worker could not be started.",
      { error },
    );
  }

  const abort = () => child.kill("SIGTERM");
  invocation.signal.addEventListener("abort", abort, { once: true });
  try {
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      boundedText(child.stdout, maximumWorkerOutputBytes),
      boundedText(child.stderr, maximumWorkerDiagnosticBytes),
    ]);
    invocation.signal.throwIfAborted();
    if (exitCode !== 0) {
      throw new DomainError(
        "ANALYSIS_WORKER_FAILED",
        "The local music-analysis worker failed.",
        { exitCode, stderr },
      );
    }
    return stdout;
  } finally {
    invocation.signal.removeEventListener("abort", abort);
  }
};

async function sha256(path: string): Promise<string | undefined> {
  const file = Bun.file(path);
  if (!(await file.exists())) return undefined;
  const hasher = new Bun.CryptoHasher("sha256");
  const reader = file.stream().getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    hasher.update(value);
  }
  return hasher.digest("hex");
}

async function streamDownload(
  response: Response,
  destination: string,
  signal: AbortSignal,
) {
  if (!response.body) {
    throw new DomainError(
      "ANALYSIS_MODEL_DOWNLOAD_FAILED",
      "A music-analysis model download returned no data.",
    );
  }
  const writer = Bun.file(destination).writer();
  const reader = response.body.getReader();
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      writer.write(value);
    }
    await writer.end();
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    await Promise.resolve(writer.end()).catch(() => undefined);
    throw error;
  }
}

const instrumentLabels: Record<string, string> = {
  acousticbassguitar: "acoustic bass guitar",
  acousticguitar: "acoustic guitar",
  classicalguitar: "classical guitar",
  doublebass: "double bass",
  drummachine: "drum machine",
  electricguitar: "electric guitar",
  electricpiano: "electric piano",
  pipeorgan: "pipe organ",
};

function readableInstrument(label: string) {
  return instrumentLabels[label] ?? label;
}

function readableStyle(label: string) {
  return label.split("---").at(-1)?.trim().toLocaleLowerCase("en") ?? label;
}

function naturalList(values: string[]) {
  if (values.length < 2) return values[0] ?? "";
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, and ${values.at(-1)}`;
}

function significantStyles(predictions: SemanticWorkerResult["styles"]) {
  const cutoff = Math.max(0.08, (predictions[0]?.score ?? 0) * 0.25);
  const selected: string[] = [];
  for (const prediction of predictions) {
    if (prediction.score < cutoff || selected.length >= 3) break;
    const label = readableStyle(prediction.label);
    if (selected.includes(label)) continue;
    if (
      label === "industrial" &&
      selected.some((candidate) => candidate.startsWith("industrial "))
    ) {
      continue;
    }
    selected.push(label);
  }
  return selected.length > 0
    ? selected
    : [readableStyle(predictions[0]?.label ?? "music")];
}

function significantInstruments(
  predictions: SemanticWorkerResult["instruments"],
) {
  const cutoff = Math.max(0.15, (predictions[0]?.score ?? 0) * 0.28);
  const selected = predictions
    .filter((prediction) => prediction.score >= cutoff)
    .map((prediction) => readableInstrument(prediction.label));
  if (selected.includes("electric guitar")) {
    return selected.filter((label) => label !== "guitar").slice(0, 4);
  }
  return selected.slice(0, 4);
}

const moodThemeLabels = new Set([
  "action",
  "adventure",
  "advertising",
  "background",
  "ballad",
  "children",
  "christmas",
  "commercial",
  "corporate",
  "documentary",
  "drama",
  "dream",
  "film",
  "game",
  "holiday",
  "love",
  "movie",
  "nature",
  "party",
  "retro",
  "soundscape",
  "space",
  "sport",
  "summer",
  "trailer",
  "travel",
]);

function significantMoods(predictions: SemanticWorkerResult["moods"]) {
  const cutoff = Math.max(0.05, (predictions[0]?.score ?? 0) * 0.2);
  return predictions
    .filter((prediction) => prediction.score >= cutoff)
    .filter((prediction) => !moodThemeLabels.has(prediction.label))
    .map((prediction) => prediction.label)
    .slice(0, 2);
}

function indefiniteArticle(value: string) {
  return /^[aeiou]/iu.test(value) ? "An" : "A";
}

function pulseCharacter(moods: string[]) {
  if (
    moods.some((mood) =>
      ["calm", "meditative", "relaxing", "slow", "soft"].includes(mood),
    )
  ) {
    return "unhurried";
  }
  if (
    moods.some((mood) =>
      ["energetic", "fast", "heavy", "powerful", "upbeat"].includes(mood),
    )
  ) {
    return "driving";
  }
  return "steady";
}

function creativeInstrumentPalette(
  instruments: string[],
  genres: string[],
  moods: string[],
) {
  const guitarDriven = genres.some((genre) =>
    /(?:rock|metal|punk|grunge)/u.test(genre),
  );
  const forceful = moods.some((mood) =>
    ["energetic", "fast", "heavy", "powerful", "upbeat"].includes(mood),
  );
  const restrained = moods.some((mood) =>
    ["calm", "meditative", "relaxing", "slow", "soft"].includes(mood),
  );
  const dark = moods.includes("dark");
  const priority = [
    "electric guitar",
    "guitar",
    "drums",
    "bass",
    "synthesizer",
  ];
  const ordered = guitarDriven
    ? [...instruments].sort((left, right) => {
        const leftPriority = priority.indexOf(left);
        const rightPriority = priority.indexOf(right);
        return (
          (leftPriority < 0 ? priority.length : leftPriority) -
          (rightPriority < 0 ? priority.length : rightPriority)
        );
      })
    : instruments;
  return ordered.map((instrument) => {
    if (instrument === "electric guitar" && guitarDriven) {
      return "distorted electric-guitar riffs";
    }
    if (instrument === "drums") {
      if (forceful) return "driving drums";
      if (restrained) return "restrained drums";
    }
    if (instrument === "bass") {
      return forceful || dark ? "weighty bass" : "supportive bass";
    }
    if (instrument === "synthesizer") {
      return dark ? "tense synthesizer layers" : "layered synthesizers";
    }
    if (instrument === "keyboard") return "textural keyboard layers";
    if (instrument === "drum machine") return "programmed percussion";
    return instrument;
  });
}

function suggestedPrompts(
  genres: string[],
  instruments: string[],
  moods: string[],
  bpm: number,
  key: string,
) {
  const mood = naturalList(moods);
  const style = naturalList(genres);
  const describedMood = mood
    ? `${indefiniteArticle(mood).toLocaleLowerCase("en")} ${mood}`
    : "";
  const inspiredOpening =
    mood && style
      ? `Create an original track blending ${style} with ${describedMood} mood.`
      : mood
        ? `Create an original track with ${describedMood} mood.`
        : `Create an original track in ${style}.`;
  const remixCharacter =
    mood && style
      ? `${style} production with ${describedMood} mood`
      : style
        ? `${style} production`
        : `production with ${describedMood} mood`;
  const creativePalette = creativeInstrumentPalette(
    instruments,
    genres,
    moods,
  );
  const palette =
    instruments.length > 0
      ? `Center the arrangement on ${naturalList(creativePalette)}.`
      : "Build an arrangement that develops the reference's rhythmic and tonal palette.";
  const remixPalette =
    instruments.length > 0
      ? `Bring ${naturalList(instruments)} to the front of the arrangement.`
      : "Bring the reference's defining rhythmic and tonal elements forward.";
  const pulse = `${pulseCharacter(moods)} ${Math.round(bpm)} BPM pulse in ${key}`;
  return {
    inspired: [
      inspiredOpening,
      palette,
      `Keep a ${pulse}.`,
      "Move from a focused opening into an escalating main section, a contrasting breakdown, and a decisive finish.",
      "Use fresh melodies and rhythms while preserving the source's weight, momentum, and sonic texture.",
    ].join(" "),
    remix: [
      `Rework the attached audio as a focused ${remixCharacter}.`,
      remixPalette,
      `Keep the ${pulse}.`,
      "Preserve recognizable motifs and timing while reshaping the dynamics, section contrast, and finish.",
    ].join(" "),
  };
}

export function semanticAnalysisResult(
  worker: SemanticWorkerResult,
): AudioAnalysisResult {
  const genres = significantStyles(worker.styles);
  const instruments = significantInstruments(worker.instruments);
  const moods = significantMoods(worker.moods);
  const subject = [
    moods.length > 0 ? naturalList(moods) : undefined,
    naturalList(genres),
    "track",
  ]
    .filter((value): value is string => Boolean(value))
    .join(" ");
  const features =
    instruments.length > 0
      ? ` featuring ${naturalList(instruments)}`
      : "";
  const bpm = Math.round(worker.bpm);
  const key = `${worker.key} ${worker.scale}`;
  return {
    caption: `${indefiniteArticle(subject)} ${subject}${features}. It moves at approximately ${bpm} BPM in ${key}.`,
    genres,
    durationSeconds: worker.durationSeconds,
    suggestedPrompts: suggestedPrompts(
      genres,
      instruments,
      moods,
      worker.bpm,
      key,
    ),
    bpm: worker.bpm,
    key,
  };
}

export class SemanticAudioAnalyzer implements AudioAnalysisEngine {
  private readonly paths: ManagedPaths;
  private readonly uvCommand: string;
  private readonly workerPath: string;
  private readonly modelDirectory: string;
  private readonly assets: readonly SemanticModelAsset[];
  private readonly fetchImplementation: SemanticModelFetch;
  private readonly workerRunner: SemanticWorkerRunner;
  private readonly logger: DiagnosticLogger;
  private readonly jobs = new Map<string, SemanticAnalysisJob>();
  private readonly active = new Set<Promise<void>>();
  private installation: Promise<void> | undefined;

  constructor(options: SemanticAudioAnalyzerOptions) {
    this.paths = options.paths;
    this.uvCommand = options.uvCommand ?? "uv";
    this.workerPath =
      options.workerPath ??
      fileURLToPath(new URL("./semantic-worker.py", import.meta.url));
    this.modelDirectory = this.paths.runtimeDirectory(
      SEMANTIC_ANALYSIS_MANIFEST.runtimeId,
    );
    this.assets = options.assets ?? SEMANTIC_ANALYSIS_MANIFEST.assets;
    this.fetchImplementation = options.fetch ?? fetch;
    this.workerRunner = options.runWorker ?? runSemanticWorker;
    this.logger = options.logger ?? noopDiagnosticLogger;
  }

  async analyse(
    request: EngineAudioAnalysisRequest,
    signal?: AbortSignal,
  ): Promise<{ engineJobId: string }> {
    const sourcePath = this.paths.assertManaged(request.sourcePath);
    if (!(await Bun.file(sourcePath).exists())) {
      throw new DomainError(
        "ENGINE_REQUEST_INVALID",
        "The audio file selected for analysis could not be read.",
      );
    }
    signal?.throwIfAborted();
    const engineJobId = Bun.randomUUIDv7();
    const controller = new AbortController();
    const job: SemanticAnalysisJob = {
      controller,
      cancelled: false,
      status: { state: "analysing", progress: 0.02 },
    };
    this.jobs.set(engineJobId, job);
    const task = this.run(engineJobId, job, sourcePath).finally(() => {
      this.active.delete(task);
    });
    job.completion = task;
    this.active.add(task);
    return { engineJobId };
  }

  async analysisStatus(
    engineJobId: string,
    signal?: AbortSignal,
  ): Promise<EngineAudioAnalysisStatus> {
    signal?.throwIfAborted();
    const job = this.jobs.get(engineJobId);
    if (!job) {
      throw new DomainError(
        "ENGINE_JOB_NOT_FOUND",
        "Music-analysis job not found.",
      );
    }
    return job.status;
  }

  async cancel(engineJobId: string): Promise<"cancelled" | "unsupported"> {
    const job = this.jobs.get(engineJobId);
    if (!job) return "unsupported";
    if (job.status.state === "completed" || job.status.state === "failed") {
      return "unsupported";
    }
    job.cancelled = true;
    job.controller.abort(new Error("Music analysis cancelled."));
    job.status = {
      state: "failed",
      code: "ANALYSIS_CANCELLED",
      message: "Music analysis was cancelled.",
    };
    await job.completion;
    return "cancelled";
  }

  async shutdown(): Promise<void> {
    for (const [engineJobId, job] of this.jobs) {
      if (job.status.state === "queued" || job.status.state === "analysing") {
        await this.cancel(engineJobId);
      }
    }
    await Promise.allSettled(this.active);
  }

  private async run(
    engineJobId: string,
    job: SemanticAnalysisJob,
    sourcePath: string,
  ) {
    const startedAt = Date.now();
    try {
      await this.ensureAssets(job.controller.signal, (progress) => {
        if (!job.cancelled) {
          job.status = { state: "analysing", progress: 0.05 + progress * 0.2 };
        }
      });
      if (job.cancelled) return;
      job.status = { state: "analysing", progress: 0.3 };
      const stdout = await this.workerRunner({
        uvCommand: this.uvCommand,
        workerPath: this.workerPath,
        audioPath: sourcePath,
        modelDirectory: this.modelDirectory,
        signal: job.controller.signal,
      });
      if (job.cancelled) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        throw new DomainError(
          "ANALYSIS_RESPONSE_INVALID",
          "The local music-analysis worker returned malformed output.",
        );
      }
      const result = semanticAnalysisResult(workerResultSchema.parse(parsed));
      job.status = { state: "completed", result };
      await this.logger
        .write({
          level: "info",
          event: "analysis.semantic.completed",
          context: {
            engineJobId,
            elapsedMs: Date.now() - startedAt,
            model: SEMANTIC_ANALYSIS_MANIFEST.displayName,
            bpm: result.bpm,
            key: result.key,
            genres: result.genres,
          },
        })
        .catch(() => undefined);
    } catch (error) {
      if (job.cancelled) return;
      const domainError =
        error instanceof DomainError
          ? error
          : new DomainError(
              "ANALYSIS_WORKER_FAILED",
              "The local music-analysis worker failed.",
              { error },
            );
      job.status = {
        state: "failed",
        code: domainError.code,
        message: domainError.publicMessage,
      };
      await this.logger
        .write({
          level: "error",
          event: "analysis.semantic.failed",
          context: {
            engineJobId,
            elapsedMs: Date.now() - startedAt,
            error: domainError,
          },
        })
        .catch(() => undefined);
    }
  }

  private ensureAssets(
    signal: AbortSignal,
    onProgress: (progress: number) => void,
  ) {
    if (!this.installation) {
      this.installation = this.installAssets(signal, onProgress).catch(
        (error) => {
          this.installation = undefined;
          throw error;
        },
      );
    }
    return this.installation;
  }

  private async installAssets(
    signal: AbortSignal,
    onProgress: (progress: number) => void,
  ) {
    await mkdir(this.modelDirectory, { recursive: true });
    for (const [index, asset] of this.assets.entries()) {
      signal.throwIfAborted();
      const destination = join(this.modelDirectory, asset.fileName);
      if ((await sha256(destination)) !== asset.sha256) {
        const temporaryPath = `${destination}.${process.pid}.part`;
        await rm(temporaryPath, { force: true });
        const response = await this.fetchImplementation(asset.url, {
          signal,
          redirect: "follow",
          headers: { "user-agent": "music-creator-semantic-analysis/1" },
        });
        if (!response.ok) {
          throw new DomainError(
            "ANALYSIS_MODEL_DOWNLOAD_FAILED",
            "A required music-analysis model could not be downloaded.",
            { fileName: asset.fileName, status: response.status },
          );
        }
        try {
          await streamDownload(response, temporaryPath, signal);
          const downloadedSha256 = await sha256(temporaryPath);
          if (downloadedSha256 !== asset.sha256) {
            throw new DomainError(
              "ANALYSIS_MODEL_CHECKSUM_FAILED",
              "A downloaded music-analysis model failed verification.",
              { fileName: asset.fileName },
            );
          }
          await rename(temporaryPath, destination);
        } finally {
          await rm(temporaryPath, { force: true });
        }
      }
      onProgress((index + 1) / Math.max(this.assets.length, 1));
    }
    await this.logger
      .write({
        level: "info",
        event: "analysis.semantic.assets_ready",
        context: {
          model: SEMANTIC_ANALYSIS_MANIFEST.displayName,
          assets: this.assets.length,
        },
      })
      .catch(() => undefined);
  }
}
