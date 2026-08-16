import type { GenerationMode } from "@music-creator/domain";
import { AudioLines, Disc3, Sparkles } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const generationModeCopy = {
  create: "Compose something new from your description.",
  inspired:
    "Use texture, production, and energy from a sample while writing a new composition.",
  remix: "Follow more of the source melody, rhythm, or structure.",
} as const satisfies Record<GenerationMode, string>;

const labels = {
  create: "Create",
  inspired: "Inspired by",
  remix: "Remix",
} as const satisfies Record<GenerationMode, string>;

const icons = {
  create: Sparkles,
  inspired: AudioLines,
  remix: Disc3,
} as const;

export function ModeSelector({
  value,
  onChange,
}: {
  value: GenerationMode;
  onChange(value: GenerationMode): void;
}) {
  const Icon = icons[value];
  return (
    <Select
      value={value}
      onValueChange={(nextValue) => {
        if (nextValue) onChange(nextValue as GenerationMode);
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
        {(Object.keys(labels) as GenerationMode[]).map((mode) => {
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
