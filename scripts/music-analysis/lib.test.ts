import { describe, expect, test } from "bun:test";
import {
  detectedVocalPresence,
  keyScaleAgreement,
  labelAppears,
  normaliseLabel,
  octaveAdjustedTempoError,
  tagCoverage,
} from "./lib";

describe("music analysis evaluation helpers", () => {
  test("normalises punctuation and spacing", () => {
    expect(normaliseLabel("Hip-hop / R&B")).toBe("hiphoprb");
  });

  test("matches compact dataset labels to readable analysis", () => {
    expect(labelAppears("acousticguitar", "Warm acoustic guitar and voice")).toBe(
      true,
    );
    expect(labelAppears("rnb", "A polished R&B chorus")).toBe(true);
  });

  test("reports matched and missed labels", () => {
    expect(tagCoverage(["jazz", "swing", "metal"], "Swing jazz quartet"))
      .toEqual({
        matched: ["jazz", "swing"],
        missed: ["metal"],
        ratio: 2 / 3,
      });
  });

  test("allows half-time and double-time tempo agreement", () => {
    expect(octaveAdjustedTempoError(70, 140)).toBe(0);
    expect(octaveAdjustedTempoError(141, 70)).toBeCloseTo(0.00714, 4);
  });

  test("treats enharmonic keys as the same pitch class", () => {
    expect(keyScaleAgreement("G# minor", "Ab", "minor")).toBe(true);
    expect(keyScaleAgreement("Bb minor", "Bb", "major")).toBe(false);
  });

  test("detects vocal presence from lyrics without counting section labels", () => {
    expect(
      detectedVocalPresence({
        caption: "A rhythmic track",
        genres: [],
        durationSeconds: 60,
        lyrics: "[Verse]\nWe can dance tonight",
      }),
    ).toBe("vocal");
    expect(
      detectedVocalPresence({
        caption: "A rhythmic track",
        genres: [],
        durationSeconds: 60,
        lyrics: "[Instrumental]\n[Guitar solo]",
      }),
    ).toBe("instrumental");
  });
});
