import { cp, rm } from "node:fs/promises";
import { resolve } from "node:path";

const workspaceRoot = resolve(import.meta.dir, "..");
const source = resolve(workspaceRoot, "packages/database/drizzle");
const destination = resolve(process.cwd(), "dist/drizzle");
const allowedDestinations = new Set([
  resolve(workspaceRoot, "packages/database/dist/drizzle"),
  resolve(workspaceRoot, "apps/server/dist/drizzle"),
]);

if (!allowedDestinations.has(destination)) {
  throw new Error("Migration assets may only be copied into an approved dist directory.");
}

await rm(destination, { recursive: true, force: true });
await cp(source, destination, { recursive: true });
