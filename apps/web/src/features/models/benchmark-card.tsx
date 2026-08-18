import type { ModelBenchmark } from "@music-creator/domain";
import { Gauge, LoaderCircle, Play } from "lucide-react";
import { Button } from "@/components/ui/button";

export function BenchmarkCard({
  benchmark,
  engineReady,
  engineBusy,
  pending,
  fallbackModelId,
  fallbackLmModelId,
  onRun,
}: {
  benchmark?: ModelBenchmark;
  engineReady: boolean;
  engineBusy: boolean;
  pending: boolean;
  fallbackModelId: string;
  fallbackLmModelId: string;
  onRun(): void;
}) {
  const slowerThanRealtime = benchmark && benchmark.realtimeFactor < 1;
  return (
    <section className="benchmark-card">
      <header>
        <span className="benchmark-card__icon" aria-hidden="true"><Gauge /></span>
        <div>
          <p className="model-section-label">Machine fit</p>
          <h2>Ten-second benchmark</h2>
        </div>
        <Button
          variant="outline"
          disabled={!engineReady || engineBusy || pending}
          aria-label="Run benchmark"
          onClick={onRun}
        >
          {pending ? <LoaderCircle className="is-spinning" /> : <Play />}
          {pending ? "Benchmarking" : "Run benchmark"}
        </Button>
      </header>

      {benchmark ? (
        <div className="benchmark-result">
          <div>
            <strong>{benchmark.realtimeFactor.toFixed(2)}× realtime</strong>
            <span>{benchmark.audioSeconds}s audio in {benchmark.elapsedSeconds.toFixed(2)}s</span>
          </div>
          <div className="benchmark-result__meter" aria-hidden="true">
            <span style={{ width: `${Math.min(benchmark.realtimeFactor * 50, 100)}%` }} />
            <i />
          </div>
          <p>
            {slowerThanRealtime ? (
              <>For a lighter load, try <strong>{fallbackModelId}</strong> with <strong>{fallbackLmModelId}</strong>.</>
            ) : (
              <>This model is producing audio faster than realtime on this machine.</>
            )}
          </p>
        </div>
      ) : (
        <p className="benchmark-card__empty">
          Start the engine, then generate a fixed ten-second signal to measure local speed.
        </p>
      )}
    </section>
  );
}
