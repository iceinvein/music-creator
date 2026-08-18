import type { ModelBenchmark, SetupStatus } from "@music-creator/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CircleAlert,
  Cpu,
  ExternalLink,
  HardDrive,
  LoaderCircle,
  Play,
  Square,
} from "lucide-react";
import { useEffect, useState } from "react";
import { apiClient, ApiError } from "@/api/client";
import { apiQueryOptions, queryKeys } from "@/api/query-options";
import { Button } from "@/components/ui/button";
import { BenchmarkCard } from "./benchmark-card";
import { InstallProgress } from "./install-progress";

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(bytes / 1024, 0).toFixed(1)} KB`;
}

function formatElapsed(milliseconds: number): string {
  const totalSeconds = Math.max(Math.floor(milliseconds / 1_000), 0);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${totalSeconds % 60}s`;
}

const prerequisiteNames = {
  git: "Git",
  uv: "uv",
  ffmpeg: "FFmpeg",
  ffprobe: "FFprobe",
} as const;

function readinessLabel(setup: SetupStatus): string {
  if (setup.engine === "ready") return "Ready for generation";
  if (setup.engine === "stopped" && setup.model.installStatus === "ready") {
    return "Installed, engine stopped";
  }
  if (setup.engine === "starting" || setup.model.installStatus === "installing") {
    return "Preparing local runtime";
  }
  if (setup.engine === "failed" || setup.model.installStatus === "failed") {
    return "Runtime needs attention";
  }
  return "Installation required";
}

