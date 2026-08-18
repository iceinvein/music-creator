import type {
  CompositionType,
  GenerationMode,
  GenerationQuality,
  GenerationRequest,
  Reference,
} from "@music-creator/domain";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  ScanSearch,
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
import {
  generationModeCopy,
  ModeSelector,
  type ComposerMode,
} from "./mode-selector";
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
  mode: ComposerMode;
  referenceMode: Exclude<GenerationMode, "create">;
  composition: CompositionType;
  durationPreset: DurationPreset;
  durationSeconds: number;
  sample?: File;
  existingReference?: Reference;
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
  mode?: ComposerMode;
  referenceMode?: Exclude<GenerationMode, "create">;
  composition?: CompositionType;
  durationPreset?: DurationPreset;
  durationSeconds?: number;
  bpm?: string;
  key?: string;
  timeSignature?: string;
  seed?: string;
  modelId?: string;
  existingReference?: Reference;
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

type ComposerSubmissionAction = "describe" | "generate";

type DraftAction =
  | { type: "prompt"; value: string }
  | { type: "mode"; value: ComposerMode }
  | { type: "composition"; value: CompositionType }
  | { type: "duration"; value: DurationPreset }
  | { type: "custom-duration"; value: number }
  | { type: "sample"; value: File | undefined }
  | { type: "existing-reference"; value: Reference | undefined }
  | { type: "reset"; value: GenerationDraftPrefill }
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
  referenceMode: "inspired",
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
  const reference = value.existingReference;
  const validReference =
    reference &&
    typeof reference === "object" &&
    typeof (reference as Record<string, unknown>).id === "string" &&
    typeof (reference as Record<string, unknown>).originalName === "string" &&
    typeof (reference as Record<string, unknown>).mimeType === "string" &&
    typeof (reference as Record<string, unknown>).durationSeconds === "number" &&
    typeof (reference as Record<string, unknown>).createdAt === "number"
      ? (reference as Reference)
      : undefined;
  return {
    ...(typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
    ...(mode === "create" ||
    mode === "inspired" ||
    mode === "remix" ||
    mode === "describe"
      ? { mode }
      : {}),
    ...(mode === "inspired" || mode === "remix"
      ? { referenceMode: mode }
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
    ...(validReference ? { existingReference: validReference } : {}),
  };
}

function draftReducer(
  state: GenerationDraft,
  action: DraftAction,
): GenerationDraft {
  switch (action.type) {
    case "prompt":
      return { ...state, prompt: action.value };
    case "mode": {
      if (
        action.value === "create" &&
        (state.sample || state.existingReference)
      ) {
        const {
          sample: _sample,
          existingReference: _reference,
          ...draftWithoutAttachment
        } = state;
        return {
          ...draftWithoutAttachment,
          mode: "create",
          permissionConfirmed: false,
        };
      }
      return {
        ...state,
        mode: action.value,
        ...(action.value === "inspired" || action.value === "remix"
          ? { referenceMode: action.value }
          : {}),
      };
    }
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
      const { existingReference: _reference, ...draftWithoutReference } = state;
      return {
        ...draftWithoutReference,
        sample: action.value,
        mode: state.mode === "create" ? "inspired" : state.mode,
      };
    }
    case "existing-reference": {
      if (!action.value) {
        const { existingReference: _reference, ...draftWithoutReference } = state;
        return { ...draftWithoutReference, permissionConfirmed: false };
      }
      const { sample: _sample, ...draftWithoutSample } = state;
      return {
        ...draftWithoutSample,
        existingReference: action.value,
        permissionConfirmed: true,
      };
    }
    case "reset":
      return { ...initialDraft, ...action.value };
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
  if (draft.mode !== "describe" && prompt.length === 0) {
    errors.prompt = "Describe the track you want to create.";
  } else if (draft.mode === "describe" && prompt.length > 500) {
    errors.prompt = "Keep the analysis request under 500 characters.";
  } else if (prompt.length > 2_000) {
    errors.prompt = "Keep the track description under 2,000 characters.";
  }
  if (
    draft.mode !== "describe" &&
    (!Number.isSafeInteger(draft.durationSeconds) ||
      draft.durationSeconds < 10 ||
      draft.durationSeconds > 600)
  ) {
    errors.durationSeconds = "Duration must be between 10 and 600 seconds.";
  }
  if (
    draft.mode !== "create" &&
    !draft.sample &&
    !draft.existingReference
  ) {
    errors.sample =
      draft.mode === "inspired"
        ? "Add a reference sample for Inspired By mode."
        : draft.mode === "remix"
          ? "Add source audio for Remix mode."
          : "Attach the audio you want described.";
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
      errors.permission =
        draft.mode === "describe"
          ? "Confirm that you have permission to analyze this audio."
          : "Confirm that you have permission to use this audio.";
    }
  }
  if (draft.mode !== "describe" &&
    draft.bpm.length > 0 &&
    optionalInteger(draft.bpm, 30, 300) === undefined
  ) {
    errors.bpm = "BPM must be a whole number from 30 to 300.";
  }
  if (draft.mode !== "describe" && draft.key.trim().length > 32) {
    errors.key = "Keep the key under 32 characters.";
  }
  if (draft.mode !== "describe" &&
    draft.language.length > 0 &&
    (draft.language.trim().length < 2 || draft.language.trim().length > 32)
  ) {
    errors.language = "Choose a supported vocal language.";
  }
  if (draft.mode !== "describe" && draft.lyrics.length > 20_000) {
    errors.lyrics = "Keep lyrics under 20,000 characters.";
  }
  if (draft.mode !== "describe" &&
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
  if (draft.mode === "describe") {
    throw new Error("Describe mode does not create a generation request.");
  }
  const mode: GenerationMode = draft.mode;
  const bpm = optionalInteger(draft.bpm, 30, 300);
  const seed = optionalInteger(draft.seed, 0, Number.MAX_SAFE_INTEGER);
  const song = draft.composition === "song";
  const writtenLyrics = song && draft.lyricsMode === "written";
  return {
    conversationId,
    prompt: draft.prompt.trim(),
    mode,
    composition: draft.composition,
    durationSeconds: draft.durationSeconds,
    ...(mode === "create" || !referenceId ? {} : { referenceId }),
    ...(song ? { lyricsMode: draft.lyricsMode } : {}),
    ...(writtenLyrics && draft.lyrics.length > 0
      ? { lyrics: draft.lyrics }
      : {}),
    ...(song && draft.language ? { language: draft.language } : {}),
    ...(bpm === undefined ? {} : { bpm }),
    ...(draft.key.trim() ? { key: draft.key.trim() } : {}),
    ...(draft.timeSignature ? { timeSignature: draft.timeSignature } : {}),
    ...(seed === undefined ? {} : { seed }),
    ...(mode === "remix"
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
  const jobKindFromNavigation =
    location.state &&
    typeof location.state === "object" &&
    "activeJobKind" in location.state &&
    location.state.activeJobKind === "analysis"
      ? "analysis"
      : "generation";
  const [draft, dispatch] = useReducer(draftReducer, {
    ...initialDraft,
    ...navigationDraft,
  });
  const [errors, setErrors] = useState<GenerationValidationErrors>({});
  const [panelOpen, setPanelOpen] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<
    ComposerSubmissionAction | undefined
  >(undefined);
  const [cancelling, setCancelling] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | undefined>(
    jobFromNavigation,
  );
  const [activeJobKind, setActiveJobKind] = useState<
    "generation" | "analysis"
  >(jobKindFromNavigation);
  const [uploadState, setUploadState] = useState<SampleUploadState>("idle");
  const [draftAnnouncement, setDraftAnnouncement] = useState("");
  const createdConversationId = useRef<string | undefined>(undefined);
  const advancedControls = useRef<HTMLButtonElement>(null);
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const submitting = submittingAction !== undefined;
  const showAttachedFileActions =
    draft.sample !== undefined || draft.existingReference !== undefined;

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

  useEffect(() => {
    if (!navigationDraft) return;
    dispatch({ type: "reset", value: navigationDraft });
    setErrors({});
    setUploadState("idle");
    setDraftAnnouncement(
      navigationDraft.mode === "remix"
        ? "Remix setup loaded from the audio description."
        : "Create setup loaded from the audio description.",
    );
    promptInput.current?.focus({ preventScroll: false });
  }, [location.key]);

  const change = (action: DraftAction) => {
    dispatch(action);
    setErrors({});
    if (
      action.type === "sample" ||
      (action.type === "mode" && action.value === "create")
    ) {
      setUploadState("idle");
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const action: ComposerSubmissionAction =
      submitter instanceof HTMLElement &&
      submitter.dataset.composerAction === "describe"
        ? "describe"
        : "generate";
    const submissionDraft: GenerationDraft =
      action === "describe"
        ? draft.mode === "describe"
          ? draft
          : { ...draft, mode: "describe", prompt: "" }
        : draft.mode === "describe"
          ? { ...draft, mode: draft.referenceMode }
          : draft;
    const nextErrors = validateDraft(submissionDraft);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setSubmittingAction(action);
    setErrors({});
    try {
      let targetConversationId =
        conversationId ?? createdConversationId.current;
      if (!targetConversationId) {
        const conversation = await apiClient.createConversation({
          title: conversationTitle(
            submissionDraft.prompt ||
              submissionDraft.sample?.name ||
              submissionDraft.existingReference?.originalName ||
              "Describe a track",
          ),
        });
        targetConversationId = conversation.id;
        createdConversationId.current = conversation.id;
        void queryClient.invalidateQueries({
          queryKey: queryKeys.conversations,
        });
      }

      let referenceId = submissionDraft.existingReference?.id;
      if (submissionDraft.mode !== "create" && submissionDraft.sample) {
        setUploadState("uploading");
        const reference = await apiClient.uploadReference(submissionDraft.sample);
        referenceId = reference.id;
        setUploadState("uploaded");
      }

      const created =
        submissionDraft.mode === "describe"
          ? await apiClient.createAnalysis({
              conversationId: targetConversationId,
              referenceId: referenceId!,
              ...(submissionDraft.prompt.trim()
                ? { question: submissionDraft.prompt.trim() }
                : {}),
              engineId: "ace-step",
              modelId: submissionDraft.modelId,
            })
          : await apiClient.createGeneration(
              generationRequest(
                submissionDraft,
                targetConversationId,
                referenceId,
              ),
            );
      setActiveJobId(created.job.id);
      setActiveJobKind(created.job.kind);
      if (action === "generate") {
        dispatch({ type: "prompt", value: "" });
        setDraftAnnouncement("Generation started. Track description cleared.");
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.conversation(targetConversationId),
      });
      if (!conversationId) {
        navigate(`/chat/${targetConversationId}`, {
          state: {
            activeJobId: created.job.id,
            activeJobKind: created.job.kind,
          },
        });
      }
    } catch (error) {
      setUploadState("idle");
      setErrors({
        submit:
          error instanceof ApiError
            ? error.message
            : submissionDraft.mode === "describe"
              ? "The audio analysis could not be started."
              : "The generation could not be started.",
      });
    } finally {
      setSubmittingAction(undefined);
    }
  };

  const cancel = async () => {
    if (!activeJobId || cancelling) return;
    setCancelling(true);
    setErrors({});
    try {
      if (activeJobKind === "analysis") {
        await apiClient.cancelAnalysis(activeJobId);
      } else {
        await apiClient.cancelGeneration(activeJobId);
      }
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
            : activeJobKind === "analysis"
              ? "The audio analysis could not be cancelled."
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
          {draft.mode === "describe"
            ? "Analysis request"
            : "Track description"}
        </label>
        <textarea
          ref={promptInput}
          id="track-prompt"
          rows={3}
          maxLength={draft.mode === "describe" ? 500 : 2_000}
          aria-label={
            draft.mode === "describe" ? "Analysis request" : "Track description"
          }
          aria-invalid={errors.prompt ? true : undefined}
          value={draft.prompt}
          placeholder={
            draft.mode === "describe"
              ? "Attach a track and I’ll describe what I hear…"
              : "Nocturnal UK garage, clipped drums, distant vocal fragments…"
          }
          onChange={(event) =>
            change({ type: "prompt", value: event.currentTarget.value })
          }
        />
        {draftAnnouncement ? (
          <p className="sr-only" role="status" aria-live="polite">
            {draftAnnouncement}
          </p>
        ) : null}
        {errors.prompt ? (
          <p className="composer-error" role="alert">
            {errors.prompt}
          </p>
        ) : null}

        <div className={`mode-signal mode-signal--${draft.mode}`}>
          <span>
            {draft.mode === "inspired"
              ? "Inspired by"
              : draft.mode === "describe"
                ? "Audio analysis"
                : draft.mode}
          </span>
          <p>{generationModeCopy[draft.mode]}</p>
        </div>

        <SampleAttachment
          mode={draft.mode}
          file={draft.sample}
          {...(draft.existingReference
            ? { existingReference: draft.existingReference }
            : {})}
          permissionConfirmed={draft.permissionConfirmed}
          uploadState={uploadState}
          error={errors.sample ?? errors.permission}
          onFile={(file) => change({ type: "sample", value: file })}
          onExistingReferenceClear={() =>
            change({ type: "existing-reference", value: undefined })
          }
          onPermissionChange={(confirmed) =>
            change({ type: "permission", value: confirmed })
          }
        />

        {draft.mode !== "describe" && draft.durationPreset === "custom" ? (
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

        {draft.mode !== "describe" && draft.durationSeconds > 60 ? (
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

        <div
          className={`composer__actions${showAttachedFileActions ? " composer__actions--dual" : ""}`}
        >
          <div className="composer__chips">
            <ModeSelector
              value={draft.mode}
              onChange={(mode) => change({ type: "mode", value: mode })}
            />
            {draft.mode !== "describe" ? (
              <>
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
              </>
            ) : null}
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
            <div
              className={`composer-submit-group${showAttachedFileActions ? " composer-submit-group--dual" : ""}`}
            >
              {showAttachedFileActions ? (
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  className="composer-submit composer-submit--secondary"
                  data-composer-action="generate"
                  disabled={submitting}
                  aria-label="Generate from audio"
                >
                  <ArrowUp aria-hidden="true" />
                  {submittingAction === "generate"
                    ? "Starting"
                    : "Generate from audio"}
                </Button>
              ) : null}
              <Button
                type="submit"
                size="sm"
                className="composer-submit"
                data-composer-action={
                  showAttachedFileActions || draft.mode === "describe"
                    ? "describe"
                    : "generate"
                }
                disabled={submitting}
                aria-label={
                  showAttachedFileActions || draft.mode === "describe"
                    ? "Describe audio"
                    : "Generate"
                }
              >
                {showAttachedFileActions || draft.mode === "describe" ? (
                  <ScanSearch aria-hidden="true" />
                ) : (
                  <ArrowUp aria-hidden="true" />
                )}
                {submittingAction === "describe"
                  ? "Listening"
                  : submittingAction === "generate" &&
                      !showAttachedFileActions
                    ? "Starting"
                    : showAttachedFileActions || draft.mode === "describe"
                      ? "Describe audio"
                      : "Generate"}
              </Button>
            </div>
          )}
        </div>

        {errors.submit ? (
          <p className="composer-error composer-error--submit" role="alert">
            {errors.submit}
          </p>
        ) : null}
      </form>

      {draft.mode === "describe" ? null : (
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
      )}
    </>
  );
}
