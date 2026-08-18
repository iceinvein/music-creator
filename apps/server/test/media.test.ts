import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { DomainError } from "@music-creator/domain";
import {
  createMediaTools,
  runProcess,
  type ProcessInvocation,
  type ProcessOutput,
  type ProcessRunner,
} from "../src/features/media/ffmpeg";
import { ManagedPaths } from "../src/features/media/managed-paths";

const temporaryDirectories: string[] = [];

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "music-creator-media-"));
  temporaryDirectories.push(directory);
  return directory;
}

function bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function float32Bytes(samples: readonly number[]): Uint8Array {
  const buffer = new ArrayBuffer(samples.length * Float32Array.BYTES_PER_ELEMENT);
  const view = new DataView(buffer);
  samples.forEach((sample, index) =>
    view.setFloat32(index * Float32Array.BYTES_PER_ELEMENT, sample, true),
  );
  return new Uint8Array(buffer);
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("ManagedPaths", () => {
  it("resolves media files inside the configured data root", () => {
    const root = temporaryDirectory();
    const paths = new ManagedPaths(root);

    expect(paths.trackMaster("track-1")).toBe(
      join(root, "tracks", "track-1", "master.wav"),
    );
    expect(paths.trackPlayback("track-1")).toBe(
      join(root, "tracks", "track-1", "playback.mp3"),
    );
  });

  it("rejects traversal outside the data root", () => {
    const root = temporaryDirectory();
    const paths = new ManagedPaths(root);

    expect(() => paths.assertManaged(join(root, "../escape.wav"))).toThrow(
      "PATH_OUTSIDE_DATA_ROOT",
    );
    expect(() => paths.trackMaster("../escape")).toThrow(
      "PATH_OUTSIDE_DATA_ROOT",
    );
  });
});

describe("FFmpeg media tools", () => {
  it("parses the first audio stream from FFprobe JSON", async () => {
    const invocations: ProcessInvocation[] = [];
    const runner: ProcessRunner = async (invocation) => {
      invocations.push(invocation);
      return {
        stdout: bytes(
          JSON.stringify({
            streams: [
              { codec_name: "pcm_s16le", sample_rate: "48000", channels: 2 },
            ],
            format: { duration: "1.25", format_name: "wav" },
          }),
        ),
        stderr: "",
      };
    };
    const media = createMediaTools({ runner });

    await expect(media.probeAudio("/tmp/reference.wav")).resolves.toEqual({
      codecName: "pcm_s16le",
      formatName: "wav",
      sampleRate: 48_000,
      channels: 2,
      durationSeconds: 1.25,
    });
    expect(invocations).toEqual([
      {
        command: "ffprobe",
        arguments: [
          "-v",
          "error",
          "-select_streams",
          "a:0",
          "-show_entries",
          "stream=codec_name,sample_rate,channels:format=duration,format_name",
          "-of",
          "json",
          "/tmp/reference.wav",
        ],
      },
    ]);
  });

  it("builds normalisation, excerpt, and MP3 commands without a shell", async () => {
    const invocations: ProcessInvocation[] = [];
    const runner: ProcessRunner = async (invocation) => {
      invocations.push(invocation);
      return { stdout: new Uint8Array(), stderr: "" };
    };
    const media = createMediaTools({ runner });

    await media.normaliseReference("input.m4a", "normalised.wav");
    await media.createAnalysisExcerpt("long.wav", "excerpt.wav", 32.5, 60);
    await media.encodeMp3("master.wav", "playback.mp3");

    expect(invocations).toEqual([
      {
        command: "ffmpeg",
        arguments: [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          "input.m4a",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-c:a",
          "pcm_s16le",
          "normalised.wav",
        ],
      },
      {
        command: "ffmpeg",
        arguments: [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-ss",
          "32.5",
          "-i",
          "long.wav",
          "-t",
          "60",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-c:a",
          "pcm_s16le",
          "excerpt.wav",
        ],
      },
      {
        command: "ffmpeg",
        arguments: [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          "master.wav",
          "-c:a",
          "libmp3lame",
          "-b:a",
          "256k",
          "playback.mp3",
        ],
      },
    ]);
  });

  it("extracts normalised proportional waveform peaks", async () => {
    const runner: ProcessRunner = async () => ({
      stdout: float32Bytes([0.25, -0.5, 0.75, -1]),
      stderr: "",
    });
    const media = createMediaTools({ runner });

    await expect(media.extractWaveformPeaks("master.wav", 2)).resolves.toEqual([
      0.5, 1,
    ]);
  });

  it("turns process failures into bounded domain errors", async () => {
    const failure = runProcess({
      command: process.execPath,
      arguments: [
        "-e",
        "console.error('x'.repeat(20000)); process.exit(7)",
      ],
    }).catch((error: unknown) => error);

    const error = await failure;
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({
      code: "MEDIA_COMMAND_FAILED",
      details: { command: process.execPath, exitCode: 7 },
    });
    expect(String((error as DomainError).details.stderr).length).toBeLessThanOrEqual(
      4_096,
    );
  });
});
