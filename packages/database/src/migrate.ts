import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import type { AppDatabase } from "./client";

export function migrateDatabase(database: AppDatabase): void {
  migrate(database, {
    migrationsFolder: `${import.meta.dir}/../drizzle`,
  });
}
