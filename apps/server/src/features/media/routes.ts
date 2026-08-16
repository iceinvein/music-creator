import { TrackRepository, type AppDatabase } from "@music-creator/database";
import { Hono, type Context } from "hono";
import { ManagedPaths } from "./managed-paths";

type MediaFormat = "wav" | "mp3";

interface ByteRange {
  start: number;
  end: number;
}

function parseRange(value: string, size: number): ByteRange | undefined {
  if (value.includes(",")) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match) return undefined;
  const [, startValue = "", endValue = ""] = match;
  if (startValue.length === 0 && endValue.length === 0) return undefined;

  if (startValue.length === 0) {
    const suffixLength = Number(endValue);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return undefined;
    }
    return {
      start: Math.max(size - suffixLength, 0),
      end: size - 1,
    };
  }

  const start = Number(startValue);
  const requestedEnd = endValue.length === 0 ? size - 1 : Number(endValue);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start < 0 ||
    start >= size ||
    requestedEnd < start
  ) {
    return undefined;
  }
  return { start, end: Math.min(requestedEnd, size - 1) };
}

function contentType(format: MediaFormat): string {
  return format === "wav" ? "audio/wav" : "audio/mpeg";
}

function encodedFileName(title: string, format: MediaFormat): string {
  return encodeURIComponent(`${title}.${format}`).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

async function serveTrackMedia(
  context: Context,
  tracks: TrackRepository,
  paths: ManagedPaths,
  download: boolean,
): Promise<Response> {
  const formatValue = context.req.param("format");
  if (formatValue !== "wav" && formatValue !== "mp3") {
    return new Response(null, { status: 404 });
  }
  const format: MediaFormat = formatValue;
  const trackId = context.req.param("id");
  if (!trackId) return new Response(null, { status: 404 });
  const media = tracks.getMedia(trackId);
  if (!media) return new Response(null, { status: 404 });

  const path = paths.assertManaged(
    format === "wav" ? media.wavPath : media.mp3Path,
  );
  const file = Bun.file(path);
  if (!(await file.exists()) || file.size === 0) {
    return new Response(null, { status: 404 });
  }

  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Type": contentType(format),
  });
  if (download) {
    headers.set(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodedFileName(media.track.title, format)}`,
    );
  }

  const requestedRange = context.req.header("Range");
  if (!requestedRange) {
    headers.set("Content-Length", String(file.size));
    return new Response(file, { status: 200, headers });
  }

  const range = parseRange(requestedRange, file.size);
  if (!range) {
    headers.set("Content-Range", `bytes */${file.size}`);
    return new Response(null, { status: 416, headers });
  }

  headers.set(
    "Content-Range",
    `bytes ${range.start}-${range.end}/${file.size}`,
  );
  headers.set("Content-Length", String(range.end - range.start + 1));
  return new Response(file.slice(range.start, range.end + 1), {
    status: 206,
    headers,
  });
}

export function createMediaRoutes(database: AppDatabase, paths: ManagedPaths) {
  const tracks = new TrackRepository(database);
  return new Hono()
    .get("/:id/audio/:format", (context) =>
      serveTrackMedia(context, tracks, paths, false),
    )
    .get("/:id/download/:format", (context) =>
      serveTrackMedia(context, tracks, paths, true),
    );
}
