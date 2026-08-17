import type {
  CompositionType,
  GenerationMode,
  GenerationQuality,
  GenerationRequest,
} from "@music-creator/domain";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  SlidersHorizontal,
  Square,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useReducer, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { ApiError, apiClient } from "@/api/client";
import { queryKeys } from "@/api/query-options";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { GenerationPanel } from "./generation-panel";
import { generationModeCopy, ModeSelector } from "./mode-selector";
import {
  SampleAttachment,
  type SampleUploadState,
} from "./sample-attachment";

export type DurationPreset =
  | "30"
  | "60"
  | "180"
  | "300"
  | "600"
  | "custom";
export type LyricsMode = "none" | "written" | "automatic";

export interface GenerationDraft {
  prompt: string;
  mode: GenerationMode;
  composition: CompositionType;
  durationPreset: DurationPreset;
  durationSeconds: number;
  sample?: File;
  permissionConfirmed: boolean;
  bpm: string;
  key: string;
  timeSignature: string;
  language: string;
  lyricsMode: LyricsMode;
  lyrics: string;
  seed: string;
  quality: GenerationQuality;
  modelId: string;
  sourceInfluence: number;
}

export interface GenerationDraftPrefill {
  prompt?: string;
  mode?: GenerationMode;
  composition?: CompositionType;
  durationPreset?: DurationPreset;
  durationSeconds?: number;
  bpm?: string;
  key?: string;
  timeSignature?: string;
  seed?: string;
  modelId?: string;
}

export type GenerationDraftField =
  | "bpm"
  | "key"
  | "timeSignature"
  | "language"
  | "lyricsMode"
  | "lyrics"
  | "seed"
  | "quality"
  | "modelId"
  | "sourceInfluence";

type ValidationField =
  | "prompt"
  | "durationSeconds"
  | "sample"
  | "permission"
  | "bpm"
  | "key"
  | "language"
  | "lyrics"
  | "seed"
  | "submit";
export type GenerationValidationErrors = Partial<
  Record<ValidationField, string>
>;

type DraftAction =
  | { type: "prompt"; value: string }
  | { type: "mode"; value: GenerationMode }
  | { type: "composition"; value: CompositionType }
  | { type: "duration"; value: DurationPreset }
  | { type: "custom-duration"; value: number }
  | { type: "sample"; value: File | undefined }
  | { type: "permission"; value: boolean }
  | {
      type: "field";
      field: GenerationDraftField;
      value: string | number;
    };

const durationLabels = {
  "30": "30 seconds",
  "60": "1 minute",
  "180": "3 minutes",
  "300": "5 minutes",
  "600": "10 minutes",
  custom: "Custom",
} as const satisfies Record<DurationPreset, string>;

const initialDraft: GenerationDraft = {
  prompt: "",
  mode: "create",
  composition: "instrumental",
  durationPreset: "30",
  durationSeconds: 30,
  permissionConfirmed: false,
  bpm: "",
  key: "",
  timeSignature: "",
  language: "",
  lyricsMode: "written",
  lyrics: "",
  seed: "",
  quality: "balanced",
  modelId: "acestep-v15-turbo",
  sourceInfluence: 0.65,
};

