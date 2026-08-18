import { join } from "node:path";
import { createDiagnosticLogger } from "../../apps/server/src/diagnostics/logger";
import { AceStepEngine } from "../../apps/server/src/engine/ace-step-client";
import type { EngineAudioAnalysisStatus } from "../../apps/server/src/engine/music-engine";
import { ManagedPaths } from "../../apps/server/src/features/media/managed-paths";
import { ACE_STEP_MANIFEST } from "../../apps/server/src/features/models/manifest";
import { AceStepProcessManager } from "../../apps/server/src/features/models/process-manager";
import {
  type AceEvaluationEntry,
  aceResultsPath,
  atomicWriteJson,
  evaluationRoot,
  excerptDirectory,
  loadManifest,
  projectRoot,
} from "./lib";

const pollIntervalMs = 2_000;
const analysisTimeoutMs = 20 * 60_000;
const paths = new ManagedPaths(join(projectRoot, "data"));
const logger = createDiagnosticLogger({
  logsDirectory: paths.logsDirectory(),
  service: "music-analysis-evaluator",
});
const engine = new AceStepEngine({
  baseUrl: `http://${ACE_STEP_MANIFEST.host}:${ACE_STEP_MANIFEST.port}`,
  outputDirectory: paths.engineOutputDirectory(ACE_STEP_MANIFEST.engineId),
});
const processManager = new AceStepProcessManager({
  paths,
  installDirectory: paths.runtimeDirectory(
    `${ACE_STEP_MANIFEST.engineId}-${ACE_STEP_MANIFEST.ref}`,
  ),
  health: (signal) => engine.health(signal),
  startupTimeoutMs: 180_000,
  logger,
});

function argument(name: string): string | undefined {
  const index = Bun.argv.indexOf(name);
  return index === -1 ? undefined : Bun.argv[index + 1];
}

function positiveIntegerArgument(name: string): number | undefined {
  const value = argument(name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function emit(event: string, context: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ event, ...context }));
}

function codedError(error: unknown): { code: string; message: string } {
  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code;
    return {
      code: typeof code === "string" ? code : "EVAL_FAILED",
      message: error.message,
    };
  }
  return { code: "EVAL_FAILED", message: String(error) };
}

