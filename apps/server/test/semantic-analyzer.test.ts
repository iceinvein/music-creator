import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { ManagedPaths } from "../src/features/media/managed-paths";
import {
  SemanticAudioAnalyzer,
  semanticAnalysisResult,
  type SemanticWorkerResult,
} from "../src/features/analyses/semantic-analyzer";

const temporaryDirectories: string[] = [];

function workerResult(): SemanticWorkerResult {
  return {
    schemaVersion: 1,
    durationSeconds: 60,
    bpm: 107.2,
    bpmConfidence: 3,
    key: "E",
    scale: "minor",
    keyStrength: 0.77,
    dynamicComplexity: 1.3,
    loudness: -14,
    styles: [
      { label: "Rock---Industrial Metal", score: 0.8 },
      { label: "Rock---Industrial", score: 0.6 },
      { label: "Rock---Hard Rock", score: 0.4 },
      { label: "Electronic---Synth-pop", score: 0.05 },
    ],
    instruments: [
      { label: "electricguitar", score: 0.7 },
      { label: "guitar", score: 0.6 },
      { label: "drums", score: 0.5 },
      { label: "accordion", score: 0.1 },
    ],
    moods: [
      { label: "energetic", score: 0.8 },
      { label: "sport", score: 0.4 },
      { label: "action", score: 0.35 },
      { label: "dark", score: 0.3 },
      { label: "happy", score: 0.02 },
    ],
  };
}

async function context() {
  const root = mkdtempSync(join(tmpdir(), "music-creator-semantic-"));
  temporaryDirectories.push(root);
  const paths = new ManagedPaths(root);
  const sourcePath = paths.stagingFile("source.wav");
  await Bun.write(sourcePath, "audio fixture");
  return { paths, sourcePath };
}

async function completedStatus(analyzer: SemanticAudioAnalyzer, id: string) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await analyzer.analysisStatus(id);
    if (status.state === "completed" || status.state === "failed") return status;
    await Bun.sleep(1);
  }
  throw new Error("Semantic analysis test did not complete.");
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("semantic audio analysis", () => {
  it("builds a grounded deterministic description", () => {
    const result = semanticAnalysisResult(workerResult());
    expect(result).toEqual({
      caption:
        "An energetic and dark industrial metal and hard rock track featuring electric guitar and drums. It moves at approximately 107 BPM in E minor.",
      genres: ["industrial metal", "hard rock"],
      durationSeconds: 60,
      suggestedPrompts: {
        inspired:
          "Create an original track blending industrial metal and hard rock with an energetic and dark mood. Center the arrangement on distorted electric-guitar riffs and driving drums. Keep a driving 107 BPM pulse in E minor. Move from a focused opening into an escalating main section, a contrasting breakdown, and a decisive finish. Use fresh melodies and rhythms while preserving the source's weight, momentum, and sonic texture.",
        remix:
          "Rework the attached audio as a focused industrial metal and hard rock production with an energetic and dark mood. Bring electric guitar and drums to the front of the arrangement. Keep the driving 107 BPM pulse in E minor. Preserve recognizable motifs and timing while reshaping the dynamics, section contrast, and finish.",
      },
      bpm: 107.2,
      key: "E minor",
    });
    expect(result.suggestedPrompts?.inspired.length).toBeLessThanOrEqual(512);
  });

  it("runs analysis without a generation engine", async () => {
    const fixture = await context();
    const analyzer = new SemanticAudioAnalyzer({
      paths: fixture.paths,
      assets: [],
      async runWorker(invocation) {
        expect(invocation.audioPath).toBe(fixture.sourcePath);
        return JSON.stringify(workerResult());
      },
    });

    const submitted = await analyzer.analyse({ sourcePath: fixture.sourcePath });
    await expect(completedStatus(analyzer, submitted.engineJobId)).resolves.toEqual({
      state: "completed",
      result: semanticAnalysisResult(workerResult()),
    });
  });

  it("cancels an active worker", async () => {
    const fixture = await context();
    const analyzer = new SemanticAudioAnalyzer({
      paths: fixture.paths,
      assets: [],
      runWorker: ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    });

    const submitted = await analyzer.analyse({ sourcePath: fixture.sourcePath });
    await Bun.sleep(1);
    await expect(analyzer.cancel(submitted.engineJobId)).resolves.toBe(
      "cancelled",
    );
    await expect(analyzer.analysisStatus(submitted.engineJobId)).resolves.toEqual({
      state: "failed",
      code: "ANALYSIS_CANCELLED",
      message: "Music analysis was cancelled.",
    });
    await analyzer.shutdown();
  });

  it("rejects model assets that fail their pinned checksum", async () => {
    const fixture = await context();
    const analyzer = new SemanticAudioAnalyzer({
      paths: fixture.paths,
      assets: [
        {
          fileName: "model.pb",
          url: "https://models.example/model.pb",
          sha256: "0".repeat(64),
        },
      ],
      fetch: async () => new Response("unexpected model"),
      async runWorker() {
        return JSON.stringify(workerResult());
      },
    });

    const submitted = await analyzer.analyse({ sourcePath: fixture.sourcePath });
    await expect(completedStatus(analyzer, submitted.engineJobId)).resolves.toEqual({
      state: "failed",
      code: "ANALYSIS_MODEL_CHECKSUM_FAILED",
      message: "A downloaded music-analysis model failed verification.",
    });
  });
});