function draftFromNavigation(state: unknown): GenerationDraftPrefill | undefined {
  if (!state || typeof state !== "object" || !("generationDraft" in state)) {
    return undefined;
  }
  const candidate = state.generationDraft;
  if (!candidate || typeof candidate !== "object") return undefined;

  const value = candidate as Record<string, unknown>;
  const mode = value.mode;
  const composition = value.composition;
  const preset = value.durationPreset;
  return {
    ...(typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
    ...(mode === "create" || mode === "inspired" || mode === "remix"
      ? { mode }
      : {}),
    ...(composition === "instrumental" || composition === "song"
      ? { composition }
      : {}),
    ...(preset === "30" ||
      preset === "60" ||
      preset === "180" ||
      preset === "300" ||
      preset === "600" ||
      preset === "custom"
      ? { durationPreset: preset }
      : {}),
    ...(typeof value.durationSeconds === "number" &&
    Number.isFinite(value.durationSeconds)
      ? { durationSeconds: value.durationSeconds }
      : {}),
    ...(typeof value.bpm === "string" ? { bpm: value.bpm } : {}),
    ...(typeof value.key === "string" ? { key: value.key } : {}),
    ...(typeof value.timeSignature === "string"
      ? { timeSignature: value.timeSignature }
      : {}),
    ...(typeof value.seed === "string" ? { seed: value.seed } : {}),
    ...(typeof value.modelId === "string" ? { modelId: value.modelId } : {}),
  };
}

function draftReducer(
  state: GenerationDraft,
  action: DraftAction,
): GenerationDraft {
  switch (action.type) {
    case "prompt":
      return { ...state, prompt: action.value };
    case "mode":
      return { ...state, mode: action.value };
    case "composition":
      return { ...state, composition: action.value };
    case "duration":
      return {
        ...state,
        durationPreset: action.value,
        ...(action.value === "custom"
          ? {}
          : { durationSeconds: Number(action.value) }),
      };
    case "custom-duration":
      return { ...state, durationSeconds: action.value };
    case "sample": {
      if (!action.value) {
        const { sample: _sample, ...draftWithoutSample } = state;
        return { ...draftWithoutSample, permissionConfirmed: false };
      }
      return {
        ...state,
        sample: action.value,
        mode: state.mode === "create" ? "inspired" : state.mode,
      };
    }
    case "permission":
      return { ...state, permissionConfirmed: action.value };
    case "field":
      return { ...state, [action.field]: action.value };
  }
}

function optionalInteger(
  value: string,
  minimum: number,
  maximum: number,
): number | undefined {
  if (value.trim().length === 0) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum && number <= maximum
    ? number
    : undefined;
}

function supportedSample(file: File): boolean {
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  return ["wav", "mp3", "m4a", "aac", "flac"].includes(extension ?? "");
}

function validateDraft(draft: GenerationDraft): GenerationValidationErrors {
  const errors: GenerationValidationErrors = {};
  const prompt = draft.prompt.trim();
  if (prompt.length === 0) {
    errors.prompt = "Describe the track you want to create.";
  } else if (prompt.length > 2_000) {
    errors.prompt = "Keep the track description under 2,000 characters.";
  }
  if (
    !Number.isSafeInteger(draft.durationSeconds) ||
    draft.durationSeconds < 10 ||
    draft.durationSeconds > 600
  ) {
    errors.durationSeconds = "Duration must be between 10 and 600 seconds.";
  }
  if (draft.mode !== "create" && !draft.sample) {
    errors.sample =
      draft.mode === "inspired"
        ? "Add a reference sample for Inspired By mode."
        : "Add source audio for Remix mode.";
  }
  if (draft.sample) {
    if (draft.sample.size === 0) {
      errors.sample = "Choose an audio file that is not empty.";
    } else if (!supportedSample(draft.sample)) {
      errors.sample = "Choose a WAV, MP3, M4A, AAC, or FLAC file.";
    } else if (draft.sample.size > 500 * 1_024 * 1_024) {
      errors.sample = "Reference audio must be 500 MB or smaller.";
    }
    if (!draft.permissionConfirmed) {
      errors.permission = "Confirm that you have permission to use this audio.";
    }
  }
  if (
    draft.bpm.length > 0 &&
    optionalInteger(draft.bpm, 30, 300) === undefined
  ) {
    errors.bpm = "BPM must be a whole number from 30 to 300.";
  }
  if (draft.key.trim().length > 32) {
    errors.key = "Keep the key under 32 characters.";
  }
  if (
    draft.language.length > 0 &&
    (draft.language.trim().length < 2 || draft.language.trim().length > 32)
  ) {
    errors.language = "Choose a supported vocal language.";
  }
  if (draft.lyrics.length > 20_000) {
    errors.lyrics = "Keep lyrics under 20,000 characters.";
  }
  if (
    draft.seed.length > 0 &&
    optionalInteger(draft.seed, 0, Number.MAX_SAFE_INTEGER) === undefined
  ) {
    errors.seed = "Seed must be a non-negative whole number.";
  }
  return errors;
}

function conversationTitle(prompt: string): string {
  const phrase = prompt
    .split(/[.!?;\n]+/)
    .map((part) => part.trim().replace(/\s+/g, " "))
    .find(Boolean);
  return phrase?.slice(0, 60).trim() || "New track";
}

function generationRequest(
  draft: GenerationDraft,
  conversationId: string,
  referenceId?: string,
): GenerationRequest {
  const bpm = optionalInteger(draft.bpm, 30, 300);
  const seed = optionalInteger(draft.seed, 0, Number.MAX_SAFE_INTEGER);
  const song = draft.composition === "song";
  const writtenLyrics = song && draft.lyricsMode === "written";
  return {
    conversationId,
    prompt: draft.prompt.trim(),
    mode: draft.mode,
    composition: draft.composition,
    durationSeconds: draft.durationSeconds,
    ...(draft.mode === "create" || !referenceId ? {} : { referenceId }),
    ...(song ? { lyricsMode: draft.lyricsMode } : {}),
    ...(writtenLyrics && draft.lyrics.length > 0
      ? { lyrics: draft.lyrics }
      : {}),
    ...(song && draft.language ? { language: draft.language } : {}),
    ...(bpm === undefined ? {} : { bpm }),
    ...(draft.key.trim() ? { key: draft.key.trim() } : {}),
    ...(draft.timeSignature ? { timeSignature: draft.timeSignature } : {}),
    ...(seed === undefined ? {} : { seed }),
    ...(draft.mode === "remix"
      ? { sourceInfluence: draft.sourceInfluence }
      : {}),
    quality: draft.quality,
    engineId: "ace-step",
    modelId: draft.modelId,
  };
}

export function GenerationComposer({
  conversationId,
  terminalJobIds,
}: {
  conversationId?: string;
  terminalJobIds?: ReadonlySet<string>;
}) {
  const location = useLocation();
  const navigationDraft = draftFromNavigation(location.state);
  const jobFromNavigation =
    location.state &&
    typeof location.state === "object" &&
    "activeJobId" in location.state &&
    typeof location.state.activeJobId === "string"
      ? location.state.activeJobId
      : undefined;
  const [draft, dispatch] = useReducer(draftReducer, {
    ...initialDraft,
    ...navigationDraft,
  });
  const [errors, setErrors] = useState<GenerationValidationErrors>({});
  const [panelOpen, setPanelOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | undefined>(
    jobFromNavigation,
  );
  const [uploadState, setUploadState] = useState<SampleUploadState>("idle");
  const createdConversationId = useRef<string | undefined>(undefined);
  const advancedControls = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!activeJobId || !terminalJobIds?.has(activeJobId)) return;
    setActiveJobId(undefined);
    if (jobFromNavigation) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [
    activeJobId,
    jobFromNavigation,
    location.pathname,
    navigate,
    terminalJobIds,
  ]);

  const change = (action: DraftAction) => {
    dispatch(action);
    setErrors({});
    if (action.type === "sample") setUploadState("idle");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateDraft(draft);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    setErrors({});
    try {
      let targetConversationId =
        conversationId ?? createdConversationId.current;
      if (!targetConversationId) {
        const conversation = await apiClient.createConversation({
          title: conversationTitle(draft.prompt),
        });
        targetConversationId = conversation.id;
        createdConversationId.current = conversation.id;
        void queryClient.invalidateQueries({
          queryKey: queryKeys.conversations,
        });
      }

      let referenceId: string | undefined;
      if (draft.mode !== "create" && draft.sample) {
        setUploadState("uploading");
        const reference = await apiClient.uploadReference(draft.sample);
        referenceId = reference.id;
        setUploadState("uploaded");
      }

      const created = await apiClient.createGeneration(
        generationRequest(draft, targetConversationId, referenceId),
      );
      setActiveJobId(created.job.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.conversation(targetConversationId),
      });
      if (!conversationId) {
        navigate(`/chat/${targetConversationId}`, {
          state: { activeJobId: created.job.id },
        });
      }
    } catch (error) {
      setUploadState("idle");
      setErrors({
        submit:
          error instanceof ApiError
            ? error.message
            : "The generation could not be started.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    if (!activeJobId || cancelling) return;
    setCancelling(true);
    setErrors({});
    try {
      await apiClient.cancelGeneration(activeJobId);
      setActiveJobId(undefined);
      const targetConversationId =
        conversationId ?? createdConversationId.current;
      if (targetConversationId) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.conversation(targetConversationId),
        });
      }
      if (jobFromNavigation) {
        navigate(location.pathname, { replace: true, state: null });
      }
    } catch (error) {
      setErrors({
        submit:
          error instanceof ApiError
            ? error.message
            : "The generation could not be cancelled.",
      });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <>
      <form
        className="composer generation-composer"
        aria-busy={submitting || cancelling}
        noValidate
        onSubmit={submit}
      >
        <label htmlFor="track-prompt" className="sr-only">
          Track description
        </label>
        <textarea
          id="track-prompt"
          rows={3}
          maxLength={2_000}
          aria-label="Track description"
          aria-invalid={errors.prompt ? true : undefined}
          value={draft.prompt}
          placeholder="Nocturnal UK garage, clipped drums, distant vocal fragments…"
          onChange={(event) =>
            change({ type: "prompt", value: event.currentTarget.value })
          }
        />
        {errors.prompt ? (
          <p className="composer-error" role="alert">
            {errors.prompt}
          </p>
        ) : null}

        <div className={`mode-signal mode-signal--${draft.mode}`}>
          <span>{draft.mode === "inspired" ? "Inspired by" : draft.mode}</span>
          <p>{generationModeCopy[draft.mode]}</p>
        </div>

        <SampleAttachment
          mode={draft.mode}
          file={draft.sample}
          permissionConfirmed={draft.permissionConfirmed}
          uploadState={uploadState}
          error={errors.sample ?? errors.permission}
          onFile={(file) => change({ type: "sample", value: file })}
          onPermissionChange={(confirmed) =>
            change({ type: "permission", value: confirmed })
          }
        />

        {draft.durationPreset === "custom" ? (
          <label className="custom-duration">
            <span>Duration in seconds</span>
            <input
              type="number"
              min={10}
              max={600}
              value={draft.durationSeconds}
              aria-invalid={errors.durationSeconds ? true : undefined}
              onChange={(event) =>
                change({
                  type: "custom-duration",
                  value: Number(event.currentTarget.value),
                })
              }
            />
            {errors.durationSeconds ? (
              <small role="alert">{errors.durationSeconds}</small>
            ) : null}
          </label>
        ) : null}

        {draft.durationSeconds > 60 ? (
          <div className="composer-duration-advisory" role="note">
            <TriangleAlert aria-hidden="true" />
            <p>
              <strong>Long local generation</strong>
              <span>
                Tracks over one minute can exhaust unified memory during final
                audio decoding. Test the idea at 30 seconds first.
              </span>
            </p>
          </div>
        ) : null}

        <div className="composer__actions">
          <div className="composer__chips">
            <ModeSelector
              value={draft.mode}
              onChange={(mode) => change({ type: "mode", value: mode })}
            />
            <Select
              value={draft.durationPreset}
              onValueChange={(value) => {
                if (value) {
                  change({ type: "duration", value: value as DurationPreset });
                }
              }}
            >
              <SelectTrigger
                aria-label="Duration"
                className="composer-chip composer-chip--duration"
                size="sm"
              >
                <SelectValue>
                  {durationLabels[draft.durationPreset]}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {(Object.keys(durationLabels) as DurationPreset[]).map(
                  (preset) => (
                    <SelectItem key={preset} value={preset}>
                      {durationLabels[preset]}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
            <Select
              value={draft.composition}
              onValueChange={(value) => {
                if (value) {
                  change({
                    type: "composition",
                    value: value as CompositionType,
                  });
                }
              }}
            >
              <SelectTrigger
                aria-label="Composition"
                className="composer-chip composer-chip--composition"
                size="sm"
              >
                <SelectValue>
                  {draft.composition === "instrumental"
                    ? "Instrumental"
                    : "Song"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem value="instrumental">Instrumental</SelectItem>
                <SelectItem value="song">Song</SelectItem>
              </SelectContent>
            </Select>
            <button
              ref={advancedControls}
              type="button"
              className="composer-chip"
              aria-label="Advanced controls"
              onClick={() => setPanelOpen(true)}
            >
              <SlidersHorizontal aria-hidden="true" /> Controls
            </button>
          </div>

          {activeJobId ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="composer-submit"
              disabled={cancelling}
              aria-label="Cancel"
              onClick={cancel}
            >
              <Square aria-hidden="true" />
              {cancelling ? "Cancelling" : "Cancel"}
            </Button>
          ) : (
            <Button
              type="submit"
              size="sm"
              className="composer-submit"
              disabled={submitting}
              aria-label="Generate"
            >
              <ArrowUp aria-hidden="true" />
              {submitting ? "Starting" : "Generate"}
            </Button>
          )}
        </div>

        {errors.submit ? (
          <p className="composer-error composer-error--submit" role="alert">
            {errors.submit}
          </p>
        ) : null}
      </form>

      <GenerationPanel
        open={panelOpen}
        draft={draft}
        errors={errors}
        onOpenChange={(open) => {
          setPanelOpen(open);
          if (!open) {
            requestAnimationFrame(() => advancedControls.current?.focus());
          }
        }}
        onFieldChange={(field, value) =>
          change({ type: "field", field, value })
        }
      />
    </>
  );
}
