import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import {
  ConversationRepository,
  JobRepository,
  createDatabase,
  migrateDatabase,
} from "@music-creator/database";
import { createApp } from "../src/app";
import { FakeMusicEngine } from "../src/engine/fake-engine";
import type { MusicEngine } from "../src/engine/music-engine";
import { GenerationService } from "../src/features/generations/service";
import { JobRunner } from "../src/features/generations/job-runner";
import { recoverInterruptedJobs } from "../src/features/generations/recovery";
import { ManagedPaths } from "../src/features/media/managed-paths";
import { EventNotifier } from "../src/runtime/event-notifier";

const databases: Database[] = [];
const temporaryDirectories: string[] = [];

function testContext() {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  const database = createDatabase(sqlite);
  migrateDatabase(database);
  const root = mkdtempSync(join(tmpdir(), "music-creator-generations-"));
  temporaryDirectories.push(root);
  const paths = new ManagedPaths(root);
  const engine = new FakeMusicEngine({
    outputDirectory: paths.engineOutputDirectory("fake"),
    pollsBeforeCompletion: 1,
  });
  const notifier = new EventNotifier();
  const conversation = new ConversationRepository(database).create({
    title: "Night drive",
  });
  return { database, paths, engine, notifier, conversation };
}

function request(conversationId: string) {
  return {
    conversationId,
    prompt: "Nocturnal UK garage with clipped drums",
    mode: "create" as const,
    composition: "instrumental" as const,
    durationSeconds: 30,
    quality: "draft" as const,
  };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("generation API", () => {
  it("transactionally creates messages, a queued job, and two events", async () => {
    const context = testContext();
    const app = createApp({
      database: context.database,
      paths: context.paths,
      engine: context.engine,
      eventNotifier: context.notifier,
    });

    const response = await app.request("/api/generations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request(context.conversation.id)),
    });

    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({
      job: { status: "queued" },
      assistantMessage: { status: "streaming" },
    });
    const jobs = new JobRepository(context.database);
    expect(jobs.countByStatus("queued")).toBe(1);
    expect(
      jobs
        .listEventsAfter(context.conversation.id, 0)
        .map(({ sequence, type }) => ({ sequence, type })),
    ).toEqual([
      { sequence: 1, type: "message.created" },
      { sequence: 2, type: "job.queued" },
    ]);
  });

  it("runs one queued job through planning, generation, and completion", async () => {
    const context = testContext();
    const service = new GenerationService({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
    });
    const created = service.enqueue(request(context.conversation.id));
    const runner = new JobRunner({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
      paths: context.paths,
      pollIntervalMs: 0,
    });

    await expect(runner.runNext()).resolves.toBe(true);
    expect(service.get(created.job.id)).toMatchObject({
      status: "completed",
      stage: "completed",
    });
    expect(
      new JobRepository(context.database)
        .listEventsAfter(context.conversation.id, 0)
        .map(({ type }) => type),
    ).toEqual([
      "message.created",
      "job.queued",
      "job.stage_changed",
      "job.stage_changed",
      "job.plan_ready",
      "job.stage_changed",
      "job.progress",
      "job.stage_changed",
      "job.stage_changed",
      "job.completed",
    ]);
  });

  it("wakes the background runner immediately when work is enqueued", async () => {
    const context = testContext();
    const service = new GenerationService({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
    });
    let completed: (() => void) | undefined;
    const completion = new Promise<void>((resolve) => {
      completed = resolve;
    });
    const runner = new JobRunner({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
      paths: context.paths,
      pollIntervalMs: 0,
      idleIntervalMs: 60_000,
      completionHandler: async () => completed?.(),
    });
    runner.start();
    const created = service.enqueue(request(context.conversation.id));

    await Promise.race([
      completion,
      Bun.sleep(1_000).then(() => {
        throw new Error("The job runner did not wake for queued work.");
      }),
    ]);
    await runner.stop();

    expect(service.get(created.job.id)).toMatchObject({ status: "completed" });
  });

  it("cancels queued work immediately and retries it as a linked attempt", async () => {
    const context = testContext();
    const app = createApp({
      database: context.database,
      paths: context.paths,
      engine: context.engine,
      eventNotifier: context.notifier,
    });
    const createdResponse = await app.request("/api/generations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request(context.conversation.id)),
    });
    const created = (await createdResponse.json()) as { job: { id: string } };

    const cancelled = await app.request(
      `/api/generations/${created.job.id}/cancel`,
      { method: "POST" },
    );
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toMatchObject({ status: "cancelled" });

    const retried = await app.request(
      `/api/generations/${created.job.id}/retry`,
      { method: "POST" },
    );
    expect(retried.status).toBe(202);
    expect(await retried.json()).toMatchObject({
      job: { status: "queued", attemptOfJobId: created.job.id },
      assistantMessage: { status: "streaming" },
    });
  });

  it("rejects saved retries longer than one minute", async () => {
    const context = testContext();
    const app = createApp({
      database: context.database,
      paths: context.paths,
      engine: context.engine,
      eventNotifier: context.notifier,
    });
    const createdResponse = await app.request("/api/generations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...request(context.conversation.id),
        durationSeconds: 300,
      }),
    });
    const created = (await createdResponse.json()) as { job: { id: string } };
    await app.request(`/api/generations/${created.job.id}/cancel`, {
      method: "POST",
    });

    const retried = await app.request(
      `/api/generations/${created.job.id}/retry`,
      { method: "POST" },
    );

    expect(retried.status).toBe(409);
    expect(await retried.json()).toMatchObject({
      code: "RETRY_DURATION_UNSAFE",
      message: "This saved generation is too long to retry automatically.",
      action: "Start a new 30-second generation from the composer instead.",
    });
    expect(new JobRepository(context.database).countByStatus("queued")).toBe(0);
  });

  it("starts the local engine before claiming safe queued work", async () => {
    const context = testContext();
    let firstHealthCheck = true;
    let startCalls = 0;
    let activityCalls = 0;
    let activityActive = false;
    const engine: MusicEngine = {
      capabilities: (signal) => context.engine.capabilities(signal),
      health: (signal) => {
        if (firstHealthCheck) {
          firstHealthCheck = false;
          return Promise.resolve({ status: "unavailable" });
        }
        return context.engine.health(signal);
      },
      plan: (generation, signal) => context.engine.plan(generation, signal),
      generate: (generation, plan, signal) =>
        context.engine.generate(generation, plan, signal),
      status: (engineJobId, signal) =>
        context.engine.status(engineJobId, signal),
      analyse: (analysis, signal) => context.engine.analyse(analysis, signal),
      analysisStatus: (engineJobId, signal) =>
        context.engine.analysisStatus(engineJobId, signal),
      cancel: (engineJobId) => context.engine.cancel(engineJobId),
    };
    const service = new GenerationService({
      database: context.database,
      engine,
      notifier: context.notifier,
    });
    const created = service.enqueue(request(context.conversation.id));
    const runner = new JobRunner({
      database: context.database,
      engine,
      notifier: context.notifier,
      paths: context.paths,
      pollIntervalMs: 0,
      ensureEngineReady: async () => {
        expect(activityActive).toBe(true);
        startCalls += 1;
        return { status: "ready", modelId: "test-model" };
      },
      engineActivity: async (operation) => {
        activityCalls += 1;
        activityActive = true;
        try {
          return await operation();
        } finally {
          activityActive = false;
        }
      },
    });

    await expect(runner.runNext()).resolves.toBe(true);

    expect(startCalls).toBe(1);
    expect(activityCalls).toBe(1);
    expect(activityActive).toBe(false);
    expect(service.get(created.job.id)).toMatchObject({ status: "completed" });
  });

  it("fails an already queued unsafe retry before starting the engine", async () => {
    const context = testContext();
    const service = new GenerationService({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
    });
    const longRequest = {
      ...request(context.conversation.id),
      durationSeconds: 300,
    };
    const original = service.enqueue(longRequest);
    await service.cancel(original.job.id);
    const queued = new JobRepository(context.database).enqueue(longRequest, {
      attemptOfJobId: original.job.id,
      includeUserMessage: false,
    });
    let startCalls = 0;
    const runner = new JobRunner({
      database: context.database,
      engine: {
        capabilities: (signal) => context.engine.capabilities(signal),
        health: async () => ({ status: "unavailable" }),
        plan: (generation, signal) => context.engine.plan(generation, signal),
        generate: (generation, plan, signal) =>
          context.engine.generate(generation, plan, signal),
        status: (engineJobId, signal) =>
          context.engine.status(engineJobId, signal),
        analyse: (analysis, signal) => context.engine.analyse(analysis, signal),
        analysisStatus: (engineJobId, signal) =>
          context.engine.analysisStatus(engineJobId, signal),
        cancel: (engineJobId) => context.engine.cancel(engineJobId),
      },
      notifier: context.notifier,
      paths: context.paths,
      ensureEngineReady: async () => {
        startCalls += 1;
        return { status: "ready" };
      },
    });

    await expect(runner.runNext()).resolves.toBe(true);

    expect(startCalls).toBe(0);
    expect(service.get(queued.job.id)).toMatchObject({
      status: "failed",
      error: { code: "RETRY_DURATION_UNSAFE" },
    });
  });

  it("suppresses completion when a running engine cannot cancel", async () => {
    const context = testContext();
    let statusStarted: (() => void) | undefined;
    let releaseStatus: (() => void) | undefined;
    const statusReached = new Promise<void>((resolve) => {
      statusStarted = resolve;
    });
    const statusGate = new Promise<void>((resolve) => {
      releaseStatus = resolve;
    });
    const engine: MusicEngine = {
      capabilities: (signal) => context.engine.capabilities(signal),
      health: (signal) => context.engine.health(signal),
      plan: (generation, signal) => context.engine.plan(generation, signal),
      generate: (generation, plan, signal) =>
        context.engine.generate(generation, plan, signal),
      async status(engineJobId, signal) {
        statusStarted?.();
        await statusGate;
        return context.engine.status(engineJobId, signal);
      },
      analyse: (analysis, signal) => context.engine.analyse(analysis, signal),
      analysisStatus: (engineJobId, signal) =>
        context.engine.analysisStatus(engineJobId, signal),
      cancel: async () => "unsupported",
    };
    const service = new GenerationService({
      database: context.database,
      engine,
      notifier: context.notifier,
    });
    const created = service.enqueue(request(context.conversation.id));
    const runner = new JobRunner({
      database: context.database,
      engine,
      notifier: context.notifier,
      paths: context.paths,
      pollIntervalMs: 0,
    });

    const running = runner.runNext();
    await statusReached;
    await expect(service.cancel(created.job.id)).resolves.toMatchObject({
      status: "generating",
      cancelRequestedAt: expect.any(Number),
    });
    releaseStatus?.();
    await running;

    expect(service.get(created.job.id)).toMatchObject({ status: "cancelled" });
    expect(
      new JobRepository(context.database)
        .listEventsAfter(context.conversation.id, 0)
        .some(({ type }) => type === "job.completed"),
    ).toBe(false);
  });

  it("fails interrupted active jobs on restart while preserving queued jobs", async () => {
    const context = testContext();
    const service = new GenerationService({
      database: context.database,
      engine: context.engine,
      notifier: context.notifier,
    });
    const interrupted = service.enqueue(request(context.conversation.id));
    const queued = service.enqueue({
      ...request(context.conversation.id),
      prompt: "Leave this attempt queued",
    });
    new JobRepository(context.database).transition(
      interrupted.job.id,
      "loading_model",
    );

    expect(
      await recoverInterruptedJobs(context.database, context.notifier),
    ).toBe(1);
    expect(service.get(interrupted.job.id)).toMatchObject({
      status: "failed",
      error: { code: "APPLICATION_RESTARTED" },
    });
    expect(service.get(queued.job.id)).toMatchObject({ status: "queued" });
  });
});
