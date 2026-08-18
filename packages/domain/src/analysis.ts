export interface AudioAnalysisRequest {
  conversationId: string;
  referenceId: string;
  question?: string | undefined;
  engineId?: string | undefined;
  modelId?: string | undefined;
}

export interface AudioAnalysisResult {
  caption: string;
  genres: string[];
  durationSeconds: number;
  suggestedPrompts?: {
    inspired: string;
    remix: string;
  };
  bpm?: number | undefined;
  key?: string | undefined;
  timeSignature?: string | undefined;
  lyrics?: string | undefined;
  language?: string | undefined;
}
