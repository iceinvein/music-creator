import { DomainError } from "@music-creator/domain";

const MAX_DIAGNOSTIC_LENGTH = 4_096;

export interface ProcessInvocation {
  command: string;
  arguments: readonly string[];
}

export interface ProcessOutput {
  stdout: Uint8Array;
  stderr: string;
}

export type ProcessRunner = (
  invocation: ProcessInvocation,
) => Promise<ProcessOutput>;

export interface AudioProbe {
  codecName: string;
  formatName: string;
  sampleRate: number;
  channels: number;
  durationSeconds: number;
}

export interface MediaTools {
  probeAudio(path: string): Promise<AudioProbe>;
  normaliseReference(input: string, output: string): Promise<void>;
  createAnalysisExcerpt(
    input: string,
    output: string,
    startSeconds: number,
    durationSeconds: number,
  ): Promise<void>;
  encodeMp3(input: string, output: string): Promise<void>;
  extractWaveformPeaks(input: string, bins: number): Promise<number[]>;
}

export interface MediaToolOptions {
  runner?: ProcessRunner;
  ffmpegCommand?: string;
  ffprobeCommand?: string;
}

function boundedDiagnostic(value: string): string {
  return value.slice(-MAX_DIAGNOSTIC_LENGTH);
}

async function readBoundedText(
  stream: ReadableStream<Uint8Array>,
  maximumLength: number,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output = (output + decoder.decode(value, { stream: true })).slice(
      -maximumLength,
    );
  }

  return (output + decoder.decode()).slice(-maximumLength);
}

function spawnProcess(invocation: ProcessInvocation) {
  return Bun.spawn([invocation.command, ...invocation.arguments], {
    stdout: "pipe",
    stderr: "pipe",
  });
}

export async function runProcess(
  invocation: ProcessInvocation,
): Promise<ProcessOutput> {
  let child: ReturnType<typeof spawnProcess>;

  try {
    child = spawnProcess(invocation);
  } catch (error) {
    throw new DomainError(
      "MEDIA_COMMAND_FAILED",
      "A required audio processing command could not be started.",
      {
        command: invocation.command,
        stderr: boundedDiagnostic(
          error instanceof Error ? error.message : String(error),
        ),
      },
    );
  }

  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).arrayBuffer(),
    readBoundedText(child.stderr, MAX_DIAGNOSTIC_LENGTH),
  ]);
  const diagnostic = boundedDiagnostic(stderr);

  if (exitCode !== 0) {
    throw new DomainError(
      "MEDIA_COMMAND_FAILED",
      "An audio processing command failed.",
      {
        command: invocation.command,
        exitCode,
        stderr: diagnostic,
      },
    );
  }

  return {
    stdout: new Uint8Array(stdout),
    stderr: diagnostic,
  };
}

function parseAudioProbe(stdout: Uint8Array, path: string): AudioProbe {
  let document: unknown;

  try {
    document = JSON.parse(new TextDecoder().decode(stdout));
  } catch {
    throw invalidAudio(path);
  }

  if (typeof document !== "object" || document === null) {
    throw invalidAudio(path);
  }

  const probe = document as {
    streams?: Array<{
      codec_name?: unknown;
      sample_rate?: unknown;
      channels?: unknown;
    }>;
    format?: { duration?: unknown; format_name?: unknown };
  };
  const stream = probe.streams?.[0];
  const codecName = stream?.codec_name;
  const formatName = probe.format?.format_name;
  const sampleRate = Number(stream?.sample_rate);
  const channels = Number(stream?.channels);
  const durationSeconds = Number(probe.format?.duration);

  if (
    typeof codecName !== "string" ||
    codecName.length === 0 ||
    typeof formatName !== "string" ||
    formatName.length === 0 ||
    !Number.isInteger(sampleRate) ||
    sampleRate <= 0 ||
    !Number.isInteger(channels) ||
    channels <= 0 ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    throw invalidAudio(path);
  }

  return { codecName, formatName, sampleRate, channels, durationSeconds };
}

function invalidAudio(path: string): DomainError {
  return new DomainError(
    "INVALID_AUDIO",
    "The file does not contain a readable audio stream.",
    { path },
  );
}

function waveformPeaks(pcm: Uint8Array, bins: number): number[] {
  if (!Number.isInteger(bins) || bins < 1 || bins > 10_000) {
    throw new DomainError(
      "INVALID_WAVEFORM_BIN_COUNT",
      "Waveform bin count must be an integer between 1 and 10000.",
      { bins },
    );
  }

  const peaks = Array.from({ length: bins }, () => 0);
  const sampleCount = Math.floor(pcm.byteLength / Float32Array.BYTES_PER_ELEMENT);
  if (sampleCount === 0) return peaks;

  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let globalMaximum = 0;

  for (let index = 0; index < sampleCount; index += 1) {
    const sample = Math.abs(
      view.getFloat32(index * Float32Array.BYTES_PER_ELEMENT, true),
    );
    if (!Number.isFinite(sample)) continue;

    const bin = Math.min(bins - 1, Math.floor((index * bins) / sampleCount));
    peaks[bin] = Math.max(peaks[bin] ?? 0, sample);
    globalMaximum = Math.max(globalMaximum, sample);
  }

  if (globalMaximum === 0) return peaks;
  return peaks.map((peak) => peak / globalMaximum);
}

export function createMediaTools(options: MediaToolOptions = {}): MediaTools {
  const runner = options.runner ?? runProcess;
  const ffmpegCommand = options.ffmpegCommand ?? "ffmpeg";
  const ffprobeCommand = options.ffprobeCommand ?? "ffprobe";

  return {
    async probeAudio(path) {
      const result = await runner({
        command: ffprobeCommand,
        arguments: [
          "-v",
          "error",
          "-select_streams",
          "a:0",
          "-show_entries",
          "stream=codec_name,sample_rate,channels:format=duration,format_name",
          "-of",
          "json",
          path,
        ],
      });
      return parseAudioProbe(result.stdout, path);
    },

    async normaliseReference(input, output) {
      await runner({
        command: ffmpegCommand,
        arguments: [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          input,
          "-ar",
          "48000",
          "-ac",
          "2",
          "-c:a",
          "pcm_s16le",
          output,
        ],
      });
    },

    async createAnalysisExcerpt(input, output, startSeconds, durationSeconds) {
      await runner({
        command: ffmpegCommand,
        arguments: [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-ss",
          String(Math.max(startSeconds, 0)),
          "-i",
          input,
          "-t",
          String(durationSeconds),
          "-ar",
          "48000",
          "-ac",
          "2",
          "-c:a",
          "pcm_s16le",
          output,
        ],
      });
    },

    async encodeMp3(input, output) {
      await runner({
        command: ffmpegCommand,
        arguments: [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          input,
          "-c:a",
          "libmp3lame",
          "-b:a",
          "256k",
          output,
        ],
      });
    },

    async extractWaveformPeaks(input, bins) {
      const result = await runner({
        command: ffmpegCommand,
        arguments: [
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          input,
          "-vn",
          "-ac",
          "1",
          "-ar",
          "8000",
          "-f",
          "f32le",
          "pipe:1",
        ],
      });
      return waveformPeaks(result.stdout, bins);
    },
  };
}

const defaultMediaTools = createMediaTools();

export const probeAudio = defaultMediaTools.probeAudio;
export const normaliseReference = defaultMediaTools.normaliseReference;
export const createAnalysisExcerpt = defaultMediaTools.createAnalysisExcerpt;
export const encodeMp3 = defaultMediaTools.encodeMp3;
export const extractWaveformPeaks = defaultMediaTools.extractWaveformPeaks;
