import type { Track } from "@music-creator/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { apiClient, type TrackListInput } from "@/api/client";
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
import { EmptyState } from "@/components/empty-state";
import { usePlayback } from "@/features/player/playback-provider";
import { formatPlaybackTime } from "@/features/player/signal-ribbon";

const trashFilters = {
  trashed: "true",
  sort: "newest",
  limit: "50",
} as TrackListInput;

function trashedDate(track: Track): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    track.trashedAt ?? track.createdAt,
  );
}

export function TrashPage() {
  const queryClient = useQueryClient();
  const playback = usePlayback();
  const tracksQuery = useQuery(apiQueryOptions.tracks(trashFilters));
  const [confirmingTrack, setConfirmingTrack] = useState<Track>();
  const [message, setMessage] = useState<string>();

  const refresh = (trackId: string) => {
    void queryClient.invalidateQueries({ queryKey: ["tracks"] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.track(trackId) });
  };
  const restoreMutation = useMutation({
    mutationFn: (track: Track) => apiClient.restoreTrack(track.id),
    onSuccess: (restored) => {
      setMessage(`${restored.title} returned to the catalogue.`);
      refresh(restored.id);
    },
    onError: () => setMessage("The track could not be restored."),
  });
  const deleteMutation = useMutation({
    mutationFn: (track: Track) =>
      apiClient.deleteTrackPermanently(track.id).then(() => track),
    onSuccess: (track) => {
      playback.remove(track.id);
      setMessage(`${track.title} was permanently deleted.`);
      refresh(track.id);
    },
    onError: () => setMessage("The track could not be permanently deleted."),
  });

  const tracks = (tracksQuery.data?.items ?? []) as Track[];

  return (
    <div className="page-frame trash-page">
      <header className="page-header catalogue-header">
        <div>
          <p className="eyebrow">Recoverable storage</p>
          <h1>Trash</h1>
          <p className="catalogue-header__description">
            Restore local masters or remove them permanently.
          </p>
        </div>
        <Button nativeButton={false} variant="outline" render={<Link to="/catalogue" />}>
          <ArrowLeft aria-hidden="true" /> Back to catalogue
        </Button>
      </header>

      <div className="trash-warning">
        <Trash2 aria-hidden="true" />
        <p><strong>Permanent means permanent.</strong> The second delete action cannot be undone.</p>
      </div>
      {message ? <p className="catalogue-notice" role="status">{message}</p> : null}

      {tracksQuery.isPending ? (
        <div className="catalogue-loading" role="status">Reading Trash…</div>
      ) : tracksQuery.isError ? (
        <div className="catalogue-loading" role="alert">Trash could not be read.</div>
      ) : tracks.length ? (
        <ol className="trash-ledger" aria-label="Trashed tracks">
          {tracks.map((track) => (
            <li key={track.id}>
              <div className="trash-ledger__mark"><Trash2 aria-hidden="true" /></div>
              <div className="trash-ledger__identity">
                <strong>{track.title}</strong>
                <p>{formatPlaybackTime(track.durationSeconds)} · trashed {trashedDate(track)}</p>
              </div>
              <div className="trash-ledger__actions">
                <Button
                  variant="outline"
                  disabled={restoreMutation.isPending && restoreMutation.variables?.id === track.id}
                  aria-label={`Restore ${track.title}`}
                  onClick={() => restoreMutation.mutate(track)}
                >
                  <RotateCcw aria-hidden="true" /> Restore
                </Button>
                <Button
                  variant="destructive"
                  disabled={deleteMutation.isPending && deleteMutation.variables?.id === track.id}
                  aria-label={`Delete ${track.title} permanently`}
                  onClick={() => setConfirmingTrack(track)}
                >
                  <Trash2 aria-hidden="true" /> Delete permanently
                </Button>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          eyebrow="Nothing discarded"
          title="Trash is empty."
          description="Tracks moved out of the catalogue will wait here."
          icon={Trash2}
          action={
            <Button nativeButton={false} variant="outline" render={<Link to="/catalogue" />}>
              Return to catalogue
            </Button>
          }
        />
      )}

      <Dialog
        open={confirmingTrack !== undefined}
        onOpenChange={(open) => { if (!open) setConfirmingTrack(undefined); }}
      >
        <DialogContent className="confirmation-dialog confirmation-dialog--danger">
          <DialogHeader>
            <p className="eyebrow">Second confirmation</p>
            <DialogTitle>Delete {confirmingTrack?.title} permanently?</DialogTitle>
            <DialogDescription>
              This removes the catalogue record. It cannot be restored after this step.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmingTrack(undefined)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (!confirmingTrack) return;
                deleteMutation.mutate(confirmingTrack);
                setConfirmingTrack(undefined);
              }}
            >
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
