import { Gauge, SlidersHorizontal } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type {
  GenerationDraft,
  GenerationDraftField,
  GenerationValidationErrors,
} from "./generation-composer";

function FieldError({ message }: { message: string | undefined }) {
  return message ? (
    <span className="generation-field__error" role="alert">
      {message}
    </span>
  ) : null;
}

export function GenerationPanel({
  open,
  draft,
  errors,
  onOpenChange,
  onFieldChange,
}: {
  open: boolean;
  draft: GenerationDraft;
  errors: GenerationValidationErrors;
  onOpenChange(open: boolean): void;
  onFieldChange(field: GenerationDraftField, value: string | number): void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
      <SheetContent className="generation-panel" aria-label="Advanced generation controls">
        <SheetHeader className="generation-panel__header">
          <span className="generation-panel__mark" aria-hidden="true">
            <SlidersHorizontal />
          </span>
          <div>
            <SheetTitle>Advanced controls</SheetTitle>
            <SheetDescription>
              Shape the render without crowding the prompt.
            </SheetDescription>
          </div>
        </SheetHeader>

        <div className="generation-panel__body">
          <section className="generation-panel__section" aria-labelledby="musical-controls">
            <div className="generation-panel__section-heading">
              <h3 id="musical-controls">Musical frame</h3>
              <span>Optional</span>
            </div>
            <div className="generation-field-grid">
              <label className="generation-field">
                <span>BPM</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={30}
                  max={300}
                  placeholder="Auto"
                  value={draft.bpm}
                  aria-invalid={errors.bpm ? true : undefined}
                  onChange={(event) => onFieldChange("bpm", event.currentTarget.value)}
                />
                <FieldError message={errors.bpm} />
              </label>
              <label className="generation-field">
                <span>Key</span>
                <input
                  type="text"
                  maxLength={32}
                  placeholder="F minor"
                  value={draft.key}
                  aria-invalid={errors.key ? true : undefined}
                  onChange={(event) => onFieldChange("key", event.currentTarget.value)}
                />
                <FieldError message={errors.key} />
              </label>
              <label className="generation-field">
                <span>Time signature</span>
                <select
                  value={draft.timeSignature}
                  onChange={(event) =>
                    onFieldChange("timeSignature", event.currentTarget.value)
                  }
                >
                  <option value="">Auto</option>
                  <option value="4/4">4/4</option>
                  <option value="3/4">3/4</option>
                  <option value="6/8">6/8</option>
                  <option value="5/4">5/4</option>
                </select>
              </label>
              <label className="generation-field">
                <span>Vocal language</span>
                <select
                  value={draft.language}
                  disabled={draft.composition === "instrumental"}
                  onChange={(event) => onFieldChange("language", event.currentTarget.value)}
                >
                  <option value="">Auto</option>
                  <option value="en">English</option>
                  <option value="es">Spanish</option>
                  <option value="fr">French</option>
                  <option value="de">German</option>
                  <option value="ja">Japanese</option>
                  <option value="ko">Korean</option>
                </select>
                <FieldError message={errors.language} />
              </label>
            </div>
          </section>

          {draft.composition === "song" ? (
            <section className="generation-panel__section" aria-labelledby="vocal-controls">
              <div className="generation-panel__section-heading">
                <h3 id="vocal-controls">Voice and lyrics</h3>
                <span>Song</span>
              </div>
              <label className="generation-field">
                <span>Lyrics mode</span>
                <select
                  value={draft.lyricsMode}
                  onChange={(event) =>
                    onFieldChange("lyricsMode", event.currentTarget.value)
                  }
                >
                  <option value="written">Use my lyrics</option>
                  <option value="automatic">Write lyrics for me</option>
                  <option value="none">No lyrics</option>
                </select>
              </label>
              {draft.lyricsMode === "written" ? (
                <label className="generation-field generation-field--lyrics">
                  <span>Lyrics</span>
                  <textarea
                    aria-label="Lyrics"
                    rows={8}
                    maxLength={20_000}
                    placeholder="[Verse]\nSignals glow across the road…"
                    value={draft.lyrics}
                    aria-invalid={errors.lyrics ? true : undefined}
                    onChange={(event) =>
                      onFieldChange("lyrics", event.currentTarget.value)
                    }
                  />
                  <small>{draft.lyrics.length.toLocaleString()} / 20,000</small>
                  <FieldError message={errors.lyrics} />
                </label>
              ) : null}
            </section>
          ) : null}

          {draft.mode === "remix" ? (
            <section className="generation-panel__section generation-panel__section--source" aria-labelledby="source-controls">
              <div className="generation-panel__section-heading">
                <h3 id="source-controls">Source influence</h3>
                <span>{Math.round(draft.sourceInfluence * 100)}%</span>
              </div>
              <div className="source-influence">
                <Gauge aria-hidden="true" />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={draft.sourceInfluence}
                  aria-label="Source influence"
                  onChange={(event) =>
                    onFieldChange(
                      "sourceInfluence",
                      Number(event.currentTarget.value),
                    )
                  }
                />
              </div>
              <p>
                Higher values preserve more melody, rhythm, and structure from the source.
              </p>
            </section>
          ) : null}

          <section className="generation-panel__section" aria-labelledby="render-controls">
            <div className="generation-panel__section-heading">
              <h3 id="render-controls">Render</h3>
              <span>Local</span>
            </div>
            <div className="generation-field-grid">
              <label className="generation-field">
                <span>Quality</span>
                <select
                  value={draft.quality}
                  onChange={(event) => onFieldChange("quality", event.currentTarget.value)}
                >
                  <option value="draft">Draft · 4 steps</option>
                  <option value="balanced">Balanced · 8 steps</option>
                  <option value="high">High · 12 steps</option>
                </select>
              </label>
              <label className="generation-field">
                <span>Seed</span>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  placeholder="Random"
                  value={draft.seed}
                  aria-invalid={errors.seed ? true : undefined}
                  onChange={(event) => onFieldChange("seed", event.currentTarget.value)}
                />
                <FieldError message={errors.seed} />
              </label>
              <label className="generation-field">
                <span>Engine</span>
                <input value="ACE-Step 1.5" readOnly />
              </label>
              <label className="generation-field">
                <span>Model</span>
                <select
                  value={draft.modelId}
                  onChange={(event) => onFieldChange("modelId", event.currentTarget.value)}
                >
                  <option value="acestep-v15-turbo">Turbo</option>
                  <option value="acestep-v15-sft">SFT</option>
                </select>
              </label>
            </div>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
