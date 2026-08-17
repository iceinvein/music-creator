import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const bundleLimit = 300 * 1024;
const distDirectory = new URL("../dist/", import.meta.url);
const index = await readFile(new URL("index.html", distDirectory), "utf8");
const entryAssets = [...index.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)]
  .map((match) => match[1])
  .filter((asset): asset is string => asset !== undefined);

const compressedSizes = await Promise.all(
  entryAssets.map(async (asset) => {
    const contents = await readFile(
      new URL(asset.replace(/^\//, ""), distDirectory),
    );
    return gzipSync(contents).byteLength;
  }),
);
const compressedBytes = compressedSizes.reduce((total, size) => total + size, 0);
const compressedKilobytes = (compressedBytes / 1024).toFixed(2);

console.log(
  `Initial compressed bundle: ${compressedKilobytes} KB (limit ${bundleLimit / 1024} KB)`,
);

if (compressedBytes > bundleLimit) {
  throw new Error(
    `Initial compressed bundle exceeds 300 KB by ${((compressedBytes - bundleLimit) / 1024).toFixed(2)} KB.`,
  );
}
