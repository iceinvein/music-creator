import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import type { AppDatabase } from "./client";

export function migrateDatabase(database: AppDatabase): void {
  const bundledFolder = resolve(import.meta.dir, "drizzle");
  const sourceFolder = resolve(import.meta.dir, "../drizzle");
  const migrationsFolder = existsSync(
    join(bundledFolder, "meta", "_journal.json"),
  )
    ? bundledFolder
    : sourceFolder;
  migrate(database, {
    migrationsFolder,
  });
}
