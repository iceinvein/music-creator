import { mkdir, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface ReferenceTags {
  genre: string[];
  instrument: string[];
  moodTheme: string[];
}

export interface SeedTrack {
  id: string;
  title: string;
  artist: string;
  durationSeconds: number;
  trackUrl: string;
  downloadUrl: string;
  license: string;
  licenseUrl: string;
  vocalPresence: "vocal" | "instrumental";
  tags: ReferenceTags;
  captions: string[];
}

export interface SeedManifest {
  schemaVersion: number;
  name: string;
  excerpt: {
    strategy: "middle";
    durationSeconds: number;
  };
  source: {
    name: string;
    recordUrl: string;
    datasetLicense: string;
    metadataFiles: Array<{ name: string; md5: string }>;
  };
  tracks: SeedTrack[];
}

export interface AnalysisResult {
  caption: string;
  genres: string[];
  durationSeconds: number;
  bpm?: number;
  key?: string;
  timeSignature?: string;
  lyrics?: string;
  language?: string;
}

export interface AceEvaluationEntry {
  trackId: string;
  status: "completed" | "failed";
  elapsedSeconds: number;
  result?: AnalysisResult;
  error?: { code: string; message: string };
  memoryBytes?: number;
}

export interface BaselineEntry {
  trackId: string;
  durationSeconds: number;
  bpm: number;
  bpmConfidence: number;
  key: string;
  scale: string;
  keyStrength: number;
  dynamicComplexity: number;
  loudness: number;
}

export const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
export const evaluationRoot = join(
  projectRoot,
  "data",
  "evaluation",
  "music-analysis",
);
export const audioDirectory = join(evaluationRoot, "audio");
export const excerptDirectory = join(evaluationRoot, "excerpts");
export const sourceDirectory = join(evaluationRoot, "sources");
export const aceResultsPath = join(evaluationRoot, "ace-results.json");
export const baselineResultsPath = join(
  evaluationRoot,
  "baseline-results.json",
);
export const inventoryPath = join(evaluationRoot, "inventory.json");
export const manifestPath = join(
  projectRoot,
  "evaluation",
  "music-analysis",
  "seed-manifest.json",
);

export async function loadManifest(): Promise<SeedManifest> {
  const manifest = (await Bun.file(manifestPath).json()) as SeedManifest;
  if (manifest.schemaVersion !== 1 || manifest.tracks.length === 0) {
    throw new Error("The music-analysis seed manifest is invalid.");
  }
  return manifest;
}

export async function atomicWriteJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${process.pid}.tmp`;
  await Bun.write(temporaryPath, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporaryPath, path);
}

export function normaliseLabel(value: string): string {
  return value.toLocaleLowerCase("en").replace(/[^a-z0-9]+/gu, "");
}

const labelAliases: Record<string, string[]> = {
  acousticguitar: ["acoustic guitar", "fingerstyle", "fingerpicking"],
  chilloutlounge: ["chillout", "lounge"],
  choirs: ["choir", "backing vocals", "background vocals"],
  computer: ["computer", "electronic", "synth"],
  drum: ["drum", "drums", "drumkit", "percussion"],
  electricguitar: ["electric guitar", "guitar solo"],
  electricpiano: ["electric piano", "rhodes"],
  electroambient: ["electro ambient", "electronic ambient"],
  heavymetal: ["heavy metal"],
  hiphop: ["hip hop"],
  instrumentalrock: ["instrumental rock"],
  popfolk: ["pop folk", "folk pop"],
  poprock: ["pop rock"],
  rnb: ["rnb", "r&b", "rhythm and blues"],
  singersongwriter: ["singer songwriter"],
  string: ["string", "strings"],
  synthesizer: ["synthesizer", "synth"],
  tubularbell: ["tubular bell", "bells"],
};

export function labelAppears(label: string, text: string): boolean {
  const normalisedText = normaliseLabel(text);
  const variants = [label, ...(labelAliases[label] ?? [])];
  return variants.some((variant) =>
    normalisedText.includes(normaliseLabel(variant)),
  );
}

export function tagCoverage(labels: string[], text: string) {
  const matched = labels.filter((label) => labelAppears(label, text));
  return {
    matched,
    missed: labels.filter((label) => !matched.includes(label)),
    ratio: labels.length === 0 ? undefined : matched.length / labels.length,
  };
}

export function octaveAdjustedTempoError(
  candidate: number,
  baseline: number,
): number {
  if (!(candidate > 0) || !(baseline > 0)) return Number.POSITIVE_INFINITY;
  return (
    Math.min(
      Math.abs(candidate - baseline),
      Math.abs(candidate / 2 - baseline),
      Math.abs(candidate * 2 - baseline),
    ) / baseline
  );
}

export function mean(values: Array<number | undefined>): number | undefined {
  const present = values.filter((value): value is number => value !== undefined);
  return present.length === 0
    ? undefined
    : present.reduce((sum, value) => sum + value, 0) / present.length;
}

export function keyScaleAgreement(
  candidate: string | undefined,
  key: string,
  scale: string,
): boolean | undefined {
  if (!candidate) return undefined;
  const pitchClasses: Record<string, number> = {
    c: 0,
    "c#": 1,
    db: 1,
    d: 2,
    "d#": 3,
    eb: 3,
    e: 4,
    f: 5,
    "f#": 6,
    gb: 6,
    g: 7,
    "g#": 8,
    ab: 8,
    a: 9,
    "a#": 10,
    bb: 10,
    b: 11,
  };
  const parse = (value: string) => {
    const normalised = value.toLocaleLowerCase("en").replaceAll("♭", "b");
    const match = /\b([a-g](?:#|b)?)(?:\s+|$)/u.exec(normalised);
    const mode = /\bminor\b/u.test(normalised)
      ? "minor"
      : /\bmajor\b/u.test(normalised)
        ? "major"
        : undefined;
    const pitch = match?.[1] ? pitchClasses[match[1]] : undefined;
    return pitch === undefined || !mode ? undefined : { pitch, mode };
  };
  const parsedCandidate = parse(candidate);
  const parsedBaseline = parse(`${key} ${scale}`);
  if (!parsedCandidate || !parsedBaseline) return undefined;
  return (
    parsedCandidate.pitch === parsedBaseline.pitch &&
    parsedCandidate.mode === parsedBaseline.mode
  );
}

export function detectedVocalPresence(
  result: AnalysisResult,
): "vocal" | "instrumental" | undefined {
  const unbracketedLyrics = (result.lyrics ?? "")
    .replace(/\[[^\]]+\]/gu, " ")
    .replace(/[^a-z]+/giu, "")
    .trim();
  if (unbracketedLyrics.length >= 8) return "vocal";
  if (/\b(vocal|vocals|voice|singer|sung|rapper|rapping)\b/iu.test(result.caption)) {
    return "vocal";
  }
  if (
    result.lyrics?.trim() ||
    /\binstrumental\b/iu.test(result.caption)
  ) {
    return "instrumental";
  }
  return undefined;
}

export function formatPercent(value: number | undefined): string {
  return value === undefined ? "n/a" : `${Math.round(value * 100)}%`;
}
