import type { Track, TrackDetail } from "@music-creator/domain";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarClock,
  Download,
  ExternalLink,
  FileAudio,
  Pause,
  Play,
  Trash2,
} from "lucide-react";
import { Link, useNavigate } from "react-router";
import { useState } from "react";
import { apiClient } from "@/api/client";
import { apiQueryOptions } from "@/api/query-options";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { usePlayback } from "@/features/player/playback-provider";
import { SignalRibbon } from "@/features/player/signal-ribbon";

interface TrackDetailSheetProps {
  trackId: string;
  returnSearch: string;
  onTrash(track: Track): void;
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(timestamp?: number): string {
  if (timestamp === undefined) return "Never";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(timestamp);
}

function readable(value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const generationModeLabels = {
  create: "Create",
  inspired: "Inspired By",
  remix: "Remix",
} as const;

function formatGenerationTime(seconds?: number): string {
  if (seconds === undefined) return "Not recorded";
  if (seconds < 60) return `${seconds.toFixed(1)} seconds`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${Math.round(seconds % 60)}s`;
}

export function TrackDetailSheet({
  trackId,
  returnSearch,
  onTrash,
}: TrackDetailSheetProps) {
  const navigate = useNavigate();
  const playback = usePlayback();
  const [confirmingTrash, setConfirmingTrash] = useState(false);
  const trackQuery = useQuery(apiQueryOptions.track(trackId));
  const track = trackQuery.data as TrackDetail | undefined;
  const isCurrent = playback.currentTrack?.id === trackId;
  const isPlaying = isCurrent && playback.isPlaying;

  const close = () => {
    navigate(`/catalogue${returnSearch}`, { replace: true });
    requestAnimationFrame(() => {
      const trigger = [
        ...document.querySelectorAll<HTMLAnchorElement>("[data-track-detail-id]"),
      ].find((element) => element.dataset.trackDetailId === trackId);
      trigger?.focus();
    });
  };
  const togglePlayback = () => {
    if (!track) return;
    if (isPlaying) playback.pause();
    else void playback.play(track).catch(() => {});
  };
  const seek = (seconds: number) => {
    if (!track) return;
    if (isCurrent) playback.seek(seconds);
    else {
      void playback
        .play(track)
        .then(() => playback.seek(seconds))
        .catch(() => {});
    }
  };

  const settings = track
    ? Object.entries(track.parameters).filter(
        ([key, value]) =>
          !["conversationId", "prompt", "referenceId", "mode"].includes(key) &&
          value !== undefined,
      )
    : [];

  return (
    <Sheet open onOpenChange={(open) => { if (!open) close(); }}>
      <SheetContent className="track-detail-sheet">
        {trackQuery.isPending ? (
          <div className="track-detail-sheet__status" role="status">
            Reading local master…
          </div>
        ) : trackQuery.isError || !track ? (
          <div className="track-detail-sheet__status" role="alert">
            <p>This master could not be opened.</p>
            <Button variant="outline" onClick={close}>Return to catalogue</Button>
          </div>
        ) : (
          <>
            <SheetHeader className="track-detail-sheet__header">
              <p className="eyebrow">Master record</p>
              <SheetTitle>{track.title}</SheetTitle>
              <SheetDescription>
                Created {formatDate(track.createdAt)} · {track.playCount} plays
              </SheetDescription>
            </SheetHeader>

            <div className="track-detail-sheet__body">
              <section className="detail-signal" aria-label="Track playback">
                <button
                  type="button"
                  className="detail-signal__play"
                  aria-label={`${isPlaying ? "Pause" : "Play"} ${track.title}`}
                  onClick={togglePlayback}
                >
                  {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
                </button>
                <SignalRibbon
                  peaks={track.waveformPeaks}
                  currentTime={isCurrent ? playback.currentTime : 0}
                  duration={track.durationSeconds}
                  label={`Seek ${track.title}`}
                  onSeek={seek}
                />
              </section>

              <div className="detail-downloads" aria-label="Track files">
                <a href={apiClient.trackDownloadUrl(track.id, "wav")} download>
                  <Download aria-hidden="true" /> WAV <span>{formatBytes(track.files.wavBytes)}</span>
                </a>
                <a href={apiClient.trackDownloadUrl(track.id, "mp3")} download>
                  <Download aria-hidden="true" /> MP3 <span>{formatBytes(track.files.mp3Bytes)}</span>
                </a>
              </div>

              <section className="detail-section detail-section--prompt">
                <p className="detail-section__label">Prompt</p>
                <h2>Creative direction</h2>
                <blockquote>{track.prompt}</blockquote>
                <p className="detail-blueprint">
                  {track.blueprintSummary ?? "No separate blueprint summary was recorded."}
                </p>
              </section>

              <section className="detail-section">
                <p className="detail-section__label">Generation record</p>
                <h2>Engine and settings</h2>
                <dl className="detail-facts">
                  <div><dt>Engine</dt><dd>{track.engineId}</dd></div>
                  <div><dt>Model</dt><dd>{track.modelId}</dd></div>
                  <div><dt>Mode</dt><dd>{generationModeLabels[track.generationMode]}</dd></div>
                  <div><dt>Seed</dt><dd>{track.seed ?? "Automatic"}</dd></div>
                  <div><dt>Generated</dt><dd>{formatDate(track.generatedAt)}</dd></div>
                  <div><dt>Generation time</dt><dd>{formatGenerationTime(track.generationElapsedSeconds)}</dd></div>
                  {settings.map(([key, value]) => (
                    <div key={key}><dt>{key.replaceAll(/([A-Z])/g, " $1")}</dt><dd>{readable(value)}</dd></div>
                  ))}
                </dl>
              </section>

              <section className="detail-section">
                <p className="detail-section__label">Source relationship</p>
                <h2>{track.reference ? `${generationModeLabels[track.generationMode]} reference` : "No reference audio"}</h2>
                {track.reference ? (
                  <div className="reference-record">
                    <FileAudio aria-hidden="true" />
                    <div><strong>{track.reference.originalName}</strong><span>{track.reference.mimeType}</span></div>
                    <span>{track.reference.durationSeconds}s</span>
                  </div>
                ) : (
                  <p className="detail-muted">No reference audio was used for this generation.</p>
                )}
                <Link className="detail-conversation-link" to={`/chat/${track.conversationId}`}>
                  <ExternalLink aria-hidden="true" /> Open conversation
                </Link>
              </section>

              <section className="detail-section">
                <p className="detail-section__label">Attempts</p>
                <h2>Generation history</h2>
                <ol className="attempt-list">
                  {track.attempts.map((attempt, index) => (
                    <li key={attempt.jobId}>
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      <div><strong>{attempt.status}</strong><small>{formatDate(attempt.createdAt)}</small></div>
                      {attempt.error ? <p>{attempt.error.message}</p> : null}
                    </li>
                  ))}
                </ol>
              </section>

              <section className="detail-section detail-timestamps">
                <div><CalendarClock aria-hidden="true" /><span>Generated</span><strong>{formatDate(track.generatedAt)}</strong></div>
                <div><CalendarClock aria-hidden="true" /><span>Last played</span><strong>{formatDate(track.lastPlayedAt)}</strong></div>
              </section>
            </div>

            <footer className="track-detail-sheet__footer">
              <Button variant="destructive" onClick={() => setConfirmingTrash(true)}>
                <Trash2 aria-hidden="true" /> Move to trash
              </Button>
            </footer>

            <Dialog open={confirmingTrash} onOpenChange={setConfirmingTrash}>
              <DialogContent className="confirmation-dialog">
                <DialogHeader>
                  <p className="eyebrow">Recoverable action</p>
                  <DialogTitle>Move {track.title} to trash?</DialogTitle>
                  <DialogDescription>
                    The master leaves the catalogue, but can still be restored from Trash.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setConfirmingTrash(false)}>
                    Keep track
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => {
                      onTrash(track);
                      setConfirmingTrash(false);
                    }}
                  >
                    Move to trash
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
