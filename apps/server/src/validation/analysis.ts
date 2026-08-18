import type { AudioAnalysisRequest } from "@music-creator/domain";
import { z } from "zod";

export const audioAnalysisRequestSchema: z.ZodType<AudioAnalysisRequest> =
  z.object({
    conversationId: z.string().uuid(),
    referenceId: z.string().uuid(),
    question: z.string().trim().min(1).max(500).optional(),
    engineId: z.string().trim().min(1).optional(),
    modelId: z.string().trim().min(1).optional(),
  });
