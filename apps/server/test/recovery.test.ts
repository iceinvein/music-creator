import { Database } from "bun:sqlite";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import {
  ConversationRepository,
  JobRepository,
  createDatabase,
  migrateDatabase,
  type AppDatabase,
} from "@music-creator/database";
import { DomainError } from "@music-creator/domain";
import { createDiagnosticId } from "../src/diagnostics/diagnostic-id";
import { createDiagnosticLogger } from "../src/diagnostics/logger";
import { FakeMusicEngine } from "../src/engine/fake-engine";
import { toPublicGenerationError } from "../src/features/generations/error-mapping";
import { JobRunner } from "../src/features/generations/job-runner";
import { recoverInterruptedJobs } from "../src/features/generations/recovery";
import { GenerationService } from "../src/features/generations/service";
import { ManagedPaths } from "../src/features/media/managed-paths";
import { EventNotifier } from "../src/runtime/event-notifier";

const temporaryDirectories: string[] = [];
const databases: Database[] = [];

async function temporaryLogsDirectory() {
  const root = await mkdtemp(join(tmpdir(), "music-creator-recovery-"));
  temporaryDirectories.push(root);
  const logsDirectory = join(root, "logs");
  await mkdir(logsDirectory, { recursive: true });
  return logsDirectory;
}

async function generationContext(failure?: { code: string; message: string }) {
  const root = await mkdtemp(join(tmpdir(), "music-creator-recovery-"));
  temporaryDirectories.push(root);
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  const database: AppDatabase = createDatabase(sqlite);
  migrateDatabase(database);
  const paths = new ManagedPaths(root);
  const engine = new FakeMusicEngine({
    outputDirectory: paths.engineOutputDirectory("fake"),
    pollsBeforeCompletion: 0,
    ...(failure ? { failure } : {}),
  });
  const notifier = new EventNotifier();
  const conversation = new ConversationRepository(database).create({
    title: "Recovery test",
  });
  const service = new GenerationService({ database, engine, notifier });
  const logger = createDiagnosticLogger({
    logsDirectory: join(root, "logs"),
    stdout: false,
  });
  const generationRequest = {
    conversationId: conversation.id,
    prompt: "A private recovery prompt",
    mode: "create" as const,
    composition: "instrumental" as const,
    durationSeconds: 30,
    quality: "draft" as const,
  };
  return {
    root,
    database,
    paths,
    engine,
    notifier,
    service,
    logger,
    generationRequest,
  };
}

function domainFailure(code: string) {
  return new DomainError(code, `Internal ${code} test failure.`, {
    jobId: "018ff95e-0f1f-7ba0-a453-d92a96987d3e",
  });
}

