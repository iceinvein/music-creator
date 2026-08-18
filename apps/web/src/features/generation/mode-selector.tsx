import type { GenerationMode } from "@music-creator/domain";
import { AudioLines, Disc3, ScanSearch, Sparkles } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type ComposerMode = GenerationMode | "describe";

export const generationModeCopy = {
  create: "Compose something new from your description.",
  inspired:
    "Use texture, production, and energy from a sample while writing a new composition.",
  remix: "Follow more of the source melody, rhythm, or structure.",
  describe:
    "Listen locally for style, tempo, key, structure, and detected vocals.",
} as const satisfies Record<ComposerMode, string>;

const labels = {
  create: "Create",
  inspired: "Inspired by",
  remix: "Remix",
  describe: "Describe audio",
} as const satisfies Record<ComposerMode, string>;

const icons = {
  create: Sparkles,
  inspired: AudioLines,
  remix: Disc3,
  describe: ScanSearch,
} as const;

export function ModeSelector({
  value,
  onChange,
}: {
  value: ComposerMode;
  onChange(value: ComposerMode): void;
}) {
  const Icon = icons[value];
  return (
    <Select
      value={value}
      onValueChange={(nextValue) => {
        if (nextValue) onChange(nextValue as ComposerMode);
      }}
    >
      <SelectTrigger
        aria-label="Mode"
        className="composer-chip composer-chip--mode"
        size="sm"
      >
        <Icon aria-hidden="true" />
        <SelectValue>{labels[value]}</SelectValue>
      </SelectTrigger>
      <SelectContent align="start" className="mode-menu">
        {(Object.keys(labels) as ComposerMode[]).map((mode) => {
          const OptionIcon = icons[mode];
          return (
            <SelectItem key={mode} value={mode}>
              <OptionIcon aria-hidden="true" />
              {labels[mode]}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
