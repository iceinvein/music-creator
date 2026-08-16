import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  StorageCleanupCategory,
  StorageStatus,
} from "@music-creator/domain";
import {
  TrackRepository,
  type AppDatabase,
} from "@music-creator/database";
import type { ManagedPaths } from "../media/managed-paths";

export async function directoryBytes(path: string): Promise<number> {
  let status;
  try {
    status = await lstat(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return 0;
    }
    throw error;
  }

  if (!status.isDirectory() || status.isSymbolicLink()) return status.size;
  const entries = await readdir(path, { withFileTypes: true });
  const sizes = await Promise.all(
    entries.map((entry) => directoryBytes(join(path, entry.name))),
  );
  return sizes.reduce((total, size) => total + size, 0);
}

async function trashBytes(database: AppDatabase, paths: ManagedPaths) {
  const rows = new TrackRepository(database).trashedIds();
  const sizes = await Promise.all(
    rows.map((id) => directoryBytes(paths.trackDirectory(id))),
  );
  return sizes.reduce((total, size) => total + size, 0);
}

export async function storageStatus(
  database: AppDatabase,
  paths: ManagedPaths,
): Promise<StorageStatus> {
  const [
    totalBytes,
    modelBytes,
    tracksBytes,
    referencesBytes,
    logsBytes,
    stagingBytes,
    engineOutputBytes,
    discardedBytes,
  ] = await Promise.all([
      directoryBytes(paths.root),
      directoryBytes(paths.runtimeRoot()),
      directoryBytes(paths.tracksRoot()),
      directoryBytes(paths.referencesRoot()),
      directoryBytes(paths.logsDirectory()),
      directoryBytes(paths.stagingRoot()),
      directoryBytes(paths.engineOutputRoot()),
      trashBytes(database, paths),
    ]);

  return {
    dataDirectory: paths.root,
    logsDirectory: paths.logsDirectory(),
    totalBytes,
    modelBytes,
    mediaBytes: tracksBytes + referencesBytes,
    logsBytes,
    temporaryBytes: stagingBytes + engineOutputBytes,
    trashBytes: discardedBytes,
  };
}

export async function cleanupStorage(
  database: AppDatabase,
  paths: ManagedPaths,
  categories: StorageCleanupCategory[],
): Promise<StorageStatus> {
  const uniqueCategories = new Set(categories);
  if (uniqueCategories.has("logs")) {
    await rm(paths.logsDirectory(), { recursive: true, force: true });
  }
  if (uniqueCategories.has("temporary")) {
    await Promise.all([
      rm(paths.stagingRoot(), { recursive: true, force: true }),
      rm(paths.engineOutputRoot(), { recursive: true, force: true }),
    ]);
  }
  if (uniqueCategories.has("trash")) {
    const repository = new TrackRepository(database);
    for (const id of repository.trashedIds()) {
      await rm(paths.trackDirectory(id), { recursive: true, force: true });
      repository.deletePermanently(id);
    }
  }

  return storageStatus(database, paths);
}
