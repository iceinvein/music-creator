import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../client";
import { modelInstallations } from "../schema";

export type ModelInstallStatus =
  | "pending"
  | "installing"
  | "ready"
  | "failed";

export interface ModelInstallProgressRecord {
  sequence: number;
  stage: string;
  message: string;
  createdAt: number;
}

export interface BeginModelInstallationInput {
  engineId: string;
  modelId: string;
  manifest: Readonly<Record<string, unknown>>;
  localPath: string;
}

function storedManifest(
  manifest: Readonly<Record<string, unknown>>,
  progress: readonly ModelInstallProgressRecord[] = [],
) {
  return JSON.stringify({ ...manifest, progress });
}

export class ModelInstallationRepository {
  constructor(private readonly database: AppDatabase) {}

  get(engineId: string, modelId: string) {
    return this.database
      .select()
      .from(modelInstallations)
      .where(
        and(
          eq(modelInstallations.engineId, engineId),
          eq(modelInstallations.modelId, modelId),
        ),
      )
      .get();
  }

  latest(engineId: string) {
    return this.database
      .select()
      .from(modelInstallations)
      .where(eq(modelInstallations.engineId, engineId))
      .orderBy(desc(modelInstallations.updatedAt))
      .get();
  }

  begin(input: BeginModelInstallationInput) {
    const now = Date.now();
    const existing = this.get(input.engineId, input.modelId);
    const values = {
      engineId: input.engineId,
      modelId: input.modelId,
      manifestJson: storedManifest(input.manifest),
      installStatus: "installing" as const,
      localPath: input.localPath,
      bytesOnDisk: 0,
      updatedAt: now,
    };

    if (existing) {
      this.database
        .update(modelInstallations)
        .set(values)
        .where(eq(modelInstallations.id, existing.id))
        .run();
      return this.get(input.engineId, input.modelId);
    }

    this.database
      .insert(modelInstallations)
      .values({ id: Bun.randomUUIDv7(), ...values, createdAt: now })
      .run();
    return this.get(input.engineId, input.modelId);
  }

  recordProgress(
    engineId: string,
    modelId: string,
    progress: ModelInstallProgressRecord,
  ) {
    const installation = this.get(engineId, modelId);
    if (!installation) return;

    let manifest: Record<string, unknown> = {};
    let existingProgress: ModelInstallProgressRecord[] = [];
    try {
      const parsed = JSON.parse(installation.manifestJson) as Record<
        string,
        unknown
      >;
      manifest = parsed;
      if (Array.isArray(parsed.progress)) {
        existingProgress = parsed.progress as ModelInstallProgressRecord[];
      }
    } catch {
      manifest = {};
    }

    this.database
      .update(modelInstallations)
      .set({
        manifestJson: JSON.stringify({
          ...manifest,
          progress: [...existingProgress, progress].slice(-200),
        }),
        updatedAt: Date.now(),
      })
      .where(eq(modelInstallations.id, installation.id))
      .run();
  }

  markReady(engineId: string, modelId: string, bytesOnDisk: number) {
    this.mark(engineId, modelId, "ready", bytesOnDisk);
  }

  markFailed(engineId: string, modelId: string) {
    this.mark(engineId, modelId, "failed");
  }

  recordHealthCheck(engineId: string, modelId: string) {
    this.database
      .update(modelInstallations)
      .set({ lastHealthCheckAt: Date.now(), updatedAt: Date.now() })
      .where(
        and(
          eq(modelInstallations.engineId, engineId),
          eq(modelInstallations.modelId, modelId),
        ),
      )
      .run();
  }

  recordBenchmark(
    engineId: string,
    modelId: string,
    benchmark: Readonly<Record<string, unknown>>,
  ) {
    this.database
      .update(modelInstallations)
      .set({
        benchmarkJson: JSON.stringify(benchmark),
        updatedAt: Date.now(),
      })
      .where(
        and(
          eq(modelInstallations.engineId, engineId),
          eq(modelInstallations.modelId, modelId),
        ),
      )
      .run();
  }

  private mark(
    engineId: string,
    modelId: string,
    installStatus: ModelInstallStatus,
    bytesOnDisk?: number,
  ) {
    this.database
      .update(modelInstallations)
      .set({
        installStatus,
        ...(bytesOnDisk === undefined ? {} : { bytesOnDisk }),
        updatedAt: Date.now(),
      })
      .where(
        and(
          eq(modelInstallations.engineId, engineId),
          eq(modelInstallations.modelId, modelId),
        ),
      )
      .run();
  }
}
