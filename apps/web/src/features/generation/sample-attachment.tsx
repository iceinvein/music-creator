import type { Reference } from "@music-creator/domain";
import { FileAudio, Paperclip, Trash2, UploadCloud } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import type { ComposerMode } from "./mode-selector";

export type SampleUploadState = "idle" | "uploading" | "uploaded";

const supportedAudio = ".wav,.mp3,.m4a,.aac,.flac";

function fileSize(bytes: number): string {
  if (bytes < 1_024 * 1_024) return `${Math.max(Math.round(bytes / 1_024), 1)} KB`;
  return `${(bytes / (1_024 * 1_024)).toFixed(1)} MB`;
}

function duration(seconds: number): string {
  const total = Math.max(Math.round(seconds), 0);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

export function SampleAttachment({
  mode,
  file,
  existingReference,
  permissionConfirmed,
  uploadState,
  error,
  onFile,
  onExistingReferenceClear,
  onPermissionChange,
}: {
  mode: ComposerMode;
  file: File | undefined;
  existingReference?: Reference;
  permissionConfirmed: boolean;
  uploadState: SampleUploadState;
  error: string | undefined;
  onFile(file: File | undefined): void;
  onExistingReferenceClear?(): void;
  onPermissionChange(confirmed: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!file && input.current) input.current.value = "";
  }, [file]);

  const receiveFiles = (files: FileList | null) => {
    const next = files?.[0];
    if (next) onFile(next);
  };
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    receiveFiles(event.dataTransfer.files);
  };
  const showPermission = !existingReference && (mode !== "create" || file !== undefined);
  const selectedName = file?.name ?? existingReference?.originalName;

  return (
    <div
      className={`sample-attachment${dragging ? " is-dragging" : ""}`}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragging(false);
        }
      }}
      onDrop={drop}
    >
      <input
        ref={input}
        className="sr-only"
        type="file"
        accept={supportedAudio}
        aria-label={mode === "describe" ? "Attach audio to describe" : "Add sample"}
        onChange={(event) => receiveFiles(event.currentTarget.files)}
      />

      {file || existingReference ? (
        <div className="sample-file">
          <span className="sample-file__icon" aria-hidden="true">
            <FileAudio />
          </span>
          <span className="sample-file__copy">
            <strong>{selectedName}</strong>
            <small>
              {file
                ? `${fileSize(file.size)} · Local audio`
                : `${duration(existingReference!.durationSeconds)} · Saved attachment`}
            </small>
          </span>
          <button
            type="button"
            className="sample-file__remove"
            aria-label={`Remove ${selectedName}`}
            disabled={uploadState === "uploading"}
            onClick={() => {
              if (input.current) input.current.value = "";
              if (file) onFile(undefined);
              else onExistingReferenceClear?.();
            }}
          >
            <Trash2 />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="sample-add"
          onClick={() => input.current?.click()}
        >
          {dragging ? <UploadCloud aria-hidden="true" /> : <Paperclip aria-hidden="true" />}
          {dragging
            ? "Drop audio here"
            : mode === "describe"
              ? "Attach audio"
              : "Add sample"}
          <span>or drag audio</span>
        </button>
      )}

      {showPermission ? (
        <label className="permission-check">
          <input
            type="checkbox"
            checked={permissionConfirmed}
            onChange={(event) => onPermissionChange(event.currentTarget.checked)}
          />
          <span>
            {file
              ? "I have permission to analyze or generate from this audio."
              : "I have permission to use this audio."}
          </span>
        </label>
      ) : null}

      {uploadState === "uploading" ? (
        <p className="sample-upload-status" role="status">
          <span aria-hidden="true" /> Uploading sample…
        </p>
      ) : null}
      {uploadState === "uploaded" ? (
        <p className="sample-upload-status is-complete" role="status">
          Reference ready
        </p>
      ) : null}
      {error ? (
        <p className="composer-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
