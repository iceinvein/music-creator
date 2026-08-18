import type { AudioAnalysisResult } from "@music-creator/domain";

function timeSignature(value: string): string {
  return value.includes("/") ? value : `${value}/4`;
}

export function analysisResultCopy(result: AudioAnalysisResult): string {
  const details = [
    result.bpm === undefined ? undefined : `${Math.round(result.bpm)} BPM`,
    result.key,
    result.timeSignature ? timeSignature(result.timeSignature) : undefined,
    result.genres.length > 0 ? result.genres.join(", ") : undefined,
  ].filter((value): value is string => Boolean(value));
  const sections = [result.caption.trim()];
  if (details.length > 0) sections.push(details.join(" · "));
  if (
    result.lyrics &&
    result.lyrics !== "[Instrumental]" &&
    result.lyrics.trim().length > 0
  ) {
    sections.push(`Detected vocals\n${result.lyrics.trim()}`);
  }
  return sections.filter(Boolean).join("\n\n");
}
