import type { GenerationRequest } from "@music-creator/domain";
import { z } from "zod";

const baseGenerationRequestSchema = z.object({
  conversationId: z.string().uuid(),
  prompt: z.string().trim().min(1).max(2_000),
  mode: z.enum(["create", "inspired", "remix"]),
  composition: z.enum(["instrumental", "song"]),
  durationSeconds: z.number().int().min(10).max(600),
  referenceId: z.string().uuid().optional(),
  lyrics: z.string().max(20_000).optional(),
  lyricsMode: z.enum(["none", "written", "automatic"]).optional(),
  language: z.string().trim().min(2).max(32).optional(),
  bpm: z.number().int().min(30).max(300).optional(),
  key: z.string().trim().max(32).optional(),
  timeSignature: z.string().trim().max(8).optional(),
  seed: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  sourceInfluence: z.number().min(0).max(1).optional(),
  quality: z.enum(["draft", "balanced", "high"]),
  engineId: z.string().trim().min(1).optional(),
  modelId: z.string().trim().min(1).optional(),
});

export const generationRequestSchema: z.ZodType<GenerationRequest> =
  baseGenerationRequestSchema.superRefine(
    (request, context) => {
      if (request.mode !== "create" && !request.referenceId) {
        context.addIssue({
          code: "custom",
          path: ["referenceId"],
          message: "A reference track is required for this mode.",
        });
      }

      if (request.mode !== "remix" && request.sourceInfluence !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["sourceInfluence"],
          message: "Source influence is available only in Remix mode.",
        });
      }

      if (request.composition === "instrumental" && request.lyrics) {
        context.addIssue({
          code: "custom",
          path: ["lyrics"],
          message: "Lyrics cannot be used for an instrumental track.",
        });
      }
    },
  );