afterEach(async () => {
  for (const database of databases.splice(0)) database.close();
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("generation recovery diagnostics", () => {
  it.each([
    [
      "MODEL_UNAVAILABLE",
      503,
      "Open Models to install or start the local model.",
    ],
    [
      "ENGINE_UNAVAILABLE",
      503,
      "Open Models and restart the local engine, then start a new 30-second generation.",
    ],
    [
      "INSUFFICIENT_MEMORY",
      507,
      "Retry with the recommended smaller model.",
    ],
    ["DISK_FULL", 507, "Free local storage before retrying."],
    ["INVALID_AUDIO", 422, "Choose a supported, playable audio file."],
    [
      "APPLICATION_RESTARTED",
      409,
      "Retry this generation from its saved request.",
    ],
  ])("maps %s to an actionable response", (code, status, action) => {
    expect(toPublicGenerationError(domainFailure(code))).toMatchObject({
      code,
      status,
      action,
      diagnosticId: expect.stringMatching(/^MC-[A-Z0-9]{8}$/),
    });
  });

  it("creates compact diagnostic IDs safe to copy into support notes", () => {
    expect(createDiagnosticId()).toMatch(/^MC-[A-Z0-9]{8}$/);
  });

  it("writes bounded JSON lines without prompts, lyrics, tokens, or user paths", async () => {
    const logsDirectory = await temporaryLogsDirectory();
    const stdout: string[] = [];
    const logger = createDiagnosticLogger({
      logsDirectory,
      now: () => new Date("2026-08-17T04:05:06.000Z"),
      writeStdout: (line) => stdout.push(line),
    });

    await logger.write({
      level: "error",
      diagnosticId: "MC-AB12CD34",
      code: "MODEL_UNAVAILABLE",
      jobId: "018ff95e-0f1f-7ba0-a453-d92a96987d3e",
      context: {
        prompt: "a private song idea",
        lyrics: "private words",
        sourcePath: "/Users/person/Music/private-reference.wav",
        url: "http://127.0.0.1:3001/",
        route: "/api/generations/example",
        apiToken: "secret-token",
        optionalDetail: undefined,
        note: "authorization: Bearer private-token at /Users/person/private.txt",
        safeDetail: "x".repeat(4_000),
      },
    });
    await logger.flush();

    const entry = JSON.parse(
      (await readFile(join(logsDirectory, "app.log"), "utf8")).trim(),
    ) as Record<string, unknown>;
    expect(entry).toMatchObject({
      schemaVersion: 1,
      timestamp: "2026-08-17T04:05:06.000Z",
      level: "error",
      service: "music-creator-api",
      pid: process.pid,
      event: "diagnostic.recorded",
      diagnosticId: "MC-AB12CD34",
      code: "MODEL_UNAVAILABLE",
      jobId: "018ff95e-0f1f-7ba0-a453-d92a96987d3e",
      context: {
        prompt: "[REDACTED]",
        lyrics: "[REDACTED]",
        sourcePath: "[REDACTED_PATH]",
        url: "http://127.0.0.1:3001/",
        route: "/api/generations/example",
        apiToken: "[REDACTED]",
      },
    });
    expect(JSON.stringify(entry)).not.toContain("private");
    expect(JSON.stringify(entry)).not.toContain("optionalDetail");
    expect(JSON.stringify(entry).length).toBeLessThan(2_000);
    expect(stdout).toEqual([`${JSON.stringify(entry)}\n`]);
  });

  it("does not expose unexpected runtime messages in the public error", () => {
    const mapped = toPublicGenerationError(
      new Error("token=private /Users/person/private-stack.ts"),
    );
    expect(mapped).toMatchObject({
      code: "GENERATION_RUNNER_FAILED",
      status: 500,
      message: "The local generation could not be completed.",
      action:
        "Retry the generation. If it fails again, copy the diagnostic details.",
    });
    expect(JSON.stringify(mapped)).not.toContain("private");
  });

  it("rotates the application log and retains only the configured history", async () => {
    const logsDirectory = await temporaryLogsDirectory();
    const logger = createDiagnosticLogger({
      logsDirectory,
      maxBytes: 250,
      maxFiles: 3,
      stdout: false,
    });

    for (let index = 0; index < 8; index += 1) {
      await logger.write({
        level: "error",
        diagnosticId: `MC-ROTATE0${index}`,
        code: "TEST_FAILURE",
        context: { detail: `${index}-${"x".repeat(100)}` },
      });
    }
    await logger.flush();

    expect(await Bun.file(join(logsDirectory, "app.log")).exists()).toBe(true);
    expect(await Bun.file(join(logsDirectory, "app.log.1")).exists()).toBe(true);
    expect(await Bun.file(join(logsDirectory, "app.log.2")).exists()).toBe(true);
    expect(await Bun.file(join(logsDirectory, "app.log.3")).exists()).toBe(false);
  });

  it("persists and logs a restart diagnostic that remains actionable after reload", async () => {
    const context = await generationContext();
    const created = context.service.enqueue(context.generationRequest);
    new JobRepository(context.database).transition(created.job.id, "loading_model");

    expect(
      await recoverInterruptedJobs(
        context.database,
        context.notifier,
        context.logger,
      ),
    ).toBe(1);
    await context.logger.flush();

    const recovered = context.service.get(created.job.id);
    const diagnosticId = recovered.error?.diagnosticId;
    expect(diagnosticId).toMatch(/^MC-[A-Z0-9]{8}$/);
    expect(recovered).toMatchObject({
      status: "failed",
      error: {
        code: "APPLICATION_RESTARTED",
        action: "Retry this generation from its saved request.",
      },
    });
    const log = JSON.parse(
      (await readFile(join(context.root, "logs", "app.log"), "utf8")).trim(),
    ) as Record<string, unknown>;
    expect(log).toMatchObject({
      level: "error",
      code: "APPLICATION_RESTARTED",
      jobId: created.job.id,
      diagnosticId,
    });
    expect(JSON.stringify(log)).not.toContain(context.generationRequest.prompt);
  });

  it("maps and logs a fake worker failure before exposing it to the conversation", async () => {
    const context = await generationContext({
      code: "MODEL_UNAVAILABLE",
      message: "A raw fake-worker message that should not reach the UI.",
    });
    const created = context.service.enqueue(context.generationRequest);
    const runner = new JobRunner({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
      paths: context.paths,
      logger: context.logger,
      engineDiagnostics: () => ({
        state: "failed",
        lastExit: {
          pid: 42,
          exitCode: 137,
          signalCode: "SIGKILL",
          uptimeMs: 234_000,
          resourceUsage: { maxRssBytes: 24_000_000_000 },
        },
      }),
      pollIntervalMs: 0,
    });

    await expect(runner.runNext()).resolves.toBe(true);
    await context.logger.flush();

    const failed = context.service.get(created.job.id);
    const diagnosticId = failed.error?.diagnosticId;
    expect(diagnosticId).toMatch(/^MC-[A-Z0-9]{8}$/);
    expect(failed).toMatchObject({
      status: "failed",
      error: {
        code: "MODEL_UNAVAILABLE",
        message: "The local music model is unavailable.",
        action: "Open Models to install or start the local model.",
      },
    });
    const logText = await readFile(join(context.root, "logs", "app.log"), "utf8");
    const log = logText
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            diagnosticId?: string;
            context: Record<string, unknown>;
          },
      )
      .find((entry) => entry.diagnosticId === diagnosticId);
    expect(logText).toContain(diagnosticId ?? "missing-id");
    expect(log?.context).toMatchObject({
      stage: "generating",
      durationSeconds: 30,
      mode: "create",
      composition: "instrumental",
      quality: "draft",
      engineProcess: {
        state: "failed",
        lastExit: {
          exitCode: 137,
          signalCode: "SIGKILL",
          resourceUsage: { maxRssBytes: 24_000_000_000 },
        },
      },
    });
    expect(logText).not.toContain("raw fake-worker message");
    expect(logText).not.toContain(context.generationRequest.prompt);
  });
});
