import { rm } from "node:fs/promises";
import type {
  StorageCleanupCategory,
  StorageStatus,
} from "@music-creator/domain";
import { TrackRepository, type AppDatabase } from "@music-creator/database";
import type { ManagedPaths } from "../media/managed-paths";
import { StorageService } from "../storage/cleanup";

export { directoryBytes } from "../storage/cleanup";

export async function storageStatus(
  database: AppDatabase,
  paths: ManagedPaths,
): Promise<StorageStatus> {
  return new StorageService({ database, paths }).summary();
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
    await new StorageService({ database, paths }).emptyTrash(
      repository.trashedIds(),
    );
  }

  return storageStatus(database, paths);
}
