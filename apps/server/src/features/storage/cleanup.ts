import { lstat, readdir, rm, rmdir } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  DomainError,
  type CleanupFailure,
  type CleanupResult,
  type StorageSummary,
} from "@music-creator/domain";
import {
  TrackRepository,
  type AppDatabase,
  type TrackDeletionRecord,
} from "@music-creator/database";
import { createDiagnosticId } from "../../diagnostics/diagnostic-id";
import {
  noopDiagnosticLogger,
  type DiagnosticLogger,
} from "../../diagnostics/logger";
import type { ManagedPaths } from "../media/managed-paths";

export interface StorageFileSystem {
  removeFile(path: string): Promise<void>;
  removeEmptyDirectory(path: string): Promise<void>;
}

export interface StorageServiceDependencies {
  database: AppDatabase;
  paths: ManagedPaths;
  fileSystem?: StorageFileSystem;
  logger?: DiagnosticLogger;
}

interface ValidatedTrackFiles extends TrackDeletionRecord {
  directory: string;
}

const nodeFileSystem: StorageFileSystem = {
  async removeFile(path) {
    await rm(path, { force: true });
  },
  async removeEmptyDirectory(path) {
    try {
      await rmdir(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  },
};

export async function directoryBytes(path: string): Promise<number> {
  let status;
  try {
    status = await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }

  if (!status.isDirectory() || status.isSymbolicLink()) return status.size;
  const entries = await readdir(path, { withFileTypes: true });
  const sizes = await Promise.all(
    entries.map((entry) => directoryBytes(join(path, entry.name))),
  );
  return sizes.reduce((total, size) => total + size, 0);
}

function isInside(parent: string, candidate: string): boolean {
  const pathFromParent = relative(parent, candidate);
  return !(
    pathFromParent === ".." ||
    pathFromParent.startsWith(`..${sep}`) ||
    isAbsolute(pathFromParent)
  );
}

export class StorageService {
  private readonly tracks: TrackRepository;
  private readonly paths: ManagedPaths;
  private readonly fileSystem: StorageFileSystem;
  private readonly logger: DiagnosticLogger;

  constructor(dependencies: StorageServiceDependencies) {
    this.tracks = new TrackRepository(dependencies.database);
    this.paths = dependencies.paths;
    this.fileSystem = dependencies.fileSystem ?? nodeFileSystem;
    this.logger = dependencies.logger ?? noopDiagnosticLogger;
  }

  async summary(): Promise<StorageSummary> {
    const trashDirectories = [
      ...new Set(
        this.tracks
          .trashedMedia()
          .map(({ id }) => this.paths.trackDirectory(id)),
      ),
    ];
    const [
      totalBytes,
      modelBytes,
      allTrackBytes,
      referenceBytes,
      logsBytes,
      stagingBytes,
      engineOutputBytes,
      trashSizes,
    ] = await Promise.all([
      directoryBytes(this.paths.root),
      directoryBytes(this.paths.runtimeRoot()),
      directoryBytes(this.paths.tracksRoot()),
      directoryBytes(this.paths.referencesRoot()),
      directoryBytes(this.paths.logsDirectory()),
      directoryBytes(this.paths.stagingRoot()),
      directoryBytes(this.paths.engineOutputRoot()),
      Promise.all(trashDirectories.map((path) => directoryBytes(path))),
    ]);
    const trashBytes = trashSizes.reduce((total, size) => total + size, 0);
    const temporaryBytes = stagingBytes + engineOutputBytes;

    return {
      dataDirectory: this.paths.root,
      logsDirectory: this.paths.logsDirectory(),
      totalBytes,
      modelBytes,
      referenceBytes,
      trackBytes: Math.max(allTrackBytes - trashBytes, 0),
      stagingBytes,
      mediaBytes: allTrackBytes + referenceBytes,
      logsBytes,
      temporaryBytes,
      trashBytes,
    };
  }

  async emptyTrash(ids: string[]): Promise<CleanupResult> {
    const selection = this.tracks.markDeleting(ids);
    let records: ValidatedTrackFiles[];

    try {
      const byId = new Map(
        selection.records.map((record) => [record.id, this.validate(record)]),
      );
      records = [...new Set(ids)]
        .map((id) => byId.get(id))
        .filter((record): record is ValidatedTrackFiles => record !== undefined);
    } catch (error) {
      this.tracks.resetDeleting(selection.records.map(({ id }) => id));
      throw error;
    }

    const deletedTrackIds: string[] = [];
    const failures: CleanupFailure[] = [];
    for (const record of records) {
      try {
        await this.fileSystem.removeFile(record.wavPath);
        if (record.mp3Path !== record.wavPath) {
          await this.fileSystem.removeFile(record.mp3Path);
        }
        await this.fileSystem.removeEmptyDirectory(record.directory);
        if (!this.tracks.deletePermanently(record.id)) {
          throw new Error("The deleting track row changed before cleanup completed.");
        }
        deletedTrackIds.push(record.id);
      } catch (error) {
        const failure = await this.recordFailure(record.id, error);
        failures.push(failure);
      }
    }

    return {
      deletedTrackIds,
      skippedTrackIds: selection.skippedTrackIds,
      failures,
      summary: await this.summary(),
    };
  }

  private validate(record: TrackDeletionRecord): ValidatedTrackFiles {
    const directory = this.paths.trackDirectory(record.id);
    const wavPath = this.paths.assertManaged(record.wavPath);
    const mp3Path = this.paths.assertManaged(record.mp3Path);
    if (!isInside(directory, wavPath) || !isInside(directory, mp3Path)) {
      throw new DomainError(
        "PATH_OUTSIDE_TRACK_DIRECTORY",
        "Track media must remain inside its managed track directory.",
        { trackId: record.id },
      );
    }
    return { ...record, directory, wavPath, mp3Path };
  }

  private async recordFailure(
    trackId: string,
    error: unknown,
  ): Promise<CleanupFailure> {
    const diagnosticId = createDiagnosticId();
    this.tracks.markDeletionFailed(trackId, diagnosticId);
    await this.logger
      .write({
        level: "error",
        diagnosticId,
        code: "STORAGE_DELETE_FAILED",
        context: { trackId, error },
      })
      .catch(() => undefined);
    return {
      trackId,
      code: "STORAGE_DELETE_FAILED",
      message:
        "Some managed files could not be removed. Retry deletion or copy the diagnostic ID.",
      diagnosticId,
    };
  }
}
