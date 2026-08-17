import type { Track } from "@music-creator/domain";
import { useQueryClient } from "@tanstack/react-query";
import {
  Download,
  ExternalLink,
  Heart,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Waves,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { apiClient } from "@/api/client";
import { queryKeys } from "@/api/query-options";
import type {
  DurationPreset,
  GenerationDraftPrefill,
} from "@/features/generation/generation-composer";
import { usePlayback } from "./playback-provider";
import { SignalRibbon, formatPlaybackTime } from "./signal-ribbon";

function durationPreset(durationSeconds: number): DurationPreset {
  const preset = String(durationSeconds);
  return preset === "30" ||
    preset === "60" ||
    preset === "180" ||
    preset === "300" ||
    preset === "600"
    ? preset
    : "custom";
}

function trackDetails(track: Track): string {
  return [
    track.genre,
    track.bpm ? `${track.bpm} BPM` : undefined,
    track.key,
  ]
    .filter(Boolean)
    .join(", ");
}

function draftFor(
  action: "variation" | "continue" | "remix",
  track: Track,
  prompt?: string,
): GenerationDraftPrefill {
  const source = prompt?.trim() || track.title;
  const details = trackDetails(track);
  const shared: GenerationDraftPrefill = {
    composition: track.compositionType,
    durationPreset: durationPreset(track.durationSeconds),
    durationSeconds: track.durationSeconds,
    bpm: track.bpm ? String(track.bpm) : "",
    key: track.key ?? "",
    modelId: track.modelId,
  };

  if (action === "variation") {
    return {
      ...shared,
      mode: "create",
      prompt: `Create a fresh variation of ${source} with a new arrangement and melodic movement.`,
    };
  }
  if (action === "continue") {
    return {
      ...shared,
      mode: "create",
      prompt: `Continue in the style of ${source}${details ? ` (${details})` : ""}, preserving its palette in a new track.`,
    };
  }
  return {
    ...shared,
    mode: "remix",
    prompt: `Remix ${source} with a distinct structure while keeping its strongest musical identity.`,
  };
}

export function TrackCard({
  track,
  queue,
  prompt,
}: {
  track: Track;
  queue?: Track[];
  prompt?: string;
}) {
  const playback = usePlayback();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [favourite, setFavourite] = useState(track.isFavourite);
  const [favouritePending, setFavouritePending] = useState(false);
  const [favouriteError, setFavouriteError] = useState<string>();
  const isCurrent = playback.currentTrack?.id === track.id;
  const isPlaying = isCurrent && playback.isPlaying;

  useEffect(() => setFavourite(track.isFavourite), [track.isFavourite]);

  const togglePlayback = () => {
    if (isPlaying) playback.pause();
    else void playback.play(track, queue).catch(() => {});
  };

  const seek = (seconds: number) => {
    if (isCurrent) playback.seek(seconds);
    else {
      void playback
        .play(track, queue)
        .then(() => playback.seek(seconds))
        .catch(() => {});
    }
  };

  const toggleFavourite = async () => {
    if (favouritePending) return;
    const nextFavourite = !favourite;
    setFavouritePending(true);
    setFavouriteError(undefined);
    try {
      await apiClient.updateTrack(track.id, { isFavourite: nextFavourite });
      setFavourite(nextFavourite);
      void queryClient.invalidateQueries({ queryKey: queryKeys.track(track.id) });
      void queryClient.invalidateQueries({ queryKey: ["tracks"] });
    } catch {
      setFavouriteError("Favourite could not be updated.");
    } finally {
      setFavouritePending(false);
    }
  };

  const openDraft = (action: "variation" | "continue" | "remix") => {
    navigate("/", {
      state: { generationDraft: draftFor(action, track, prompt) },
    });
  };

  const metadata = [
    formatPlaybackTime(track.durationSeconds),
    track.genre,
    track.bpm ? `${track.bpm} BPM` : undefined,
    track.key,
  ].filter(Boolean);

  return (
    <article className="track-card" aria-label={track.title}>
      <header className="track-card__header">
        <div className="track-card__identity">
          <span className="track-card__mark" aria-hidden="true">
            <Waves />
          </span>
          <div>
            <p className="track-card__eyebrow">Local master</p>
            <h3>{track.title}</h3>
          </div>
        </div>
        <button
          type="button"
          className={`track-card__favourite${favourite ? " is-active" : ""}`}
          aria-label={
            favourite
              ? `Remove ${track.title} from favourites`
              : `Favourite ${track.title}`
          }
          aria-pressed={favourite}
          disabled={favouritePending}
          onClick={toggleFavourite}
        >
          <Heart aria-hidden="true" fill={favourite ? "currentColor" : "none"} />
        </button>
      </header>

      <div className="track-card__metadata" aria-label="Track details">
        {metadata.map((item) => (
          <span key={item}>{item}</span>
        ))}
      </div>

      <div className="track-card__playback">
        <button
          type="button"
          className="track-card__play"
          aria-label={`${isPlaying ? "Pause" : "Play"} ${track.title}`}
          onClick={togglePlayback}
        >
          {isPlaying ? (
            <Pause aria-hidden="true" fill="currentColor" />
          ) : (
            <Play aria-hidden="true" fill="currentColor" />
          )}
        </button>
        <SignalRibbon
          peaks={track.waveformPeaks}
          currentTime={isCurrent ? playback.currentTime : 0}
          duration={track.durationSeconds}
          label={`Seek ${track.title}`}
          onSeek={seek}
        />
      </div>

      <div className="track-card__actions" aria-label="Track actions">
        <Link to={`/catalogue/${track.id}`}>
          <ExternalLink aria-hidden="true" /> Open in catalogue
        </Link>
        <a href={apiClient.trackDownloadUrl(track.id, "wav")} download>
          <Download aria-hidden="true" /> Download WAV
        </a>
        <a href={apiClient.trackDownloadUrl(track.id, "mp3")} download>
          <Download aria-hidden="true" /> Download MP3
        </a>
      </div>

      <div className="track-card__creative-actions">
        <button type="button" onClick={() => openDraft("variation")}>
          <RefreshCw aria-hidden="true" /> Create variation
        </button>
        <button type="button" onClick={() => openDraft("continue")}>
          <Sparkles aria-hidden="true" /> Continue in this style
        </button>
        <button type="button" onClick={() => openDraft("remix")}>
          <Waves aria-hidden="true" /> Remix this track
        </button>
      </div>

      {favouriteError ? (
        <p className="track-card__error" role="alert">
          {favouriteError}
        </p>
      ) : null}
    </article>
  );
}
