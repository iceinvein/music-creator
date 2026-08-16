import { describe, expect, it } from "bun:test";
import { generationRequestSchema } from "../src/validation/generation";

const validRequest = {
  conversationId: "018ff95e-0f1f-7ba0-a453-d92a96987d3d",
  prompt: "Nocturnal UK garage with clipped drums",
  mode: "create",
  composition: "instrumental",
  durationSeconds: 300,
  quality: "high",
} as const;

describe("generation request validation", () => {
  it("accepts a complete five-minute instrumental", () => {
    expect(generationRequestSchema.parse(validRequest)).toEqual(validRequest);
  });

  it("requires a reference for inspired generation", () => {
    expect(
      generationRequestSchema.safeParse({ ...validRequest, mode: "inspired" })
        .success,
    ).toBe(false);
  });

  it("rejects source influence outside remix mode", () => {
    expect(
      generationRequestSchema.safeParse({
        ...validRequest,
        sourceInfluence: 0.5,
      }).success,
    ).toBe(false);
  });

  it("rejects lyrics for instrumental generation", () => {
    expect(
      generationRequestSchema.safeParse({
        ...validRequest,
        lyrics: "Words that should not be here",
      }).success,
    ).toBe(false);
  });

  it("caps duration at ten minutes", () => {
    expect(
      generationRequestSchema.safeParse({
        ...validRequest,
        durationSeconds: 601,
      }).success,
    ).toBe(false);
  });
});
