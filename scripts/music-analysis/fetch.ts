import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { createMediaTools } from "../../apps/server/src/features/media/ffmpeg";
import {
  atomicWriteJson,
  audioDirectory,
  excerptDirectory,
  inventoryPath,
  loadManifest,
  sourceDirectory,
} from "./lib";

const minimumAudioBytes = 64 * 1024;
const zenodoFilesUrl = "https://zenodo.org/records/10072001/files";
const media = createMediaTools();

async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
}

async function checksum(path: string, algorithm: "md5" | "sha256") {
  const hasher = new Bun.CryptoHasher(algorithm);
  hasher.update(await Bun.file(path).arrayBuffer());
  return hasher.digest("hex");
}

async function download(url: string, destination: string) {
  const temporaryPath = `${destination}.${process.pid}.part`;
  await rm(temporaryPath, { force: true });
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "user-agent": "music-creator-analysis-evaluation/1" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed with HTTP ${response.status}: ${url}`);
  }
  await Bun.write(temporaryPath, await response.arrayBuffer());
  await rename(temporaryPath, destination);
}

async function ensureMetadata(name: string, expectedMd5: string) {
  const destination = join(sourceDirectory, name);
  if (
    (await fileSize(destination)) === 0 ||
    (await checksum(destination, "md5")) !== expectedMd5
  ) {
    await download(`${zenodoFilesUrl}/${encodeURIComponent(name)}?download=1`, destination);
  }
  const actualMd5 = await checksum(destination, "md5");
  if (actualMd5 !== expectedMd5) {
    throw new Error(
      `Checksum mismatch for ${name}: expected ${expectedMd5}, received ${actualMd5}`,
    );
  }
  console.log(JSON.stringify({ event: "eval.source.ready", name, md5: actualMd5 }));
}

const manifest = await loadManifest();
await Promise.all([
  mkdir(audioDirectory, { recursive: true }),
  mkdir(excerptDirectory, { recursive: true }),
  mkdir(sourceDirectory, { recursive: true }),
]);

for (const source of manifest.source.metadataFiles) {
  await ensureMetadata(source.name, source.md5);
}

const inventory = [];
for (const [index, track] of manifest.tracks.entries()) {
  const originalPath = join(audioDirectory, `${track.id}.mp3`);
  const excerptPath = join(excerptDirectory, `${track.id}.wav`);
  console.log(
    JSON.stringify({
      event: "eval.track.fetching",
      trackId: track.id,
      position: index + 1,
      total: manifest.tracks.length,
    }),
  );

  if ((await fileSize(originalPath)) < minimumAudioBytes) {
    await download(track.downloadUrl, originalPath);
  }
  const probe = await media.probeAudio(originalPath);
  const expectedDurationDelta = Math.abs(
    probe.durationSeconds - track.durationSeconds,
  );
  if (expectedDurationDelta > 3) {
    throw new Error(
      `Track ${track.id} duration differs from the dataset by ${expectedDurationDelta.toFixed(1)} seconds.`,
    );
  }

  const excerptDuration = Math.min(
    manifest.excerpt.durationSeconds,
    probe.durationSeconds,
  );
  const excerptStart = Math.max(
    (probe.durationSeconds - excerptDuration) / 2,
    0,
  );
  let excerptProbe;
  try {
    excerptProbe = await media.probeAudio(excerptPath);
  } catch {
    excerptProbe = undefined;
  }
  if (
    !excerptProbe ||
    Math.abs(excerptProbe.durationSeconds - excerptDuration) > 0.1
  ) {
    await media.createAnalysisExcerpt(
      originalPath,
      excerptPath,
      excerptStart,
      excerptDuration,
    );
    excerptProbe = await media.probeAudio(excerptPath);
  }

  inventory.push({
    trackId: track.id,
    title: track.title,
    artist: track.artist,
    license: track.license,
    licenseUrl: track.licenseUrl,
    trackUrl: track.trackUrl,
    original: {
      bytes: await fileSize(originalPath),
      sha256: await checksum(originalPath, "sha256"),
      durationSeconds: probe.durationSeconds,
    },
    excerpt: {
      bytes: await fileSize(excerptPath),
      sha256: await checksum(excerptPath, "sha256"),
      startSeconds: excerptStart,
      durationSeconds: excerptProbe.durationSeconds,
    },
  });
}

await atomicWriteJson(inventoryPath, {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  dataset: manifest.name,
  tracks: inventory,
});
console.log(
  JSON.stringify({
    event: "eval.fetch.completed",
    tracks: inventory.length,
    inventoryPath,
  }),
);
