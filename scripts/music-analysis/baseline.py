#!/usr/bin/env python3
"""Extract independent tempo and key estimates for the evaluation excerpts."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from essentia.standard import (  # type: ignore[import-untyped]
    DynamicComplexity,
    KeyExtractor,
    MonoLoader,
    RhythmExtractor2013,
)


PROJECT_ROOT = Path(__file__).resolve().parents[2]
EVALUATION_ROOT = PROJECT_ROOT / "data" / "evaluation" / "music-analysis"
EXCERPT_DIRECTORY = EVALUATION_ROOT / "excerpts"
OUTPUT_PATH = EVALUATION_ROOT / "baseline-results.json"
MANIFEST_PATH = PROJECT_ROOT / "evaluation" / "music-analysis" / "seed-manifest.json"


def analyse(track_id: str) -> dict[str, object]:
    path = EXCERPT_DIRECTORY / f"{track_id}.wav"
    if not path.exists():
        raise FileNotFoundError(
            f"Missing excerpt {path}. Run `bun run eval:analysis:fetch` first."
        )

    audio = MonoLoader(filename=str(path), sampleRate=44_100)()
    bpm, _, bpm_confidence, _, _ = RhythmExtractor2013(
        method="multifeature"
    )(audio)
    key, scale, key_strength = KeyExtractor()(audio)
    dynamic_complexity, loudness = DynamicComplexity()(audio)

    return {
        "trackId": track_id,
        "durationSeconds": len(audio) / 44_100,
        "bpm": float(bpm),
        "bpmConfidence": float(bpm_confidence),
        "key": str(key),
        "scale": str(scale),
        "keyStrength": float(key_strength),
        "dynamicComplexity": float(dynamic_complexity),
        "loudness": float(loudness),
    }


def main() -> None:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    results: list[dict[str, object]] = []
    for index, track in enumerate(manifest["tracks"], start=1):
        track_id = str(track["id"])
        print(
            json.dumps(
                {
                    "event": "eval.baseline.analysing",
                    "trackId": track_id,
                    "position": index,
                    "total": len(manifest["tracks"]),
                }
            ),
            flush=True,
        )
        results.append(analyse(track_id))

    document = {
        "schemaVersion": 1,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "engine": "Essentia 2.1-beta6",
        "tracks": results,
    }
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = OUTPUT_PATH.with_suffix(".tmp")
    temporary_path.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    temporary_path.replace(OUTPUT_PATH)
    print(
        json.dumps(
            {
                "event": "eval.baseline.completed",
                "tracks": len(results),
                "outputPath": str(OUTPUT_PATH),
            }
        )
    )


if __name__ == "__main__":
    main()