function delay(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

async function waitForResult(
  engineJobId: string,
  signal: AbortSignal,
): Promise<Extract<EngineAudioAnalysisStatus, { state: "completed" }>["result"]> {
  const deadline = Date.now() + analysisTimeoutMs;
  while (Date.now() <= deadline) {
    const status = await engine.analysisStatus(
      engineJobId,
      AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    );
    if (status.state === "completed") return status.result;
    if (status.state === "failed") {
      throw Object.assign(new Error(status.message), { code: status.code });
    }
    await delay(pollIntervalMs, signal);
  }
  throw Object.assign(
    new Error("ACE-Step did not finish audio analysis within twenty minutes."),
    { code: "ENGINE_ANALYSIS_TIMEOUT" },
  );
}

async function loadPriorEntries(): Promise<AceEvaluationEntry[]> {
  if (!(await Bun.file(aceResultsPath).exists())) return [];
  const prior = (await Bun.file(aceResultsPath).json()) as {
    tracks?: AceEvaluationEntry[];
  };
  return Array.isArray(prior.tracks) ? prior.tracks : [];
}

async function checkpoint(entries: AceEvaluationEntry[]) {
  await atomicWriteJson(aceResultsPath, {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    engine: {
      name: ACE_STEP_MANIFEST.displayName,
      modelId: ACE_STEP_MANIFEST.modelId,
      lmModelId: ACE_STEP_MANIFEST.lmModelId,
      ref: ACE_STEP_MANIFEST.ref,
      device: ACE_STEP_MANIFEST.device,
    },
    excerptStrategy: "middle 60 seconds",
    tracks: entries,
  });
}

if (!(await Bun.file(join(evaluationRoot, "inventory.json")).exists())) {
  throw new Error("Run `bun run eval:analysis:fetch` before the ACE evaluation.");
}

const limit = positiveIntegerArgument("--limit");
const requestedTrack = argument("--track");
const manifest = await loadManifest();
let selectedTracks = requestedTrack
  ? manifest.tracks.filter((track) => track.id === requestedTrack)
  : manifest.tracks;
if (requestedTrack && selectedTracks.length === 0) {
  throw new Error(`Track ${requestedTrack} is not in the seed manifest.`);
}
if (limit !== undefined) selectedTracks = selectedTracks.slice(0, limit);

const entries = await loadPriorEntries();
const completedIds = new Set(
  entries
    .filter((entry) => entry.status === "completed")
    .map((entry) => entry.trackId),
);
const pendingTracks = selectedTracks.filter(
  (track) => !completedIds.has(track.id),
);
if (pendingTracks.length === 0) {
  emit("eval.ace.nothing_to_do", { selected: selectedTracks.length });
  process.exit(0);
}

const abortController = new AbortController();
const interrupt = () => abortController.abort(new Error("Evaluation interrupted."));
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
let engineStartedHere = false;
let hadFailure = false;

try {
  const health = await engine
    .health(AbortSignal.timeout(2_000))
    .catch(() => ({ status: "unavailable" as const }));
  if (health.status === "ready") {
    emit("eval.ace.engine.reusing", {
      modelId: health.modelId,
      device: health.device,
    });
  } else {
    emit("eval.ace.engine.starting", {
      modelId: ACE_STEP_MANIFEST.modelId,
      lmModelId: ACE_STEP_MANIFEST.lmModelId,
    });
    await processManager.start();
    engineStartedHere = true;
  }

  for (const [index, track] of pendingTracks.entries()) {
    if (abortController.signal.aborted) break;
    const startedAt = Date.now();
    emit("eval.ace.track.started", {
      trackId: track.id,
      title: track.title,
      position: index + 1,
      total: pendingTracks.length,
    });
    let entry: AceEvaluationEntry;
    try {
      const { engineJobId } = await engine.analyse(
        { sourcePath: join(excerptDirectory, `${track.id}.wav`) },
        AbortSignal.any([
          abortController.signal,
          AbortSignal.timeout(60_000),
        ]),
      );
      const result = await waitForResult(
        engineJobId,
        abortController.signal,
      );
      const resources = engineStartedHere
        ? await processManager.resources()
        : undefined;
      entry = {
        trackId: track.id,
        status: "completed",
        elapsedSeconds: (Date.now() - startedAt) / 1_000,
        result,
        ...(resources?.memoryBytes === undefined
          ? {}
          : { memoryBytes: resources.memoryBytes }),
      };
      emit("eval.ace.track.completed", {
        trackId: track.id,
        elapsedSeconds: entry.elapsedSeconds,
        memoryBytes: entry.memoryBytes,
      });
    } catch (error) {
      const { code, message } = codedError(error);
      entry = {
        trackId: track.id,
        status: "failed",
        elapsedSeconds: (Date.now() - startedAt) / 1_000,
        error: { code, message },
      };
      hadFailure = true;
      emit("eval.ace.track.failed", { trackId: track.id, code, message });
    }

    const priorIndex = entries.findIndex(
      (candidate) => candidate.trackId === track.id,
    );
    if (priorIndex === -1) entries.push(entry);
    else entries[priorIndex] = entry;
    await checkpoint(entries);
    if (entry.status === "failed") break;
  }
} finally {
  if (engineStartedHere) {
    emit("eval.ace.engine.stopping");
    await processManager.stop().catch((error) => {
      emit("eval.ace.engine.stop_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }
  await logger.flush();
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
}

emit("eval.ace.completed", {
  outputPath: aceResultsPath,
  completed: entries.filter((entry) => entry.status === "completed").length,
  failed: entries.filter((entry) => entry.status === "failed").length,
});
if (hadFailure || abortController.signal.aborted) process.exitCode = 1;
