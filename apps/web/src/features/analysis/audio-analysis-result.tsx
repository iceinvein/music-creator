import type { AudioAnalysisResult, Reference } from "@music-creator/domain";
import {
  AudioLines,
  Clock3,
  Gauge,
  ListMusic,
  Music2,
  Repeat2,
  Sparkles,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router";

function duration(seconds: number): string {
  const total = Math.max(Math.round(seconds), 0);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

function signature(value: string): string {
  return value.includes("/") ? value : `${value}/4`;
}

function hasDetectedVocals(lyrics: string | undefined): boolean {
  if (!lyrics) return false;
  const normalized = lyrics.trim().toLowerCase();
  return ![
    "",
    "[instrumental]",
    "instrumental",
    "[no vocals]",
    "no vocals",
  ].includes(normalized);
}

function fallbackPrompt(
  result: AudioAnalysisResult,
  mode: "inspired" | "remix",
) {
  if (mode === "remix") {
    return `Rework the attached audio using this analysis as direction: ${result.caption} Preserve its recognizable identity while strengthening the arrangement, dynamics, section contrast, and finish.`;
  }
  return `Create an original track inspired by the attached reference. Use this analysis as the musical direction: ${result.caption} Develop fresh melodic and rhythmic ideas with an evolving arrangement, clear contrast, and a decisive finish. Preserve the source's overall energy and texture without copying its melody or structure.`;
}

export function AudioAnalysisResult({
  result,
  reference,
}: {
  result: AudioAnalysisResult;
  reference: Reference;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const vocalsDetected = hasDetectedVocals(result.lyrics);
  const continueWith = (mode: "inspired" | "remix") => {
    const suggestedPrompt =
      result.suggestedPrompts?.[mode] ?? fallbackPrompt(result, mode);
    navigate(location.pathname, {
      state: {
        generationDraft: {
          prompt: suggestedPrompt,
          mode,
          composition: vocalsDetected ? "song" : "instrumental",
          durationPreset: "30",
          durationSeconds: 30,
          bpm: result.bpm === undefined ? "" : String(Math.round(result.bpm)),
          key: result.key ?? "",
          timeSignature: result.timeSignature ?? "",
          existingReference: reference,
        },
      },
    });
  };

  return (
    <section className="analysis-result" aria-label="Audio description">
      <header className="analysis-result__header">
        <span className="analysis-result__mark" aria-hidden="true">
          <AudioLines />
        </span>
        <div>
          <h3>What I hear</h3>
          <p>{reference.originalName} · Analyzed locally</p>
        </div>
      </header>

      <p className="analysis-result__caption">{result.caption}</p>

      <dl className="analysis-result__facts">
        <div>
          <Clock3 aria-hidden="true" />
          <dt>Source length</dt>
          <dd>{duration(result.durationSeconds)}</dd>
        </div>
        {result.bpm === undefined ? null : (
          <div>
            <Gauge aria-hidden="true" />
            <dt>Estimated tempo</dt>
            <dd>{Math.round(result.bpm)} BPM</dd>
          </div>
        )}
        {result.key ? (
          <div>
            <Music2 aria-hidden="true" />
            <dt>Estimated key</dt>
            <dd>{result.key}</dd>
          </div>
        ) : null}
        {result.timeSignature ? (
          <div>
            <ListMusic aria-hidden="true" />
            <dt>Estimated meter</dt>
            <dd>{signature(result.timeSignature)}</dd>
          </div>
        ) : null}
      </dl>

      {result.genres.length > 0 ? (
        <div className="analysis-result__genres">
          <strong>Estimated styles</strong>
          {result.genres.map((genre) => (
            <span key={genre}>{genre}</span>
          ))}
        </div>
      ) : null}

      {vocalsDetected ? (
        <details className="analysis-result__lyrics">
          <summary>Estimated vocals</summary>
          <p>{result.lyrics}</p>
        </details>
      ) : null}

      <div className="analysis-result__actions">
        <button type="button" onClick={() => continueWith("inspired")}>
          <Sparkles aria-hidden="true" /> Create from this
        </button>
        <button type="button" onClick={() => continueWith("remix")}>
          <Repeat2 aria-hidden="true" /> Remix this
        </button>
      </div>
    </section>
  );
}
