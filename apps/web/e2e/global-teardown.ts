import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export default async function globalTeardown() {
  const dataDirectory = process.env.MUSIC_CREATOR_E2E_DATA_DIR;
  if (!dataDirectory) return;

  const resolvedDirectory = resolve(dataDirectory);
  const requiredPrefix = join(resolve(tmpdir()), "music-creator-e2e-");
  if (!resolvedDirectory.startsWith(requiredPrefix)) {
    throw new Error(`Refusing to remove unexpected E2E path: ${resolvedDirectory}`);
  }

  await rm(resolvedDirectory, { recursive: true, force: true });
}
