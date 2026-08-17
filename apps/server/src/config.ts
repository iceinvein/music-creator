import { fileURLToPath } from "node:url";

const defaultDataDirectory = fileURLToPath(
  new URL("../../../data", import.meta.url),
);

export interface ServerConfig {
  host: string;
  port: number;
  dataDirectory: string;
  gitCommand: string;
  uvCommand: string;
  ffmpegCommand: string;
  ffprobeCommand: string;
  engine: "ace-step" | "fake";
}

export function loadServerConfig(
  env: Record<string, string | undefined>,
): ServerConfig {
  const portValue = env.MUSIC_CREATOR_PORT ?? "3001";
  const port = Number(portValue);
  const engine = env.MUSIC_CREATOR_ENGINE ?? "ace-step";

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      `MUSIC_CREATOR_PORT must be an integer between 1 and 65535, received "${portValue}".`,
    );
  }
  if (engine !== "ace-step" && engine !== "fake") {
    throw new Error(
      `MUSIC_CREATOR_ENGINE must be "ace-step" or "fake", received "${engine}".`,
    );
  }

  return {
    host: env.MUSIC_CREATOR_HOST ?? "127.0.0.1",
    port,
    dataDirectory: env.MUSIC_CREATOR_DATA_DIR ?? defaultDataDirectory,
    gitCommand: env.MUSIC_CREATOR_GIT_COMMAND ?? "git",
    uvCommand: env.MUSIC_CREATOR_UV_COMMAND ?? "uv",
    ffmpegCommand: env.MUSIC_CREATOR_FFMPEG_COMMAND ?? "ffmpeg",
    ffprobeCommand: env.MUSIC_CREATOR_FFPROBE_COMMAND ?? "ffprobe",
    engine,
  };
}
