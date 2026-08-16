export type GenerationMode = "create" | "inspired" | "remix";
export type CompositionType = "instrumental" | "song";
export type GenerationQuality = "draft" | "balanced" | "high";

export interface GenerationRequest {
  conversationId: string;
  prompt: string;
  mode: GenerationMode;
  composition: CompositionType;
  durationSeconds: number;
  referenceId?: string | undefined;
  lyrics?: string | undefined;
  lyricsMode?: "none" | "written" | "automatic" | undefined;
  language?: string | undefined;
  bpm?: number | undefined;
  key?: string | undefined;
  timeSignature?: string | undefined;
  seed?: number | undefined;
  sourceInfluence?: number | undefined;
  quality: GenerationQuality;
  engineId?: string | undefined;
  modelId?: string | undefined;
}
