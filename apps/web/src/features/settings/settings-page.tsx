import type {
  StorageCleanupCategory,
  StorageStatus,
} from "@music-creator/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArchiveRestore,
  Database,
  FileClock,
  FolderCog,
  HardDrive,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { apiClient, ApiError } from "@/api/client";
import { apiQueryOptions, queryKeys } from "@/api/query-options";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

const cleanupDetails = {
  logs: {
    label: "Runtime logs",
    action: "Clear runtime logs",
    description: "Diagnostic output from local engine and server sessions.",
    icon: FileClock,
    bytes: (storage: StorageStatus) => storage.logsBytes,
  },
  temporary: {
    label: "Temporary generation files",
    action: "Clear temporary generation files",
    description: "Interrupted staging work and completed engine handoff files.",
    icon: FolderCog,
    bytes: (storage: StorageStatus) => storage.temporaryBytes,
  },
  trash: {
    label: "Trashed masters",
    action: "Empty trashed masters",
    description: "Track records and managed audio already moved to Trash.",
    icon: Trash2,
    bytes: (storage: StorageStatus) => storage.trashBytes,
  },
} as const;

export function SettingsPage() {
  const queryClient = useQueryClient();
  const storageQuery = useQuery(apiQueryOptions.storage());
  const storage = storageQuery.data as StorageStatus | undefined;
  const [confirming, setConfirming] = useState<StorageCleanupCategory>();
  const [message, setMessage] = useState<string>();

  const cleanupMutation = useMutation({
    mutationFn: (category: StorageCleanupCategory) =>
      apiClient.cleanupStorage([category]),
    onSuccess: (nextStorage, category) => {
      queryClient.setQueryData(queryKeys.storage, nextStorage);
      setMessage(`${cleanupDetails[category].label} cleared.`);
      setConfirming(undefined);
      if (category === "trash") {
        void queryClient.invalidateQueries({ queryKey: ["tracks"] });
      }
    },
    onError: (error) =>
      setMessage(error instanceof ApiError ? error.message : "Local storage could not be cleaned."),
  });

  if (storageQuery.isPending) {
    return <div className="page-frame settings-page"><div className="settings-page__status" role="status">Measuring local storage…</div></div>;
  }
  if (storageQuery.isError || !storage) {
    return <div className="page-frame settings-page"><div className="settings-page__status" role="alert">Storage details could not be read.</div></div>;
  }

  const storageRows = [
    { label: "Models", bytes: storage.modelBytes, className: "is-model" },
    { label: "Tracks", bytes: storage.trackBytes, className: "is-media" },
    { label: "References", bytes: storage.referenceBytes, className: "is-media" },
    { label: "Trash", bytes: storage.trashBytes, className: "is-media" },
    { label: "Runtime logs", bytes: storage.logsBytes, className: "is-logs" },
    { label: "Temporary", bytes: storage.temporaryBytes, className: "is-temporary" },
  ];
  const selection = confirming ? cleanupDetails[confirming] : undefined;

  return (
    <div className="page-frame settings-page">
      <header className="page-header settings-header">
        <div>
          <p className="eyebrow">Local workspace</p>
          <h1>Settings</h1>
          <p>Every byte stays inside the managed data directory.</p>
        </div>
        <div className="settings-total">
          <HardDrive aria-hidden="true" />
          <span><strong>{formatBytes(storage.totalBytes)}</strong> total local data</span>
        </div>
      </header>

      {message ? <p className="model-notice" role="status">{message}</p> : null}

      <section
        id="storage"
        className="storage-ledger"
        aria-labelledby="storage-ledger-title"
      >
        <header>
          <div>
            <p className="model-section-label">Storage ledger</p>
            <h2 id="storage-ledger-title">Managed data</h2>
          </div>
          <span>Measured on disk</span>
        </header>
        <div className="storage-ledger__bar" aria-hidden="true">
          {storageRows.map((row) => (
            <span
              key={row.label}
              className={row.className}
              style={{ width: `${storage.totalBytes ? Math.max((row.bytes / storage.totalBytes) * 100, row.bytes ? 0.8 : 0) : 0}%` }}
            />
          ))}
        </div>
        <dl>
          {storageRows.map((row) => (
            <div key={row.label}>
              <dt><i className={row.className} />{row.label}</dt>
              <dd>{formatBytes(row.bytes)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="local-paths">
        <header>
          <p className="model-section-label">Local paths</p>
          <h2>On this machine</h2>
        </header>
        <dl>
          <div>
            <dt><Database aria-hidden="true" /> Data directory</dt>
            <dd>{storage.dataDirectory}</dd>
          </div>
          <div>
            <dt><FileClock aria-hidden="true" /> Runtime logs</dt>
            <dd>{storage.logsDirectory}</dd>
          </div>
        </dl>
      </section>

      <section className="cleanup-panel">
        <header>
          <div>
            <p className="model-section-label">Storage maintenance</p>
            <h2>Cleanup actions</h2>
          </div>
          <p>Each action removes only its named category.</p>
        </header>
        <ul>
          {(Object.keys(cleanupDetails) as StorageCleanupCategory[]).map((category) => {
            const detail = cleanupDetails[category];
            const Icon = detail.icon;
            const bytes = detail.bytes(storage);
            return (
              <li key={category}>
                <span className="cleanup-panel__icon" aria-hidden="true"><Icon /></span>
                <div><strong>{detail.label}</strong><p>{detail.description}</p></div>
                <span className="cleanup-panel__bytes">{formatBytes(bytes)}</span>
                <Button
                  variant={category === "trash" ? "destructive" : "outline"}
                  disabled={bytes === 0 || cleanupMutation.isPending}
                  aria-label={detail.action}
                  onClick={() => setConfirming(category)}
                >
                  {category === "trash" ? <Trash2 /> : <ArchiveRestore />}
                  Clear
                </Button>
              </li>
            );
          })}
        </ul>
      </section>

      <Dialog open={confirming !== undefined} onOpenChange={(open) => { if (!open) setConfirming(undefined); }}>
        <DialogContent className="confirmation-dialog confirmation-dialog--danger">
          <DialogHeader>
            <p className="eyebrow">Explicit cleanup</p>
            <DialogTitle>Clear selected local data?</DialogTitle>
            <DialogDescription>
              Only the category listed below will be removed. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {selection && confirming ? (
            <div className="cleanup-confirmation">
              <strong>{selection.label}</strong>
              <span>{formatBytes(selection.bytes(storage))}</span>
              <p>{selection.description}</p>
            </div>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={cleanupMutation.isPending}
              onClick={() => setConfirming(undefined)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={cleanupMutation.isPending}
              onClick={() => {
                if (!confirming) return;
                cleanupMutation.mutate(confirming);
              }}
            >
              {cleanupMutation.isPending ? "Clearing…" : "Clear selected data"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
