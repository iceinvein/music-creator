import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import {
  AceStepEngine,
  type EngineFetch,
} from "../src/engine/ace-step-client";
import { FakeMusicEngine } from "../src/engine/fake-engine";
import type { EngineCompositionPlan } from "../src/engine/music-engine";

const temporaryDirectories: string[] = [];

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "music-creator-engine-"));
  temporaryDirectories.push(directory);
  return directory;
}

function wrapper(data: unknown, overrides: Record<string, unknown> = {}) {
  return {
    data,
    code: 200,
    error: null,
    timestamp: 1_785_000_000_000,
    extra: null,
    ...overrides,
  };
}

function captureJsonFetch(
  calls: Array<{ path: string; body: unknown }>,
  responseBody: unknown,
): EngineFetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const body =
      init?.body instanceof FormData
        ? Object.fromEntries(
            Array.from(init.body.entries(), ([key, value]) => [
              key,
              typeof value === "string"
                ? value
                : {
                    name: (value as unknown as File).name,
                    size: (value as unknown as File).size,
                  },
            ]),
          )
        : init?.body
          ? JSON.parse(String(init.body))
          : undefined;
    calls.push({
      path: url.pathname,
      body,
    });
    return Response.json(responseBody);
  };
}

const planFixture: EngineCompositionPlan = {
  caption: "Nocturnal UK garage, clipped drums, hazy pads",
  bpm: 132,
  key: "F minor",
  timeSignature: "4",
  durationSeconds: 300,
  summary: "132 BPM in F minor with clipped drums and a five-minute arc.",
};

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("AceStepEngine", () => {
  it("reports local models, health, and native capabilities", async () => {
    const calls: string[] = [];
    const responses = {
      "/v1/models": {
        object: "list",
        data: [
          {
            id: "acestep/acestep-v15-turbo",
            name: "ACE-Step acestep-v15-turbo",
          },
          { id: "acestep/acestep-v15-base" },
        ],
      },
      "/v1/stats": wrapper({ queue_size: 0 }),
      "/health": wrapper({
        status: "ok",
        device: "mps",
        model_id: "acestep-v15-turbo",
      }),
    } as const;
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory: temporaryDirectory(),
      fetch: async (input) => {
        const path = new URL(String(input)).pathname as keyof typeof responses;
        calls.push(path);
        return Response.json(responses[path]);
      },
    });

    await expect(engine.capabilities()).resolves.toMatchObject({
      modes: ["create", "inspired", "remix"],
      minDurationSeconds: 10,
      maxDurationSeconds: 600,
      models: [
        {
          id: "acestep-v15-turbo",
          name: "ACE-Step acestep-v15-turbo",
        },
        {
          id: "acestep-v15-base",
          name: "acestep/acestep-v15-base",
        },
      ],
      cancellation: "unsupported",
    });
    await expect(engine.health()).resolves.toEqual({
      status: "ready",
      device: "mps",
      modelId: "acestep-v15-turbo",
    });
    expect(calls).toEqual(["/v1/models", "/v1/stats", "/health"]);
  });

  it("does not report ready while the selected model or planner is lazy-loading", async () => {
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory: temporaryDirectory(),
      fetch: async () =>
        Response.json(
          wrapper({
            status: "ok",
            models_initialized: false,
            llm_initialized: false,
            loaded_model: "acestep-v15-turbo",
            loaded_lm_model: null,
          }),
        ),
    });

    await expect(engine.health()).resolves.toEqual({
      status: "starting",
      modelId: "acestep-v15-turbo",
      message: "ACE-Step is loading the selected model and planner.",
    });
  });

  it("uses the local formatting endpoint for the composition plan", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory: temporaryDirectory(),
      fetch: captureJsonFetch(
        calls,
        wrapper({
          caption: "Nocturnal UK garage, clipped drums, hazy pads",
          lyrics: "[Instrumental]",
          bpm: 132,
          key_scale: "F minor",
          time_signature: "4",
          duration: 300,
          vocal_language: "en",
        }),
      ),
    });

    const plan = await engine.plan({
      mode: "create",
      prompt: "Nocturnal UK garage",
      composition: "instrumental",
      durationSeconds: 300,
      quality: "high",
    });

    expect(calls[0]).toMatchObject({
      path: "/format_input",
      body: {
        prompt: "Nocturnal UK garage",
        lyrics: "[Instrumental]",
      },
    });
    expect(JSON.parse(String((calls[0]?.body as { param_obj: string }).param_obj)))
      .toMatchObject({ duration: 300 });
    expect(plan).toMatchObject({
      bpm: 132,
      key: "F minor",
      durationSeconds: 300,
    });
  });

  it("uploads Inspired By audio for global reference conditioning", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const outputDirectory = temporaryDirectory();
    const referencePath = join(outputDirectory, "reference.wav");
    await Bun.write(referencePath, "reference");
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory,
      fetch: captureJsonFetch(
        calls,
        wrapper({ task_id: "engine-1", status: "queued", queue_position: 1 }),
      ),
    });

    await engine.generate(
      {
        mode: "inspired",
        prompt: "Warm tape soul",
        composition: "instrumental",
        durationSeconds: 300,
        quality: "high",
        referencePath,
      },
      planFixture,
    );

    expect(calls[0]).toMatchObject({
      path: "/release_task",
      body: {
        prompt: "Warm tape soul",
        lyrics: "[Instrumental]",
        task_type: "text2music",
        reference_audio: { name: "reference.wav", size: 9 },
        audio_duration: "300",
        audio_format: "wav",
        thinking: "true",
        lm_backend: "pt",
      },
    });
  });

  it("uploads Remix audio for cover conditioning", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const outputDirectory = temporaryDirectory();
    const sourcePath = join(outputDirectory, "source.wav");
    await Bun.write(sourcePath, "source");
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory,
      fetch: captureJsonFetch(
        calls,
        wrapper({ task_id: "engine-2", status: "queued", queue_position: 1 }),
      ),
    });

    await engine.generate(
      {
        mode: "remix",
        prompt: "Rework this source as a jazz trio",
        composition: "song",
        durationSeconds: 180,
        quality: "high",
        sourcePath,
        sourceInfluence: 0.65,
        lyrics: "[Verse]\nNew words for a new arrangement",
      },
      { ...planFixture, durationSeconds: 180 },
    );

    expect(calls[0]).toMatchObject({
      body: {
        task_type: "cover",
        src_audio: { name: "source.wav", size: 6 },
        audio_cover_strength: "0.65",
        audio_duration: "180",
        thinking: "false",
      },
    });
  });

  it("submits source audio for local full analysis", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const outputDirectory = temporaryDirectory();
    const sourcePath = join(outputDirectory, "attached.wav");
    await Bun.write(sourcePath, "source audio");
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory,
      fetch: captureJsonFetch(
        calls,
        wrapper({ task_id: "analysis-1", status: "queued" }),
      ),
    });

    await expect(
      engine.analyse({ sourcePath, modelId: "acestep-v15-turbo" }),
    ).resolves.toEqual({ engineJobId: "analysis-1" });
    expect(calls[0]).toEqual({
      path: "/release_task",
      body: {
        full_analysis_only: "true",
        lm_backend: "pt",
        model: "acestep-v15-turbo",
        src_audio: { name: "attached.wav", size: 12 },
      },
    });
  });

  it("maps completed full analysis without retaining audio codes", async () => {
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory: temporaryDirectory(),
      fetch: async () =>
        Response.json(
          wrapper([
            {
              task_id: "analysis-2",
              status: 1,
              result: JSON.stringify([
                {
                  status_message: "Full Hardware Analysis Success",
                  prompt: "Warm downtempo electronica with hazy synth layers",
                  genre: ["Electronic", "Downtempo"],
                  bpm: "118",
                  keyscale: "A minor",
                  timesignature: "4",
                  duration: 31.2,
                  lyrics: "",
                  language: "unknown",
                  audio_codes: "<|audio_code_123|>",
                },
              ]),
            },
          ]),
        ),
    });

    await expect(engine.analysisStatus("analysis-2")).resolves.toEqual({
      state: "completed",
      result: {
        caption: "Warm downtempo electronica with hazy synth layers",
        genres: ["Electronic", "Downtempo"],
        durationSeconds: 31.2,
        bpm: 118,
        key: "A minor",
        timeSignature: "4",
      },
    });
  });

  it("preserves written lyrics and uses planned automatic lyrics", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory: temporaryDirectory(),
      fetch: captureJsonFetch(
        calls,
        wrapper({ task_id: "engine-lyrics", status: "queued" }),
      ),
    });
    const request = {
      mode: "create" as const,
      prompt: "Dream pop",
      composition: "song" as const,
      durationSeconds: 120,
      quality: "balanced" as const,
    };

    await engine.generate(
      {
        ...request,
        lyricsMode: "written",
        lyrics: "[Verse]\nWritten by the user",
      },
      planFixture,
    );
    await engine.generate(
      { ...request, lyricsMode: "automatic" },
      { ...planFixture, lyrics: "[Verse]\nWritten by the local planner" },
    );

    expect(calls.map(({ body }) => body)).toEqual([
      expect.objectContaining({ lyrics: "[Verse]\nWritten by the user" }),
      expect.objectContaining({
        lyrics: "[Verse]\nWritten by the local planner",
      }),
    ]);
  });

  it("maps running, completed, and failed query statuses", async () => {
    const outputDirectory = temporaryDirectory();
    const outputPath = join(outputDirectory, "result.wav");
    const responses = [
      wrapper([{ task_id: "engine-3", status: 0, progress: 0.4 }]),
      wrapper([
        {
          task_id: "engine-3",
          status: 1,
          result: JSON.stringify([
            {
              file: `/v1/audio?path=${encodeURIComponent(outputPath)}`,
              metas: { bpm: 120, duration: 60 },
            },
          ]),
        },
      ]),
      wrapper([
        {
          task_id: "engine-3",
          status: 2,
          error: "Generation ran out of memory",
        },
      ]),
    ];
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory,
      fetch: async () => Response.json(responses.shift()),
    });

    await expect(engine.status("engine-3")).resolves.toEqual({
      state: "generating",
      progress: 0.4,
    });
    await expect(engine.status("engine-3")).resolves.toEqual({
      state: "completed",
      outputPath,
      metadata: { bpm: 120, duration: 60 },
    });
    await expect(engine.status("engine-3")).resolves.toEqual({
      state: "failed",
      code: "ENGINE_GENERATION_FAILED",
      message: "Generation ran out of memory",
    });
  });

  it("rejects output paths outside the configured engine directory", async () => {
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory: temporaryDirectory(),
      fetch: async () =>
        Response.json(
          wrapper([
            {
              task_id: "engine-4",
              status: 1,
              result: JSON.stringify([{ file: "/tmp/outside.wav", metas: {} }]),
            },
          ]),
        ),
    });

    await expect(engine.status("engine-4")).rejects.toMatchObject({
      code: "ENGINE_OUTPUT_PATH_INVALID",
    });
  });

  it("rejects upstream errors and malformed wrappers", async () => {
    const responses = [
      new Response(JSON.stringify({ error: "Model unavailable" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
      { not: "an ACE-Step response" },
    ];
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory: temporaryDirectory(),
      fetch: async () => {
        const response = responses.shift();
        return response instanceof Response ? response : Response.json(response);
      },
    });

    await expect(engine.capabilities()).rejects.toMatchObject({
      code: "ENGINE_API_ERROR",
    });
    await expect(engine.health()).resolves.toMatchObject({
      status: "unavailable",
    });
  });

  it("keeps FastAPI error details diagnostic-only", async () => {
    const engine = new AceStepEngine({
      baseUrl: "http://127.0.0.1:8001",
      outputDirectory: temporaryDirectory(),
      fetch: async () =>
        Response.json(
          { detail: "Reference audio could not be decoded." },
          { status: 400 },
        ),
    });

    await expect(
      engine.generate(
        {
          mode: "inspired",
          prompt: "Warm tape soul",
          composition: "instrumental",
          durationSeconds: 10,
          quality: "balanced",
          referencePath: "/managed/reference.wav",
        },
        { ...planFixture, durationSeconds: 10 },
      ),
    ).rejects.toMatchObject({
      code: "ENGINE_API_ERROR",
      publicMessage: "ACE-Step rejected the request.",
      details: {
        status: 400,
        upstreamMessage: "Reference audio could not be decoded.",
      },
    });
  });
});

describe("FakeMusicEngine", () => {
  it("advances deterministically and writes a valid WAV fixture", async () => {
    const outputDirectory = temporaryDirectory();
    const engine = new FakeMusicEngine({ outputDirectory });
    const request = {
      mode: "create" as const,
      prompt: "Soft ambient piano",
      composition: "instrumental" as const,
      durationSeconds: 30,
      quality: "draft" as const,
    };
    const plan = await engine.plan(request);
    const { engineJobId } = await engine.generate(request, plan);

    await expect(engine.status(engineJobId)).resolves.toMatchObject({
      state: "generating",
    });
    const completed = await engine.status(engineJobId);
    expect(completed).toMatchObject({ state: "completed" });
    if (completed.state !== "completed") throw new Error("Expected completion");
    expect(await Bun.file(completed.outputPath).exists()).toBe(true);
    expect((await Bun.file(completed.outputPath).arrayBuffer()).byteLength).toBe(
      16_044,
    );
  });
});