export function ModelsPage() {
  const queryClient = useQueryClient();
  const setupQuery = useQuery(apiQueryOptions.setup());
  const setup = setupQuery.data as SetupStatus | undefined;
  const [benchmark, setBenchmark] = useState<ModelBenchmark>();
  const [message, setMessage] = useState<string>();

  const installMutation = useMutation({
    mutationFn: (modelId: string) => apiClient.installModel(modelId),
    onSuccess: async () => {
      setMessage("Installation complete. Start the engine to run a health check.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.setup });
    },
    onError: (error) =>
      setMessage(error instanceof ApiError ? error.message : "Installation could not be completed."),
  });
  const startMutation = useMutation({
    mutationFn: (modelId: string) => apiClient.startModel(modelId),
    onSuccess: async () => {
      setMessage("Engine started. It will stop after three idle minutes.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.setup });
    },
    onError: (error) =>
      setMessage(error instanceof ApiError ? error.message : "The local engine could not start."),
  });
  const stopMutation = useMutation({
    mutationFn: (modelId: string) => apiClient.stopModel(modelId),
    onSuccess: async () => {
      setMessage("Engine stopped. Local model memory has been released.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.setup });
    },
    onError: (error) =>
      setMessage(
        error instanceof ApiError
          ? error.message
          : "The local engine could not be stopped.",
      ),
  });
  const benchmarkMutation = useMutation({
    mutationFn: () => apiClient.benchmarkModel(),
    onSuccess: (result) => {
      setBenchmark(result);
      void queryClient.invalidateQueries({ queryKey: queryKeys.setup });
    },
    onError: (error) =>
      setMessage(error instanceof ApiError ? error.message : "The benchmark could not finish."),
  });

  useEffect(() => {
    if (!installMutation.isPending) return;
    const timer = window.setInterval(() => void setupQuery.refetch(), 750);
    return () => window.clearInterval(timer);
  }, [installMutation.isPending, setupQuery.refetch]);

  useEffect(() => {
    if (setup?.engine !== "ready") return;
    const timer = window.setInterval(() => void setupQuery.refetch(), 5_000);
    return () => window.clearInterval(timer);
  }, [setup?.engine, setupQuery.refetch]);

  useEffect(() => {
    if (setup?.model.benchmark) setBenchmark(setup.model.benchmark);
  }, [setup?.model.benchmark]);

  if (setupQuery.isPending) {
    return <div className="page-frame model-page"><div className="model-page__status" role="status">Reading local model state…</div></div>;
  }
  if (setupQuery.isError || !setup) {
    return <div className="page-frame model-page"><div className="model-page__status" role="alert">Model status could not be read.</div></div>;
  }

  const model = setup.model;
  const prerequisitesReady = setup.prerequisites.every(({ status }) => status === "ready");
  const installed = model.installStatus === "ready";
  const ready = setup.engine === "ready";
  const engineInUse = (setup.engineProcess?.activeOperations ?? 0) > 0;
  const busy =
    installMutation.isPending ||
    startMutation.isPending ||
    stopMutation.isPending;

  return (
    <div className="page-frame model-page">
      <header className="page-header model-header">
        <div>
          <p className="eyebrow">Local inference</p>
          <h1>Models</h1>
          <p className="model-header__description">One pinned engine, verified on this machine.</p>
        </div>
        <span className={`model-readiness model-readiness--${setup.engine}`}>
          {ready ? <Check aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
          {readinessLabel(setup)}
        </span>
      </header>

      <section className="readiness-chain" aria-label="Readiness signal chain">
        <div className={prerequisitesReady ? "is-ready" : "is-blocked"}>
          <span>01</span><strong>Tools</strong><small>{prerequisitesReady ? "Signal clear" : "Missing tools"}</small>
        </div>
        <i aria-hidden="true" />
        <div className={installed ? "is-ready" : "is-blocked"}>
          <span>02</span><strong>Runtime</strong><small>{installed ? "Pinned install" : "Not installed"}</small>
        </div>
        <i aria-hidden="true" />
        <div className={ready ? "is-ready" : "is-blocked"}>
          <span>03</span><strong>Health</strong><small>{ready ? "Responding" : "Not ready"}</small>
        </div>
      </section>

      {message ? <p className="model-notice" role="status">{message}</p> : null}

      <div className="model-layout">
        <section className="model-rack">
          <header>
            <div className="model-rack__mark" aria-hidden="true"><Cpu /></div>
            <div>
              <p className="model-section-label">Pinned sound engine</p>
              <h2>{model.displayName}</h2>
              <span>{model.modelId}</span>
            </div>
            {setup.selectedModelId === model.modelId ? <strong>Selected model</strong> : null}
          </header>

          <dl className="model-facts">
            <div><dt>Acceleration</dt><dd>{setup.mpsAvailable ? "Apple MPS available" : "CPU fallback"}</dd></div>
            <div><dt>Model storage</dt><dd>{formatBytes(model.bytesOnDisk)}</dd></div>
            <div><dt>Media library</dt><dd>{formatBytes(setup.mediaLibraryBytes)}</dd></div>
            <div><dt>Disk available</dt><dd>{formatBytes(setup.freeDiskBytes)}</dd></div>
          </dl>

          <div className="model-source">
            <div>
              <span>Upstream source</span>
              <a href={model.repository} target="_blank" rel="noreferrer" aria-label="ACE-Step upstream source">
                {model.repository.replace("https://github.com/", "")} <ExternalLink />
              </a>
            </div>
            <div><span>Pinned release</span><strong>{model.ref} · {model.commit.slice(0, 8)}</strong></div>
            <div><span>Licence</span><strong>{model.license} licence</strong></div>
          </div>

          <footer className={ready ? "model-runtime" : undefined}>
            {!installed ? (
              <Button
                disabled={!prerequisitesReady || busy}
                onClick={() => installMutation.mutate(model.modelId)}
              >
                {installMutation.isPending ? <LoaderCircle className="is-spinning" /> : <HardDrive />}
                {installMutation.isPending ? "Installing" : "Install local runtime"}
              </Button>
            ) : !ready ? (
              <Button
                disabled={busy || setup.engine === "starting"}
                aria-label="Start engine"
                onClick={() => startMutation.mutate(model.modelId)}
              >
                {startMutation.isPending ? <LoaderCircle className="is-spinning" /> : <Play />}
                {startMutation.isPending ? "Starting" : "Start engine"}
              </Button>
            ) : (
              <>
                <span className="model-rack__healthy">
                  <Check aria-hidden="true" />
                  <span>
                    <strong>Health check passed</strong>
                    <small>
                      {setup.engineProcess
                        ? `PID ${setup.engineProcess.pid}`
                        : "Local process responding"}
                    </small>
                  </span>
                </span>
                {setup.engineProcess ? (
                  <dl className="model-runtime__facts">
                    <div>
                      <dt>Memory</dt>
                      <dd>
                        {setup.engineProcess.memoryBytes === undefined
                          ? "Measuring…"
                          : formatBytes(setup.engineProcess.memoryBytes)}
                      </dd>
                    </div>
                    <div>
                      <dt>Uptime</dt>
                      <dd>{formatElapsed(setup.engineProcess.uptimeMs)}</dd>
                    </div>
                    <div>
                      <dt>Auto-stop</dt>
                      <dd>
                        {engineInUse
                          ? "After current task"
                          : setup.engineProcess.idleShutdownAt
                            ? `in ${formatElapsed(setup.engineProcess.idleShutdownAt - Date.now())}`
                            : "after 3m idle"}
                      </dd>
                    </div>
                  </dl>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="model-stop"
                  disabled={busy || benchmarkMutation.isPending || engineInUse}
                  aria-label="Stop engine"
                  onClick={() => stopMutation.mutate(model.modelId)}
                >
                  {stopMutation.isPending ? (
                    <LoaderCircle className="is-spinning" />
                  ) : (
                    <Square aria-hidden="true" />
                  )}
                  {stopMutation.isPending
                    ? "Stopping"
                    : engineInUse
                      ? "Engine in use"
                      : "Stop engine"}
                </Button>
              </>
            )}
          </footer>
        </section>

        <aside>
          <section className="prerequisite-panel">
            <p className="model-section-label">Machine prerequisites</p>
            <h2>Toolchain</h2>
            <ul aria-label="Prerequisites">
              {setup.prerequisites.map((item) => (
                <li key={item.name} className={item.status === "ready" ? "is-ready" : "is-missing"}>
                  <span>{item.status === "ready" ? <Check /> : <CircleAlert />}</span>
                  <strong>{prerequisiteNames[item.name]}</strong>
                  <small>{item.status}</small>
                </li>
              ))}
            </ul>
          </section>
          <InstallProgress progress={model.progress} active={installMutation.isPending || model.installStatus === "installing"} />
        </aside>
      </div>

      <BenchmarkCard
        {...(benchmark ? { benchmark } : {})}
        engineReady={ready}
        engineBusy={engineInUse || stopMutation.isPending}
        pending={benchmarkMutation.isPending}
        fallbackModelId={model.fallbackModelId}
        fallbackLmModelId={model.fallbackLmModelId}
        onRun={() => benchmarkMutation.mutate()}
      />
    </div>
  );
}
