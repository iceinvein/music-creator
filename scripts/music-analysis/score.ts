import { join } from "node:path";
import {
  type AceEvaluationEntry,
  type BaselineEntry,
  aceResultsPath,
  baselineResultsPath,
  detectedVocalPresence,
  formatPercent,
  loadManifest,
  mean,
  keyScaleAgreement,
  octaveAdjustedTempoError,
  projectRoot,
  tagCoverage,
} from "./lib";

interface ResultsDocument<T> {
  tracks: T[];
}

function markdown(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ").trim();
}

function compact(value: string, maximum = 100): string {
  const normalised = value.replace(/\s+/gu, " ").trim();
  return normalised.length <= maximum
    ? normalised
    : `${normalised.slice(0, maximum - 1)}…`;
}

function averageCategory(
  rows: Array<{ genre?: number; instrument?: number; moodTheme?: number }>,
  category: "genre" | "instrument" | "moodTheme",
) {
  return mean(rows.map((row) => row[category]));
}

if (!(await Bun.file(aceResultsPath).exists())) {
  throw new Error("Run `bun run eval:analysis:ace` before scoring.");
}
if (!(await Bun.file(baselineResultsPath).exists())) {
  throw new Error("Run `bun run eval:analysis:baseline` before scoring.");
}

const manifest = await loadManifest();
const aceDocument = (await Bun.file(aceResultsPath).json()) as ResultsDocument<AceEvaluationEntry>;
const baselineDocument = (await Bun.file(
  baselineResultsPath,
).json()) as ResultsDocument<BaselineEntry>;
const aceById = new Map(aceDocument.tracks.map((entry) => [entry.trackId, entry]));
const baselineById = new Map(
  baselineDocument.tracks.map((entry) => [entry.trackId, entry]),
);

const scoredRows = manifest.tracks.map((track) => {
  const ace = aceById.get(track.id);
  const baseline = baselineById.get(track.id);
  if (ace?.status !== "completed" || !ace.result) {
    return { track, ace, baseline };
  }
  const text = `${ace.result.caption} ${ace.result.genres.join(" ")}`;
  const genre = tagCoverage(track.tags.genre, text);
  const instrument = tagCoverage(track.tags.instrument, text);
  const moodTheme = tagCoverage(track.tags.moodTheme, text);
  const tempoError =
    baseline && ace.result.bpm
      ? octaveAdjustedTempoError(ace.result.bpm, baseline.bpm)
      : undefined;
  return {
    track,
    ace,
    baseline,
    coverage: {
      genre: genre.ratio,
      instrument: instrument.ratio,
      moodTheme: moodTheme.ratio,
    },
    matched: [...genre.matched, ...instrument.matched, ...moodTheme.matched],
    missed: [...genre.missed, ...instrument.missed, ...moodTheme.missed],
    tempoError,
    keyAgreement: baseline
      ? keyScaleAgreement(ace.result.key, baseline.key, baseline.scale)
      : undefined,
    detectedVocalPresence: detectedVocalPresence(ace.result),
    durationError: Math.abs(
      ace.result.durationSeconds - manifest.excerpt.durationSeconds,
    ),
  };
});

const completed = scoredRows.filter(
  (row) => row.ace?.status === "completed" && row.ace.result,
);
const coverageRows = completed.flatMap((row) =>
  "coverage" in row && row.coverage ? [row.coverage] : [],
);
const tempoRows = completed.flatMap((row) =>
  "tempoError" in row && row.tempoError !== undefined ? [row.tempoError] : [],
);
const keyRows = completed.flatMap((row) =>
  "keyAgreement" in row && row.keyAgreement !== undefined
    ? [row.keyAgreement]
    : [],
);
const durationRows = completed.flatMap((row) =>
  "durationError" in row && row.durationError !== undefined
    ? [row.durationError]
    : [],
);
const vocalRows = completed.flatMap((row) =>
  "detectedVocalPresence" in row && row.detectedVocalPresence
    ? [row.detectedVocalPresence === row.track.vocalPresence]
    : [],
);

