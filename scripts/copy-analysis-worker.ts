import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const workspaceRoot = resolve(import.meta.dir, "..");
const source = resolve(
  workspaceRoot,
  "apps/server/src/features/analyses/semantic-worker.py",
);
const destination = resolve(process.cwd(), "dist/semantic-worker.py");
const allowedDestination = resolve(
  workspaceRoot,
  "apps/server/dist/semantic-worker.py",
);

if (destination !== allowedDestination) {
  throw new Error(
    "The semantic analysis worker may only be copied into the server dist directory.",
  );
}

await mkdir(dirname(destination), { recursive: true });
await copyFile(source, destination);
