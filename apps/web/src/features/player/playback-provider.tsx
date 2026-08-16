import type { Track } from "@music-creator/domain";
import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { apiClient } from "@/api/client";

export interface PlaybackContextValue {
  currentTrack?: Track;
  queue: Track[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  play(track: Track, queue?: Track[]): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setVolume(value: number): void;
  next(): void;
  previous(): void;
  remove(trackId: string): void;
}

const PlaybackContext = createContext<PlaybackContextValue | undefined>(
  undefined,
);

function bounded(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function playbackQueue(track: Track, queue?: Track[]): Track[] {
  const candidates = queue?.length ? queue : [track];
  const unique = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  unique.set(track.id, track);
  return [...unique.values()];
}

export function PlaybackProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [currentTrack, setCurrentTrack] = useState<Track>();
  const [queue, setQueue] = useState<Track[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.8);

  const play = async (track: Track, nextQueue?: Track[]) => {
    const audio = audioRef.current;
    if (!audio) return;

    const replacingTrack = currentTrack?.id !== track.id;
    setQueue(playbackQueue(track, nextQueue));
    setCurrentTrack(track);
    if (replacingTrack) {
      setCurrentTime(0);
      setDuration(track.durationSeconds);
      audio.src = apiClient.trackAudioUrl(track.id);
      audio.currentTime = 0;
      audio.load();
    }
    try {
      await audio.play();
    } catch (error) {
      setIsPlaying(false);
      throw error;
    }
  };

  const pause = () => {
    audioRef.current?.pause();
    setIsPlaying(false);
  };

  const seek = (seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    const maximum = duration || currentTrack.durationSeconds;
    const nextTime = bounded(Number.isFinite(seconds) ? seconds : 0, 0, maximum);
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const setVolume = (value: number) => {
    const nextVolume = bounded(Number.isFinite(value) ? value : 0.8, 0, 1);
    if (audioRef.current) audioRef.current.volume = nextVolume;
    setVolumeState(nextVolume);
  };

  const move = (offset: -1 | 1) => {
    if (!currentTrack) return;
    const index = queue.findIndex((track) => track.id === currentTrack.id);
    const target = queue[index + offset];
    if (target) void play(target, queue).catch(() => {});
  };

  const next = () => move(1);
  const previous = () => move(-1);
  const remove = (trackId: string) => {
    setQueue((currentQueue) =>
      currentQueue.filter((track) => track.id !== trackId),
    );
    if (currentTrack?.id !== trackId) return;

    const audio = audioRef.current;
    audio?.pause();
    audio?.removeAttribute("src");
    audio?.load();
    setCurrentTrack(undefined);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  };

  return (
    <PlaybackContext.Provider
      value={{
        ...(currentTrack === undefined ? {} : { currentTrack }),
        queue,
        isPlaying,
        currentTime,
        duration,
        volume,
        play,
        pause,
        seek,
        setVolume,
        next,
        previous,
        remove,
      }}
    >
      {children}
      <audio
        ref={audioRef}
        data-testid="global-audio"
        preload="metadata"
        aria-hidden="true"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onDurationChange={(event) => {
          const reportedDuration = event.currentTarget.duration;
          setDuration(
            Number.isFinite(reportedDuration) && reportedDuration > 0
              ? reportedDuration
              : (currentTrack?.durationSeconds ?? 0),
          );
        }}
        onEnded={() => {
          const index = currentTrack
            ? queue.findIndex((track) => track.id === currentTrack.id)
            : -1;
          const target = queue[index + 1];
          if (target) void play(target, queue).catch(() => {});
          else setIsPlaying(false);
        }}
      />
    </PlaybackContext.Provider>
  );
}

export function usePlayback(): PlaybackContextValue {
  const playback = useContext(PlaybackContext);
  if (!playback) {
    throw new Error("usePlayback must be used within PlaybackProvider.");
  }
  return playback;
}
