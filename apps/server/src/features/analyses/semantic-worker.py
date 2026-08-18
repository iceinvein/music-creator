#!/usr/bin/env python3
"""Run deterministic music tagging and objective audio analysis."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from essentia import Pool  # type: ignore[import-untyped]
from essentia.standard import (  # type: ignore[import-untyped]
    DynamicComplexity,
    KeyExtractor,
    MonoLoader,
    RhythmExtractor2013,
    TensorflowPredict,
    TensorflowPredict2D,
    TensorflowPredictEffnetDiscogs,
    TensorflowPredictMAEST,
)


def ranked_predictions(
    scores: np.ndarray, classes: list[str], count: int
) -> list[dict[str, object]]:
    ranking = np.argsort(scores)[::-1][:count]
    return [
        {"label": classes[int(index)], "score": float(scores[int(index)])}
        for index in ranking
    ]


def head_predictions(
    embeddings: np.ndarray,
    models: Path,
    model_name: str,
    count: int,
) -> list[dict[str, object]]:
    metadata = json.loads((models / f"{model_name}.json").read_text())
    predictions = np.asarray(
        TensorflowPredict2D(
            graphFilename=str(models / f"{model_name}.pb")
        )(embeddings)
    )
    scores = predictions.reshape(-1, predictions.shape[-1]).mean(axis=0)
    return ranked_predictions(scores, metadata["classes"], count)


def analyse(audio_path: Path, models: Path) -> dict[str, object]:
    audio_44k = MonoLoader(filename=str(audio_path), sampleRate=44_100)()
    bpm, _, bpm_confidence, _, _ = RhythmExtractor2013(
        method="multifeature"
    )(audio_44k)
    key, scale, key_strength = KeyExtractor()(audio_44k)
    dynamic_complexity, loudness = DynamicComplexity()(audio_44k)

    audio_16k = MonoLoader(
        filename=str(audio_path), sampleRate=16_000, resampleQuality=4
    )()
    maest_embeddings = np.asarray(
        TensorflowPredictMAEST(
            graphFilename=str(models / "discogs-maest-30s-pw-519l-2.pb"),
            output="PartitionedCall/Identity_12",
        )(audio_16k)
    )
    pool = Pool()
    pool.set("embeddings", maest_embeddings)
    genre_model = TensorflowPredict(
        graphFilename=str(
            models / "genre_discogs519-discogs-maest-30s-pw-519l-1.pb"
        ),
        inputs=["embeddings"],
        outputs=["PartitionedCall/Identity_1"],
    )
    genre_predictions = np.asarray(
        genre_model(pool)["PartitionedCall/Identity_1"]
    )
    genre_scores = genre_predictions.reshape(
        -1, genre_predictions.shape[-1]
    ).mean(axis=0)
    genre_metadata = json.loads(
        (
            models / "genre_discogs519-discogs-maest-30s-pw-519l-1.json"
        ).read_text()
    )

    effnet_embeddings = np.asarray(
        TensorflowPredictEffnetDiscogs(
            graphFilename=str(models / "discogs-effnet-bs64-1.pb"),
            output="PartitionedCall:1",
        )(audio_16k)
    )

    return {
        "schemaVersion": 1,
        "durationSeconds": len(audio_44k) / 44_100,
        "bpm": float(bpm),
        "bpmConfidence": float(bpm_confidence),
        "key": str(key),
        "scale": str(scale),
        "keyStrength": float(key_strength),
        "dynamicComplexity": float(dynamic_complexity),
        "loudness": float(loudness),
        "styles": ranked_predictions(
            genre_scores, genre_metadata["classes"], 20
        ),
        "instruments": head_predictions(
            effnet_embeddings,
            models,
            "mtg_jamendo_instrument-discogs-effnet-1",
            12,
        ),
        "moods": head_predictions(
            effnet_embeddings,
            models,
            "mtg_jamendo_moodtheme-discogs-effnet-1",
            12,
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", type=Path, required=True)
    parser.add_argument("--models", type=Path, required=True)
    arguments = parser.parse_args()
    print(json.dumps(analyse(arguments.audio, arguments.models)))


if __name__ == "__main__":
    main()
