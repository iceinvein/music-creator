import {
  appendFile,
  mkdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

export type DiagnosticLogLevel = "debug" | "info" | "warn" | "error";

export interface DiagnosticLogInput {
  level: DiagnosticLogLevel;
  diagnosticId: string;
  code: string;
  jobId?: string;
  requestId?: string;
  context?: Readonly<Record<string, unknown>>;
}

export interface OperationalLogInput {
  level: DiagnosticLogLevel;
  event: string;
  jobId?: string;
  requestId?: string;
  context?: Readonly<Record<string, unknown>>;
}

export type AppLogInput = DiagnosticLogInput | OperationalLogInput;

export interface DiagnosticLogger {
  write(input: AppLogInput): Promise<void>;
  flush(): Promise<void>;
}

export interface DiagnosticLoggerOptions {
  logsDirectory: string;
  maxBytes?: number;
  maxFiles?: number;
  now?: () => Date;
  service?: string;
  stdout?: boolean;
  writeStdout?: (line: string) => unknown;
}

const redactedKeys = /prompt|lyrics|token|authorization|cookie|password|secret/i;
const windowsAbsolutePath = /^[A-Za-z]:[\\/]/;
const maxContextDepth = 4;
const maxContextEntries = 24;
const maxStringLength = 512;
const maxContextBytes = 8 * 1024;

function boundedString(value: string): string {
  if (value.length <= maxStringLength) return value;
  return `${value.slice(0, maxStringLength)}...[TRUNCATED]`;
}

function isAbsolutePath(value: string): boolean {
  return isAbsolute(value) || windowsAbsolutePath.test(value);
}

function isSafeNetworkValue(value: string, key: string): boolean {
  if (key === "route") return /^\/api(?:\/|$)[A-Za-z0-9_./:-]*$/u.test(value);
  if (key !== "url") return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

function redactEmbeddedSecrets(value: string): string {
  return value
    .replace(/\/(?:Users|home)\/[^\s"']+/g, "[REDACTED_PATH]")
    .replace(/\b[A-Za-z]:[\\/][^\s"']+/g, "[REDACTED_PATH]")
    .replace(
      /\bauthorization\b\s*[:=]?\s*(?:bearer\s+)?[^\s,;]+/gi,
      "authorization [REDACTED]",
    )
    .replace(/\bbearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(
      /\bapi[_-]?token\b\s*[:=]?\s*[^\s,;]+/gi,
      "apiToken [REDACTED]",
    );
}

function sanitise(
  value: unknown,
  key: string,
  depth: number,
): unknown {
  if (redactedKeys.test(key)) return "[REDACTED]";
  if (depth > maxContextDepth) return "[TRUNCATED]";
  if (typeof value === "string") {
    if (!isSafeNetworkValue(value, key) && isAbsolutePath(value)) {
      return "[REDACTED_PATH]";
    }
    return boundedString(redactEmbeddedSecrets(value));
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, maxContextEntries)
      .map((entry) => sanitise(entry, key, depth + 1));
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: boundedString(redactEmbeddedSecrets(value.message)),
    };
  }
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, maxContextEntries)
        .map(([entryKey, entryValue]) => [
          entryKey,
          sanitise(entryValue, entryKey, depth + 1),
        ]),
    );
  }
  return boundedString(String(value));
}

function boundedContext(
  context: Readonly<Record<string, unknown>>,
): unknown {
  const sanitised = sanitise(context, "context", 0);
  const serialised = JSON.stringify(sanitised);
  if (Buffer.byteLength(serialised) <= maxContextBytes) return sanitised;
  return {
    truncated: true,
    preview: boundedString(serialised),
  };
}

async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
}

class JsonLinesDiagnosticLogger implements DiagnosticLogger {
  private readonly logPath: string;
  private readonly maxBytes: number;
  private readonly maxFiles: number;
  private readonly now: () => Date;
  private readonly service: string;
  private readonly writeStdout: ((line: string) => unknown) | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(options: DiagnosticLoggerOptions) {
    this.logPath = join(options.logsDirectory, "app.log");
    this.maxBytes = options.maxBytes ?? 20 * 1024 * 1024;
    this.maxFiles = Math.max(options.maxFiles ?? 5, 1);
    this.now = options.now ?? (() => new Date());
    this.service = options.service ?? "music-creator-api";
    this.writeStdout =
      options.stdout === false
        ? undefined
        : (options.writeStdout ?? ((line) => process.stdout.write(line)));
  }

  write(input: AppLogInput): Promise<void> {
    const task = this.queue.then(() => this.append(input));
    this.queue = task.catch(() => undefined);
    return task;
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  private async append(input: AppLogInput): Promise<void> {
    const line = `${JSON.stringify({
      schemaVersion: 1,
      timestamp: this.now().toISOString(),
      level: input.level,
      service: this.service,
      pid: process.pid,
      ...("event" in input
        ? { event: input.event }
        : {
            event: "diagnostic.recorded",
            diagnosticId: input.diagnosticId,
            code: input.code,
          }),
      ...(input.jobId ? { jobId: input.jobId } : {}),
      ...(input.requestId ? { requestId: input.requestId } : {}),
      ...(input.context
        ? { context: boundedContext(input.context) }
        : {}),
    })}\n`;
    try {
      this.writeStdout?.(line);
    } catch {
      // File logging remains available if the process output stream is closed.
    }
    await mkdir(dirname(this.logPath), { recursive: true });
    if ((await fileSize(this.logPath)) + Buffer.byteLength(line) > this.maxBytes) {
      await this.rotate();
    }
    await appendFile(this.logPath, line, "utf8");
  }

  private async rotate(): Promise<void> {
    if (this.maxFiles <= 1) {
      await rm(this.logPath, { force: true });
      return;
    }
    await rm(`${this.logPath}.${this.maxFiles - 1}`, { force: true });
    for (let index = this.maxFiles - 2; index >= 1; index -= 1) {
      try {
        await rename(`${this.logPath}.${index}`, `${this.logPath}.${index + 1}`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    try {
      await rename(this.logPath, `${this.logPath}.1`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

export const noopDiagnosticLogger: DiagnosticLogger = {
  async write() {},
  async flush() {},
};

export function createDiagnosticLogger(
  options: DiagnosticLoggerOptions,
): DiagnosticLogger {
  return new JsonLinesDiagnosticLogger(options);
}