const lines = [
  "# Music analysis evaluation report",
  "",
  `Generated ${new Date().toISOString()} from the 12-track Song Describer seed set.`,
  "",
  "## Summary",
  "",
  `- Completed: ${completed.length}/${manifest.tracks.length}`,
  `- Genre tag coverage: ${formatPercent(averageCategory(coverageRows, "genre"))}`,
  `- Instrument tag coverage: ${formatPercent(averageCategory(coverageRows, "instrument"))}`,
  `- Mood/theme tag coverage: ${formatPercent(averageCategory(coverageRows, "moodTheme"))}`,
  `- Tempo agreement within 5%, allowing half/double time: ${formatPercent(tempoRows.length === 0 ? undefined : tempoRows.filter((value) => value <= 0.05).length / tempoRows.length)}`,
  `- Essentia key/mode agreement, including enharmonic keys: ${formatPercent(keyRows.length === 0 ? undefined : keyRows.filter(Boolean).length / keyRows.length)}`,
  `- 60-second duration agreement within 1 second: ${formatPercent(durationRows.length === 0 ? undefined : durationRows.filter((value) => value <= 1).length / durationRows.length)}`,
  `- Vocal/instrumental agreement: ${formatPercent(vocalRows.length === 0 ? undefined : vocalRows.filter(Boolean).length / vocalRows.length)}`,
  "",
  "Semantic coverage checks whether a known MTG-Jamendo label appears in the ACE caption or genre fields, including a small set of spelling aliases. Essentia is an independent comparator for tempo and key, not ground truth.",
  "",
  "## Track results",
  "",
  "| Track | Status | Genre | Instrument | Mood | Vocal, ACE / reference | Tempo, ACE / Essentia | Key, ACE / Essentia | ACE description |",
  "| --- | --- | ---: | ---: | ---: | --- | --- | --- | --- |",
];

for (const row of scoredRows) {
  const { track, ace, baseline } = row;
  if (ace?.status !== "completed" || !ace.result) {
    lines.push(
      `| ${markdown(`${track.artist} - ${track.title}`)} | ${markdown(ace?.error?.code ?? "not run")} | n/a | n/a | n/a | n/a | n/a | n/a | ${markdown(compact(ace?.error?.message ?? "No result"))} |`,
    );
    continue;
  }
  const coverage = "coverage" in row ? row.coverage : undefined;
  const vocalPresence =
    "detectedVocalPresence" in row ? row.detectedVocalPresence : undefined;
  lines.push(
    `| ${markdown(`${track.artist} - ${track.title}`)} | completed | ${formatPercent(coverage?.genre)} | ${formatPercent(coverage?.instrument)} | ${formatPercent(coverage?.moodTheme)} | ${vocalPresence ?? "unknown"} / ${track.vocalPresence} | ${ace.result.bpm?.toFixed(1) ?? "n/a"} / ${baseline?.bpm.toFixed(1) ?? "n/a"} | ${markdown(ace.result.key ?? "n/a")} / ${markdown(baseline ? `${baseline.key} ${baseline.scale}` : "n/a")} | ${markdown(compact(ace.result.caption))} |`,
  );
}

lines.push("", "## Listening review", "");
for (const row of completed) {
  const result = row.ace!.result!;
  const matched = "matched" in row ? row.matched ?? [] : [];
  const missed = "missed" in row ? row.missed ?? [] : [];
  lines.push(
    `### ${row.track.artist} - ${row.track.title}`,
    "",
    `Source: [Jamendo track](${row.track.trackUrl}), ${row.track.license} ([license](${row.track.licenseUrl}))`,
    "",
    `ACE-Step: ${result.caption}`,
    "",
    `ACE fields: ${[
      result.genres.length > 0 ? `genres ${result.genres.join(", ")}` : undefined,
      result.bpm ? `${result.bpm.toFixed(1)} BPM` : undefined,
      result.key,
      result.timeSignature,
      result.language ? `language ${result.language}` : undefined,
    ].filter(Boolean).join("; ") || "none"}`,
    "",
    `ACE lyrics/structure preview: ${compact(result.lyrics ?? "none", 240)}`,
    "",
    "Human descriptions:",
    "",
    ...row.track.captions.map((caption) => `- ${caption}`),
    "",
    `Matched reference tags: ${matched.length > 0 ? matched.join(", ") : "none"}`,
    "",
    `Missed reference tags: ${missed.length > 0 ? missed.join(", ") : "none"}`,
    "",
  );
}

lines.push(
  "## Interpretation limits",
  "",
  "- The source labels describe whole recordings, while the application analyses a middle excerpt.",
  "- Label coverage rewards known words, but cannot judge prose quality, hallucination, or musically valid synonyms outside the alias list.",
  "- Tempo and key disagreements require listening or a dedicated annotated tempo/key corpus before treating either engine as wrong.",
  "- Twelve tracks are enough for a development baseline, not a statistically representative benchmark.",
  "",
);

const reportPath = join(
  projectRoot,
  "evaluation",
  "music-analysis",
  "latest-report.md",
);
await Bun.write(reportPath, `${lines.join("\n")}\n`);
console.log(
  JSON.stringify({
    event: "eval.score.completed",
    completed: completed.length,
    reportPath,
  }),
);
