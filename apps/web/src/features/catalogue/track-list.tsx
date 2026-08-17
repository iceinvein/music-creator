import type { Track } from "@music-creator/domain";
import { Heart, Pause, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePlayback } from "@/features/player/playback-provider";
import {
  formatPlaybackTime,
  SignalRibbon,
} from "@/features/player/signal-ribbon";

interface TrackListProps {
  tracks: Track[];
  search: string;
  onFavourite(track: Track): void;
  onTrash(track: Track): void;
  favouritePendingId?: string;
  trashPendingId?: string;
}

function formatCreated(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(timestamp);
}

export function TrackList({
  tracks,
  search,
  onFavourite,
  onTrash,
  favouritePendingId,
  trashPendingId,
}: TrackListProps) {
  const playback = usePlayback();
  const [confirmingTrack, setConfirmingTrack] = useState<Track>();

  const togglePlayback = (track: Track) => {
    const isPlaying = playback.currentTrack?.id === track.id && playback.isPlaying;
    if (isPlaying) playback.pause();
    else void playback.play(track, tracks).catch(() => {});
  };

  const seek = (track: Track, seconds: number) => {
    if (playback.currentTrack?.id === track.id) playback.seek(seconds);
    else {
      void playback
        .play(track, tracks)
        .then(() => playback.seek(seconds))
        .catch(() => {});
    }
  };

  return (
    <>
      <ol className="track-ledger" aria-label="Catalogue tracks">
        {tracks.map((track, index) => {
          const isCurrent = playback.currentTrack?.id === track.id;
          const isPlaying = isCurrent && playback.isPlaying;
          const detailHref = `/catalogue/${track.id}${search}`;
          return (
            <li key={track.id} className={isCurrent ? "is-current" : undefined}>
              <article className="track-ledger__row" aria-label={track.title}>
                <div className="track-ledger__index" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </div>
                <button
                  type="button"
                  className="track-ledger__play"
                  aria-label={`${isPlaying ? "Pause" : "Play"} ${track.title}`}
                  onClick={() => togglePlayback(track)}
                >
                  {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
                </button>
                <div className="track-ledger__identity">
                  <Link
                    to={detailHref}
                    aria-label={track.title}
                    data-track-detail-id={track.id}
                  >
                    {track.title}
                  </Link>
                  <p>
                    <span>{track.genre ?? "Unclassified"}</span>
                    <span>{track.generationMode}</span>
                    <span>{track.compositionType}</span>
                  </p>
                </div>
                <div className="track-ledger__signal">
                  <span className="track-ledger__datum" aria-hidden="true" />
                  <SignalRibbon
                    peaks={track.waveformPeaks}
                    currentTime={isCurrent ? playback.currentTime : 0}
                    duration={track.durationSeconds}
                    label={`Seek ${track.title}`}
                    onSeek={(seconds) => seek(track, seconds)}
                  />
                </div>
                <div className="track-ledger__facts">
                  <span>{formatPlaybackTime(track.durationSeconds)}</span>
                  <span>{track.bpm ? `${track.bpm} BPM` : "Free tempo"}</span>
                  <span>{formatCreated(track.createdAt)}</span>
                </div>
                <div className="track-ledger__actions">
                  <button
                    type="button"
                    className={track.isFavourite ? "is-active" : undefined}
                    aria-label={
                      track.isFavourite
                        ? `Remove ${track.title} from favourites`
                        : `Favourite ${track.title}`
                    }
                    aria-pressed={track.isFavourite}
                    disabled={favouritePendingId === track.id}
                    onClick={() => onFavourite(track)}
                  >
                    <Heart fill={track.isFavourite ? "currentColor" : "none"} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${track.title} to trash`}
                    disabled={trashPendingId === track.id}
                    onClick={() => setConfirmingTrack(track)}
                  >
                    <Trash2 />
                  </button>
                </div>
              </article>
            </li>
          );
        })}
      </ol>

      <Dialog
        open={confirmingTrack !== undefined}
        onOpenChange={(open) => {
          if (!open) setConfirmingTrack(undefined);
        }}
      >
        <DialogContent className="confirmation-dialog">
          <DialogHeader>
            <p className="eyebrow">Recoverable action</p>
            <DialogTitle>Move {confirmingTrack?.title} to trash?</DialogTitle>
            <DialogDescription>
              The master leaves the catalogue, but can still be restored from Trash.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmingTrack(undefined)}>
              Keep track
            </Button>
            <Button
              variant="destructive"
              disabled={trashPendingId === confirmingTrack?.id}
              onClick={() => {
                if (!confirmingTrack) return;
                onTrash(confirmingTrack);
                setConfirmingTrack(undefined);
              }}
            >
              Move to trash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
