import { useId, type KeyboardEvent } from "react";

export interface SignalRibbonProps {
  peaks: readonly number[];
  currentTime: number;
  duration: number;
  label: string;
  onSeek(seconds: number): void;
  disabled?: boolean;
}

export function formatPlaybackTime(seconds: number): string {
  const wholeSeconds = Math.max(Math.floor(Number.isFinite(seconds) ? seconds : 0), 0);
  const minutes = Math.floor(wholeSeconds / 60);
  return `${minutes}:${String(wholeSeconds % 60).padStart(2, "0")}`;
}

const quietPeaks = [0.12, 0.18, 0.1, 0.16, 0.12, 0.2, 0.14, 0.11];

export function SignalRibbon({
  peaks,
  currentTime,
  duration,
  label,
  onSeek,
  disabled = false,
}: SignalRibbonProps) {
  const linesId = useId().replaceAll(":", "");
  const clipId = useId().replaceAll(":", "");
  const values = peaks.length ? peaks : quietPeaks;
  const safeDuration = Math.max(duration, 0);
  const maximum = Math.max(safeDuration, 1);
  const safeTime = Math.min(Math.max(currentTime, 0), maximum);
  const playedWidth = safeDuration > 0 ? (safeTime / safeDuration) * 100 : 0;

  const seekFromKeyboard = (event: KeyboardEvent<HTMLInputElement>) => {
    let nextTime: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      nextTime = Math.min(safeTime + 5, maximum);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      nextTime = Math.max(safeTime - 5, 0);
    } else if (event.key === "Home") {
      nextTime = 0;
    } else if (event.key === "End") {
      nextTime = safeDuration;
    }
    if (nextTime === undefined) return;
    event.preventDefault();
    onSeek(nextTime);
  };

  return (
    <div className={`signal-ribbon-control${disabled ? " is-disabled" : ""}`}>
      <div className="signal-ribbon-control__waveform">
        <svg
          className="signal-ribbon"
          viewBox="0 0 100 36"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <g id={linesId}>
              {values.map((peak, index) => {
                const amplitude = Math.min(Math.max(Math.abs(peak), 0.08), 1);
                const halfHeight = amplitude * 15;
                const x = ((index + 0.5) / values.length) * 100;
                return (
                  <line
                    key={`${index}-${peak}`}
                    data-testid="signal-peak"
                    x1={x}
                    x2={x}
                    y1={18 - halfHeight}
                    y2={18 + halfHeight}
                  />
                );
              })}
            </g>
            <clipPath id={clipId}>
              <rect x="0" y="0" width={playedWidth} height="36" />
            </clipPath>
          </defs>
          <use href={`#${linesId}`} className="signal-ribbon__unplayed" />
          <use
            href={`#${linesId}`}
            className="signal-ribbon__played"
            clipPath={`url(#${clipId})`}
          />
        </svg>
        <input
          type="range"
          min={0}
          max={maximum}
          step={0.1}
          value={safeTime}
          aria-label={label}
          aria-valuetext={`${formatPlaybackTime(safeTime)} of ${formatPlaybackTime(safeDuration)}`}
          disabled={disabled}
          onChange={(event) => onSeek(Number(event.currentTarget.value))}
          onKeyDown={seekFromKeyboard}
        />
      </div>
      <output className="timecode" aria-live="off">
        {formatPlaybackTime(safeTime)} / {formatPlaybackTime(safeDuration)}
      </output>
    </div>
  );
}
