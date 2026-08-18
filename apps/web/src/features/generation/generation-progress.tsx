import type { JobStatus, JobSummary } from "@music-creator/domain";
import { useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  Check,
  Clock3,
  Copy,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { ApiError, apiClient } from "@/api/client";
import { queryKeys } from "@/api/query-options";

export const stageCopy = {
  queued: "Waiting for the local model.",
  loading_model: "Loading the music model.",
  planning: "Planning the composition.",
  generating: "Rendering the track locally.",
  encoding: "Preparing WAV and MP3 files.",
  cataloguing: "Adding the track to your catalogue.",
} as const satisfies Partial<Record<JobStatus, string>>;

const analysisStageCopy = {
  queued: "Waiting for the local model.",
  loading_model: "Loading the audio model.",
  planning: "Preparing the attached audio.",
  generating: "Listening for musical structure and texture.",
  encoding: "Organising the analysis.",
  cataloguing: "Writing the track description.",
} as const satisfies Partial<Record<JobStatus, string>>;

const activeStages = new Set<JobStatus>(Object.keys(stageCopy) as JobStatus[]);
const modelErrorCodes = new Set(["MODEL_UNAVAILABLE", "INSUFFICIENT_MEMORY"]);
const invalidRetryCodes = new Set([
  "INVALID_AUDIO",
  "REFERENCE_NOT_FOUND",
  "RETRY_DURATION_UNSAFE",
]);

function elapsedTime(seconds: number): string {
  const wholeSeconds = Math.max(Math.floor(seconds), 0);
  const minutes = Math.floor(wholeSeconds / 60);
  return `${minutes}:${String(wholeSeconds % 60).padStart(2, "0")}`;
}

function RetryAction({ job }: { job: JobSummary }) {
  const [retrying, setRetrying] = useState(false);
  const [retryQueued, setRetryQueued] = useState(false);
  const [retryError, setRetryError] = useState<string>();
  const queryClient = useQueryClient();

  const retry = async () => {
    if (retrying || retryQueued) return;
    setRetrying(true);
    setRetryError(undefined);
    try {
      if (job.kind === "analysis") {
        await apiClient.retryAnalysis(job.id);
      } else {
        await apiClient.retryGeneration(job.id);
      }
      setRetryQueued(true);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.conversation(job.conversationId),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
    } catch (error) {
      setRetryError(
        error instanceof ApiError ? error.message : "The retry could not be started.",
      );
    } finally {
      setRetrying(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="generation-retry"
        disabled={retrying || retryQueued}
        onClick={retry}
      >
        <RotateCcw aria-hidden="true" />
        {retryQueued ? "Retry queued" : retrying ? "Retrying" : "Retry"}
      </button>
      {retryError ? (
        <p className="generation-retry__error" role="alert">
          {retryError}
        </p>
      ) : null}
    </>
  );
}

export function GenerationProgress({
  job,
  elapsedSeconds,
}: {
  job: JobSummary;
  elapsedSeconds?: number;
}) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );

  if (job.status === "failed") {
    const error = job.error;
    const canRetry = !error || !invalidRetryCodes.has(error.code);
    const copyDetails = async () => {
      const details = [
        job.kind === "analysis" ? "Audio analysis failure" : "Generation failure",
        `Code: ${error?.code ?? "UNKNOWN"}`,
        `Diagnostic: ${error?.diagnosticId ?? "Unavailable"}`,
        `Cause: ${error?.message ?? (job.kind === "analysis" ? "The local model could not describe this audio." : "The local render could not be completed.")}`,
        `Next action: ${error?.action ?? (job.kind === "analysis" ? "Retry the analysis. If it fails again, keep these details." : "Retry the generation. If it fails again, keep these details.")}`,
      ].join("\n");
      try {
        await navigator.clipboard.writeText(details);
        setCopyState("copied");
      } catch {
        setCopyState("failed");
      }
    };

    return (
      <section
        className="generation-failure"
        role="region"
        aria-label={job.kind === "analysis" ? "Audio analysis failed" : "Generation failed"}
      >
        <span className="generation-failure__icon" aria-hidden="true">
          <TriangleAlert />
        </span>
        <div className="generation-failure__body">
          <strong>
            {job.kind === "analysis" ? "Analysis stopped" : "Generation stopped"}
          </strong>
          <p>
            {job.error?.message ??
              (job.kind === "analysis"
                ? "The local model could not describe this audio."
                : "The local render could not be completed.")}
          </p>
          {job.error?.action ? (
            <p className="generation-failure__action">{job.error.action}</p>
          ) : null}
          <code>
            Diagnostic {job.error?.diagnosticId ?? "unavailable"}
          </code>
          <div className="generation-failure__actions">
            {canRetry ? <RetryAction job={job} /> : null}
            {error && modelErrorCodes.has(error.code) ? (
              <Link to="/models">Models</Link>
            ) : null}
            {error?.code === "DISK_FULL" ? (
              <Link to="/settings#storage">Storage</Link>
            ) : null}
            <button
              type="button"
              className="generation-copy"
              onClick={() => void copyDetails()}
            >
              <Copy aria-hidden="true" />
              {copyState === "copied"
                ? "Copied"
                : copyState === "failed"
                  ? "Copy failed"
                  : "Copy details"}
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (job.status === "cancelled") {
    return (
      <section
        className="generation-terminal generation-terminal--cancelled"
        aria-label={job.kind === "analysis" ? "Audio analysis cancelled" : "Generation cancelled"}
      >
        <Ban aria-hidden="true" />
        <span>
          {job.kind === "analysis"
            ? "Audio analysis cancelled."
            : "Generation cancelled."}
        </span>
        <RetryAction job={job} />
      </section>
    );
  }

  if (job.status === "completed") {
    if (job.kind === "analysis") return null;
    return (
      <section className="generation-terminal" aria-label="Generation completed">
        <Check aria-hidden="true" />
        <span>Track ready.</span>
      </section>
    );
  }

  if (!activeStages.has(job.stage)) return null;
  const progress =
    job.progress === undefined
      ? undefined
      : Math.min(Math.max(job.progress, 0), 1);
  const percent = progress === undefined ? undefined : Math.round(progress * 100);
  const copy = job.kind === "analysis" ? analysisStageCopy : stageCopy;

  return (
    <section
      className="generation-progress"
      role="region"
      aria-label={job.kind === "analysis" ? "Audio analysis progress" : "Generation progress"}
    >
      <div className="generation-progress__signal" aria-hidden="true">
        <span />
        <i />
        <i />
        <i />
      </div>
      <div className="generation-progress__body">
        <div className="generation-progress__copy">
          <span>{copy[job.stage as keyof typeof copy]}</span>
          <span className="generation-progress__metrics">
            {elapsedSeconds === undefined ? null : (
              <span>
                <Clock3 aria-hidden="true" /> Elapsed {elapsedTime(elapsedSeconds)}
              </span>
            )}
            {percent === undefined ? null : <strong>{percent}%</strong>}
          </span>
        </div>
        {percent === undefined ? null : (
          <div
            className="generation-progress__bar"
            role="progressbar"
            aria-label={job.kind === "analysis" ? "Reported analysis progress" : "Reported generation progress"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span style={{ transform: `scaleX(${progress})` }} />
          </div>
        )}
      </div>
    </section>
  );
}
