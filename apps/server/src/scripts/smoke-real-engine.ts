import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  GenerationRequest,
  JobSummary,
  SetupStatus,
  Track,
} from "@music-creator/domain";
import { ManagedPaths } from "../features/media/managed-paths";
import { ACE_STEP_MANIFEST } from "../features/models/manifest";

const gibibyte = 1024 ** 3;
const apiStartupTimeoutMs = 30_000;
const engineStartupTimeoutMs = 180_000;
const generationTimeoutMs = 20 * 60_000;
const pollIntervalMs = 2_000;
const minimumFreeDiskBytes = 5 * gibibyte;
const minimumAvailableMemoryBytes = 6 * gibibyte;
const projectRoot = fileURLToPath(new URL("../../../../", import.meta.url));

interface Conversation {
  id: string;
  title: string;
}

interface EnqueuedGeneration {
  job: JobSummary;
}

interface GenerationJob extends JobSummary {
  error?: {
    code: string;
    message: string;
    action?: string;
    diagnosticId?: string;
  };
}

interface EngineHealth {
  status: "ready" | "starting" | "unavailable";
  device?: string;
  modelId?: string;
  message?: string;
}

interface EngineResponse<T> {
  data: T;
  code: number;
  error?: string | null;
}

interface MemorySnapshot {
  totalBytes?: number;
  availableBytes?: number;
}

interface MemoryMonitor {
  running: boolean;
  pid?: number;
  peakBytes?: number;
}

function delay(milliseconds: number) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function formatBytes(bytes: number | undefined): string {
  return bytes === undefined ? "unavailable" : `${(bytes / gibibyte).toFixed(2)} GiB`;
}

async function commandOutput(command: string, arguments_: string[]) {
  if (!Bun.which(command)) return undefined;
  const child = Bun.spawn([command, ...arguments_], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const [exitCode, stdout] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]);
  return exitCode === 0 ? stdout.trim() : undefined;
}

