import {
  AudioLines,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
} from "lucide-react";
import { SignalRibbon } from "./signal-ribbon";
import { usePlayback } from "./playback-provider";

const restingPeaks = Array.from({ length: 48 }, (_, index) =>
  0.12 + Math.abs(Math.sin(index * 1.7)) * 0.08,
);

export function GlobalPlayer() {
  const playback = usePlayback();
  const track = playback.currentTrack;
  const currentIndex = track
    ? playback.queue.findIndex((candidate) => candidate.id === track.id)
    : -1;
  const hasPrevious = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < playback.queue.length - 1;

  const toggle = () => {
    if (!track) return;
    if (playback.isPlaying) playback.pause();
    else void playback.play(track, playback.queue).catch(() => {});
  };

  return (
    <section
      className={`global-player${track ? " has-track" : ""}${playback.isPlaying ? " is-playing" : ""}`}
      aria-label="Now playing"
    >
      <div className="player-track">
        <div className="player-track__art" aria-hidden="true">
          <AudioLines />
          <span />
        </div>
        <div className="player-track__copy">
          <span>{track?.title ?? "Nothing playing"}</span>
          <small>
            {track
              ? [track.genre, track.modelId].filter(Boolean).join(" · ")
              : "Choose a generated track"}
          </small>
        </div>
      </div>

      <div className="player-transport" aria-label="Playback controls">
        <button
          type="button"
          className="player-skip"
          aria-label="Previous track"
          disabled={!hasPrevious}
          onClick={playback.previous}
        >
          <SkipBack aria-hidden="true" />
        </button>
        <button
          type="button"
          className="player-control"
          aria-label={
            track
              ? `${playback.isPlaying ? "Pause" : "Play"} ${track.title}`
              : "Play"
          }
          disabled={!track}
          onClick={toggle}
        >
          {playback.isPlaying ? (
            <Pause aria-hidden="true" fill="currentColor" />
          ) : (
            <Play aria-hidden="true" fill="currentColor" />
          )}
        </button>
        <button
          type="button"
          className="player-skip"
          aria-label="Next track"
          disabled={!hasNext}
          onClick={playback.next}
        >
          <SkipForward aria-hidden="true" />
        </button>
      </div>

      <div className="player-signal">
        <SignalRibbon
          peaks={track?.waveformPeaks ?? restingPeaks}
          currentTime={playback.currentTime}
          duration={track ? playback.duration || track.durationSeconds : 0}
          label={track ? `Seek ${track.title}` : "Seek current track"}
          disabled={!track}
          onSeek={playback.seek}
        />
      </div>

      <label className="player-volume">
        <Volume2 aria-hidden="true" />
        <span className="sr-only">Playback volume</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={playback.volume}
          aria-label="Playback volume"
          onChange={(event) => playback.setVolume(Number(event.currentTarget.value))}
        />
      </label>
    </section>
  );
}
