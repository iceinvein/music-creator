import { mkdir, rename, unlink } from "node:fs/promises";
import { basename, dirname, extname } from "node:path";
import {
  ReferenceRepository,
  type AppDatabase,
} from "@music-creator/database";
import { DomainError, type Reference } from "@music-creator/domain";
import type { AudioProbe, MediaTools } from "../media/ffmpeg";
import { ManagedPaths } from "../media/managed-paths";

const MAX_REFERENCE_BYTES = 500 * 1_024 * 1_024;
const supportedExtensions = new Set(["wav", "mp3", "m4a", "aac", "flac"]);
const supportedMimeTypes = new Set([
  "audio/aac",
  "audio/flac",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/x-flac",
  "audio/x-m4a",
  "audio/x-wav",
]);

function publicReference(row: {
  id: string;
  originalName: string;
  mimeType: string;
  durationSeconds: number;
  createdAt: number;
}): Reference {
  return {
    id: row.id,
    originalName: row.originalName,
    mimeType: row.mimeType,
    durationSeconds: row.durationSeconds,
    createdAt: row.createdAt,
  };
}

function canonicalExtension(probe: AudioProbe): string | undefined {
  const formats = new Set(probe.formatName.split(","));

  if (probe.codecName.startsWith("pcm_") && formats.has("wav")) return "wav";
  if (probe.codecName === "mp3" && formats.has("mp3")) return "mp3";
  if (probe.codecName === "flac" && formats.has("flac")) return "flac";
  if (probe.codecName === "aac" && formats.has("aac")) return "aac";
  if (
    probe.codecName === "aac" &&
    ["mov", "mp4", "m4a"].some((format) => formats.has(format))
  ) {
    return "m4a";
  }

  return undefined;
}

function mimeTypeFor(extension: string): string {
  return {
    wav: "audio/wav",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    aac: "audio/aac",
    flac: "audio/flac",
  }[extension] ?? "application/octet-stream";
}

async function sha256(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  const reader = Bun.file(path).stream().getReader();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    hasher.update(value);
  }

  return hasher.digest("hex");
}

async function removeIfPresent(path: string) {
  await unlink(path).catch(() => undefined);
}

export class ReferenceService {
  private readonly references: ReferenceRepository;

  constructor(
    database: AppDatabase,
    private readonly paths: ManagedPaths,
    private readonly media: MediaTools,
  ) {
    this.references = new ReferenceRepository(database);
  }

  get(id: string): Reference | undefined {
    const reference = this.references.get(id);
    return reference ? publicReference(reference) : undefined;
  }

  async store(file: File): Promise<Reference> {
    if (file.size === 0) {
      throw new DomainError("INVALID_AUDIO", "The uploaded audio file is empty.");
    }
    if (file.size > MAX_REFERENCE_BYTES) {
      throw new DomainError(
        "REFERENCE_TOO_LARGE",
        "Reference audio must be 500 MB or smaller.",
      );
    }

    const originalName = basename(file.name) || "reference-audio";
    const hintedExtension = extname(originalName).slice(1).toLowerCase();
    const hintedMimeType = file.type.toLowerCase().split(";", 1)[0] ?? "";
    if (
      !supportedExtensions.has(hintedExtension) &&
      !supportedMimeTypes.has(hintedMimeType)
    ) {
      throw new DomainError(
        "UNSUPPORTED_AUDIO",
        "Reference audio must be WAV, MP3, M4A, AAC, or FLAC.",
      );
    }

    const stagingPath = this.paths.stagingFile(`${Bun.randomUUIDv7()}.upload`);
    await mkdir(dirname(stagingPath), { recursive: true });

    try {
      await Bun.write(stagingPath, file);
      const [digest, probe] = await Promise.all([
        sha256(stagingPath),
        this.media.probeAudio(stagingPath),
      ]);
      const extension = canonicalExtension(probe);
      if (!extension) {
        throw new DomainError(
          "UNSUPPORTED_AUDIO",
          "Reference audio must be WAV, MP3, M4A, AAC, or FLAC.",
        );
      }

      const existing = this.references.findBySha256(digest);
      if (existing) {
        return publicReference(
          this.references.create({
            originalName,
            mimeType: mimeTypeFor(extension),
            sha256: digest,
            durationSeconds: probe.durationSeconds,
            originalPath: existing.originalPath,
            normalisedPath: existing.normalisedPath,
          }),
        );
      }

      const originalPath = this.paths.referenceOriginal(digest, extension);
      const normalisedPath = this.paths.referenceNormalised(digest);
      await mkdir(dirname(originalPath), { recursive: true });
      await mkdir(dirname(normalisedPath), { recursive: true });
      await rename(stagingPath, originalPath);

      try {
        await this.media.normaliseReference(originalPath, normalisedPath);
        return publicReference(
          this.references.create({
            originalName,
            mimeType: mimeTypeFor(extension),
            sha256: digest,
            durationSeconds: probe.durationSeconds,
            originalPath,
            normalisedPath,
          }),
        );
      } catch (error) {
        await Promise.all([
          removeIfPresent(originalPath),
          removeIfPresent(normalisedPath),
        ]);
        throw error;
      }
    } finally {
      await removeIfPresent(stagingPath);
    }
  }
}
