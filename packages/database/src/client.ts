import { Database } from "bun:sqlite";
import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema";

export type AppDatabase = BunSQLiteDatabase<typeof schema>;

export function createDatabase(input: string | Database): AppDatabase {
  const sqlite = typeof input === "string" ? new Database(input) : input;

  sqlite.run("PRAGMA foreign_keys = ON");
  if (typeof input === "string" && input !== ":memory:") {
    sqlite.run("PRAGMA journal_mode = WAL");
  }

  return drizzle({ client: sqlite, schema });
}
