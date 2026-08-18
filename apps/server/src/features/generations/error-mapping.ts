import { DomainError, type PublicError } from "@music-creator/domain";
import { createDiagnosticId } from "../../diagnostics/diagnostic-id";

export type GenerationErrorStatus = 400 | 404 | 409 | 422 | 500 | 503 | 507;

export interface PublicGenerationError extends PublicError {
  status: GenerationErrorStatus;
  diagnosticId: string;
}

interface ErrorDefinition {
  status: GenerationErrorStatus;
  message?: string;
  action?: string;
}

const errors: Record<string, ErrorDefinition> = {
  MODEL_UNAVAILABLE: {
    status: 503,
    message: "The local music model is unavailable.",
    action: "Open Models to install or start the local model.",
  },
  ENGINE_UNAVAILABLE: {
    status: 503,
    action:
      "Open Models and restart the local engine, then start a new 30-second generation.",
  },
  INSUFFICIENT_MEMORY: {
    status: 507,
    message: "This model needs more memory than is currently available.",
    action: "Retry with the recommended smaller model.",
  },
  DISK_FULL: {
    status: 507,
    message: "There is not enough local storage to finish this generation.",
    action: "Free local storage before retrying.",
  },
  INVALID_AUDIO: {
    status: 422,
    message: "The selected audio file is not supported or playable.",
    action: "Choose a supported, playable audio file.",
  },
  APPLICATION_RESTARTED: {
    status: 409,
    message: "The application restarted while this generation was running.",
    action: "Retry this generation from its saved request.",
  },
  CONVERSATION_NOT_FOUND: { status: 404 },
  REFERENCE_NOT_FOUND: {
    status: 404,
    action: "Choose an available reference audio file before retrying.",
  },
  GENERATION_NOT_FOUND: { status: 404 },
  ANALYSIS_NOT_FOUND: { status: 404 },
  ANALYSIS_MESSAGE_REQUIRED: { status: 409 },
  ENGINE_ANALYSIS_FAILED: {
    status: 500,
    message: "The local model could not describe this audio.",
    action: "Retry the analysis. If it fails again, copy the diagnostic details.",
  },
  ANALYSIS_MODEL_DOWNLOAD_FAILED: {
    status: 503,
    message: "The local music-analysis models could not be downloaded.",
    action: "Check the network connection, then retry the description.",
  },
  ANALYSIS_MODEL_CHECKSUM_FAILED: {
    status: 500,
    message: "A local music-analysis model failed verification.",
    action: "Retry the description to download a clean model copy.",
  },
  ANALYSIS_WORKER_UNAVAILABLE: {
    status: 503,
    message: "The local music-analysis worker is unavailable.",
    action: "Install uv, then retry the description.",
  },
  ANALYSIS_WORKER_FAILED: {
    status: 500,
    message: "The local music-analysis worker failed.",
    action: "Retry the description. If it fails again, copy the diagnostic details.",
  },
  ANALYSIS_RESPONSE_INVALID: {
    status: 500,
    message: "The local music-analysis worker returned an invalid result.",
    action: "Retry the description. If it fails again, copy the diagnostic details.",
  },
  JOB_NOT_CANCELLABLE: { status: 409 },
  JOB_NOT_RETRYABLE: { status: 409 },
  RETRY_DURATION_UNSAFE: {
    status: 409,
    message: "This saved generation is too long to retry automatically.",
    action: "Start a new 30-second generation from the composer instead.",
  },
  JOB_STATE_CONFLICT: {
    status: 409,
    action: "Refresh the conversation before trying again.",
  },
  ENGINE_OUTPUT_MISSING: {
    status: 500,
    action: "Retry the generation. If it fails again, copy the diagnostic details.",
  },
};

export function toPublicGenerationError(error: unknown): PublicGenerationError {
  const code =
    error instanceof DomainError ? error.code : "GENERATION_RUNNER_FAILED";
  const definition = errors[code] ?? {
    status: 500 as const,
    action:
      "Retry the generation. If it fails again, copy the diagnostic details.",
  };
  const message =
    definition.message ??
    (error instanceof DomainError
      ? error.publicMessage
      : "The local generation could not be completed.");
  return {
    code,
    status: definition.status,
    message,
    ...(definition.action ? { action: definition.action } : {}),
    diagnosticId: createDiagnosticId(),
  };
}