async function memorySnapshot(): Promise<MemorySnapshot> {
  const total = Number(await commandOutput("sysctl", ["-n", "hw.memsize"]));
  const vmStat = await commandOutput("vm_stat", []);
  let availableBytes: number | undefined;

  if (vmStat) {
    const pageSize = Number(vmStat.match(/page size of (\d+) bytes/u)?.[1]);
    const pages = [
      "Pages free",
      "Pages inactive",
      "Pages speculative",
      "Pages purgeable",
    ].reduce((sum, label) => {
      const value = Number(
        vmStat.match(new RegExp(`${label}:\\s+(\\d+)\\.`, "u"))?.[1],
      );
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0);
    if (Number.isFinite(pageSize) && pageSize > 0 && pages > 0) {
      availableBytes = pageSize * pages;
    }
  }

  return {
    ...(Number.isFinite(total) && total > 0 ? { totalBytes: total } : {}),
    ...(availableBytes === undefined ? {} : { availableBytes }),
  };
}

async function findEnginePid(): Promise<number | undefined> {
  const output = await commandOutput("lsof", [
    "-nP",
    `-iTCP:${ACE_STEP_MANIFEST.port}`,
    "-sTCP:LISTEN",
    "-t",
  ]);
  const pid = Number(output?.split(/\s+/u)[0]);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

async function residentMemoryBytes(pid: number): Promise<number | undefined> {
  const output = await commandOutput("ps", ["-o", "rss=", "-p", String(pid)]);
  const kibibytes = Number(output);
  return Number.isFinite(kibibytes) && kibibytes > 0
    ? kibibytes * 1024
    : undefined;
}

async function monitorMemory(state: MemoryMonitor) {
  while (state.running) {
    if (!state.pid) {
      const pid = await findEnginePid();
      if (pid) state.pid = pid;
    }
    if (state.pid) {
      const bytes = await residentMemoryBytes(state.pid);
      if (bytes !== undefined) {
        state.peakBytes = Math.max(state.peakBytes ?? 0, bytes);
      }
    }
    await delay(1_000);
  }
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 30_000,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { accept: "application/json", ...init.headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    throw new Error(
      `${response.status} ${response.statusText}: ${text.slice(0, 500)}`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `${response.status} ${response.statusText}: ${JSON.stringify(body).slice(0, 1_000)}`,
    );
  }
  return body as T;
}

function postJson<T>(url: string, body?: unknown, timeoutMs?: number) {
  return requestJson<T>(
    url,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    timeoutMs,
  );
}

async function engineJson<T>(baseUrl: string, path: string): Promise<T> {
  const response = await requestJson<EngineResponse<T>>(`${baseUrl}${path}`);
  if (response.code !== 200 || response.error) {
    throw new Error(response.error ?? `ACE-Step returned code ${response.code}.`);
  }
  return response.data;
}

async function waitForApi(
  baseUrl: string,
  server?: ReturnType<typeof Bun.spawn>,
) {
  const deadline = Date.now() + apiStartupTimeoutMs;
  while (Date.now() <= deadline) {
    if (server && server.exitCode !== null) {
      throw new Error(`Music Creator API exited with code ${server.exitCode}.`);
    }
    try {
      return await requestJson<{ status: string }>(
        `${baseUrl}/api/health`,
        {},
        2_000,
      );
    } catch {
      await delay(250);
    }
  }
  throw new Error("Music Creator API did not become ready within 30 seconds.");
}

async function waitForGeneration(baseUrl: string, jobId: string) {
  const deadline = Date.now() + generationTimeoutMs;
  let previousStatus: string | undefined;

  while (Date.now() <= deadline) {
    const job = await requestJson<GenerationJob>(
      `${baseUrl}/api/generations/${jobId}`,
    );
    if (job.status !== previousStatus) {
      console.log(`Generation ${jobId}: ${job.status}`);
      previousStatus = job.status;
    }
    if (job.status === "completed") return job;
    if (job.status === "failed" || job.status === "cancelled") {
      throw new Error(
        `Generation ${jobId} ${job.status}: ${JSON.stringify(job.error ?? {})}`,
      );
    }
    await delay(pollIntervalMs);
  }

  throw new Error(`Generation ${jobId} exceeded the 20-minute timeout.`);
}

async function findTrack(baseUrl: string, jobId: string): Promise<Track> {
  const deadline = Date.now() + 30_000;
  while (Date.now() <= deadline) {
    const result = await requestJson<{ items: Track[] }>(
      `${baseUrl}/api/tracks?sort=newest&limit=50`,
    );
    const track = result.items.find((item) => item.jobId === jobId);
    if (track) return track;
    await delay(500);
  }
  throw new Error(`Completed generation ${jobId} did not appear in the catalogue.`);
}

async function verifyPlayableWav(baseUrl: string, track: Track) {
  const response = await fetch(`${baseUrl}/api/tracks/${track.id}/audio/wav`, {
    headers: { range: "bytes=0-43" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`WAV verification failed with HTTP ${response.status}.`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const riff = new TextDecoder().decode(bytes.slice(0, 4));
  const wave = new TextDecoder().decode(bytes.slice(8, 12));
  if (bytes.byteLength < 12 || riff !== "RIFF" || wave !== "WAVE") {
    throw new Error(`Track ${track.id} is not a readable RIFF/WAVE file.`);
  }
}

async function uploadGeneratedReference(baseUrl: string, track: Track) {
  const audioResponse = await fetch(
    `${baseUrl}/api/tracks/${track.id}/download/wav`,
    { signal: AbortSignal.timeout(60_000) },
  );
  if (!audioResponse.ok) {
    throw new Error(`Generated reference download failed with HTTP ${audioResponse.status}.`);
  }
  const form = new FormData();
  form.set(
    "file",
    new File([await audioResponse.arrayBuffer()], `${track.id}.wav`, {
      type: "audio/wav",
    }),
  );
  return requestJson<{ id: string }>(
    `${baseUrl}/api/references`,
    { method: "POST", body: form },
    120_000,
  );
}

async function render(
  baseUrl: string,
  request: GenerationRequest,
): Promise<{ track: Track; elapsedSeconds: number }> {
  const startedAt = Date.now();
  const enqueued = await postJson<EnqueuedGeneration>(
    `${baseUrl}/api/generations`,
    request,
  );
  await waitForGeneration(baseUrl, enqueued.job.id);
  const track = await findTrack(baseUrl, enqueued.job.id);
  await verifyPlayableWav(baseUrl, track);
  return {
    track,
    elapsedSeconds: (Date.now() - startedAt) / 1_000,
  };
}

async function stopOwnedServer(server: ReturnType<typeof Bun.spawn> | undefined) {
  if (!server || server.exitCode !== null) return;
  server.kill("SIGTERM");
  const stopped = await Promise.race([
    server.exited.then(() => true),
    delay(15_000).then(() => false),
  ]);
  if (!stopped && server.exitCode === null) {
    server.kill("SIGKILL");
    await server.exited;
  }
}

async function main() {
  if (Bun.env.MUSIC_CREATOR_REAL_MODEL_TEST !== "1") {
    console.log(
      "Real model smoke test skipped. Set MUSIC_CREATOR_REAL_MODEL_TEST=1 to run it.",
    );
    return;
  }

  const port = Bun.env.MUSIC_CREATOR_SMOKE_PORT ?? "3101";
  const externalBaseUrl = Bun.env.MUSIC_CREATOR_SMOKE_BASE_URL;
  const baseUrl = (externalBaseUrl ?? `http://127.0.0.1:${port}`).replace(/\/$/u, "");
  const engineBaseUrl = (
    Bun.env.MUSIC_CREATOR_ACE_STEP_URL ??
    `http://${ACE_STEP_MANIFEST.host}:${ACE_STEP_MANIFEST.port}`
  ).replace(/\/$/u, "");
  const dataDirectory = resolve(
    projectRoot,
    Bun.env.MUSIC_CREATOR_DATA_DIR ?? "data",
  );
  const paths = new ManagedPaths(dataDirectory);
  let server: ReturnType<typeof Bun.spawn> | undefined;
  const monitor: MemoryMonitor = { running: true };
  let monitorTask: Promise<void> | undefined;

  try {
    if (!externalBaseUrl) {
      server = Bun.spawn([process.execPath, "apps/server/src/index.ts"], {
        cwd: projectRoot,
        env: {
          ...Bun.env,
          MUSIC_CREATOR_ENGINE: "ace-step",
          MUSIC_CREATOR_HOST: "127.0.0.1",
          MUSIC_CREATOR_PORT: port,
          MUSIC_CREATOR_DATA_DIR: dataDirectory,
        },
        stdout: "inherit",
        stderr: "inherit",
      });
    }

    const health = await waitForApi(baseUrl, server);
    if (health.status !== "ok") {
      throw new Error(`Music Creator health check returned ${health.status}.`);
    }

    const setup = await requestJson<SetupStatus>(`${baseUrl}/api/setup`);
    const missing = setup.prerequisites
      .filter((item) => item.status !== "ready")
      .map((item) => item.name);
    if (missing.length > 0) {
      throw new Error(`Missing prerequisites: ${missing.join(", ")}.`);
    }
    if (!setup.mpsAvailable) {
      throw new Error("Apple Silicon MPS is unavailable on this machine.");
    }
    if (setup.model.installStatus !== "ready") {
      throw new Error("ACE-Step is not installed. Complete model installation first.");
    }
    if (setup.freeDiskBytes < minimumFreeDiskBytes) {
      throw new Error(
        `Only ${formatBytes(setup.freeDiskBytes)} of disk is free. At least 5 GiB is required.`,
      );
    }
    if (ACE_STEP_MANIFEST.lmBackend !== "pt") {
      throw new Error("The smoke test requires the PyTorch language-model backend.");
    }

    const memory = await memorySnapshot();
    console.log(
      `Preflight: ${formatBytes(memory.totalBytes)} total memory, ${formatBytes(memory.availableBytes)} available, ${formatBytes(setup.freeDiskBytes)} disk free.`,
    );
    if (
      memory.availableBytes !== undefined &&
      memory.availableBytes < minimumAvailableMemoryBytes &&
      Bun.env.MUSIC_CREATOR_REAL_MODEL_ALLOW_LOW_MEMORY !== "1"
    ) {
      throw new Error(
        "Less than 6 GiB of reclaimable memory is available. Close other applications or set MUSIC_CREATOR_REAL_MODEL_ALLOW_LOW_MEMORY=1 to accept the risk.",
      );
    }
    if (Bun.env.MUSIC_CREATOR_REAL_MODEL_PREFLIGHT_ONLY === "1") {
      console.log(
        JSON.stringify(
          {
            status: "preflight-ready",
            modelId: setup.selectedModelId ?? ACE_STEP_MANIFEST.modelId,
            mpsAvailable: setup.mpsAvailable,
            installStatus: setup.model.installStatus,
            freeDiskBytes: setup.freeDiskBytes,
            ...memory,
          },
          null,
          2,
        ),
      );
      return;
    }

    monitorTask = monitorMemory(monitor);
    const startHealth = await postJson<EngineHealth>(
      `${baseUrl}/api/setup/models/${ACE_STEP_MANIFEST.modelId}/start`,
      undefined,
      engineStartupTimeoutMs,
    );
    if (startHealth.status !== "ready") {
      throw new Error(startHealth.message ?? "ACE-Step did not report ready.");
    }

    const engineHealth = await engineJson<Record<string, unknown>>(
      engineBaseUrl,
      "/health",
    );
    const engineStats = await engineJson<Record<string, unknown>>(
      engineBaseUrl,
      "/v1/stats",
    );
    const deviceEvidence = JSON.stringify({
      mpsAvailable: setup.mpsAvailable,
      startHealth,
      engineHealth,
    });
    if (!/mps|apple|darwin|arm64/iu.test(deviceEvidence)) {
      throw new Error("Server health did not confirm an MPS or Apple device.");
    }

    const smokeStartedAt = Date.now();
    const conversationTitle = `MPS smoke test ${new Date(smokeStartedAt).toISOString()}`;
    const conversation = await postJson<Conversation>(
      `${baseUrl}/api/conversations`,
      { title: conversationTitle },
    );
    const shared = {
      conversationId: conversation.id,
      composition: "instrumental" as const,
      durationSeconds: 10,
      quality: "balanced" as const,
      lyricsMode: "none" as const,
      engineId: ACE_STEP_MANIFEST.engineId,
      modelId: setup.selectedModelId ?? ACE_STEP_MANIFEST.modelId,
    };

    console.log("Rendering the 10-second create smoke track with thinking=true and lm_backend=pt.");
    const first = await render(baseUrl, {
      ...shared,
      mode: "create",
      prompt: "Warm minimal electronic pulse, clear kick, soft analog texture.",
    });
    const reference = await uploadGeneratedReference(baseUrl, first.track);

    console.log("Rendering the 10-second Inspired By smoke track from the generated reference.");
    const second = await render(baseUrl, {
      ...shared,
      mode: "inspired",
      prompt: "A restrained variation with brighter percussion and an airy ending.",
      referenceId: reference.id,
    });

    monitor.running = false;
    await monitorTask;
    const finishedAt = Date.now();
    const record = {
      kind: "music-creator-mps-smoke",
      startedAt: new Date(smokeStartedAt).toISOString(),
      finishedAt: new Date(finishedAt).toISOString(),
      conversation: { id: conversation.id, title: conversation.title },
      model: {
        engineId: ACE_STEP_MANIFEST.engineId,
        modelId: shared.modelId,
        lmModelId: ACE_STEP_MANIFEST.lmModelId,
        lmBackend: ACE_STEP_MANIFEST.lmBackend,
      },
      device: startHealth.device ?? "Apple Silicon MPS",
      peakUnifiedMemoryBytes: monitor.peakBytes,
      elapsedSeconds: {
        first: first.elapsedSeconds,
        second: second.elapsedSeconds,
        total: (finishedAt - smokeStartedAt) / 1_000,
      },
      serverStats: engineStats,
      outputs: [first.track, second.track].map((track) => ({
        trackId: track.id,
        jobId: track.jobId,
        title: track.title,
        durationSeconds: track.durationSeconds,
        wavPath: paths.trackMaster(track.id),
      })),
    };
    await mkdir(paths.logsDirectory(), { recursive: true });
    const recordPath = paths.logFile(
      `mps-smoke-${new Date(smokeStartedAt).toISOString().replaceAll(/[:.]/gu, "-")}.json`,
    );
    await Bun.write(recordPath, `${JSON.stringify(record, null, 2)}\n`);
    console.log(JSON.stringify({ ...record, recordPath }, null, 2));
  } finally {
    monitor.running = false;
    await monitorTask?.catch(() => undefined);
    await stopOwnedServer(server);
  }
}

await main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
