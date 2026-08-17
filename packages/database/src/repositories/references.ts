import type { Reference } from "@music-creator/domain";
import { and, eq, isNull } from "drizzle-orm";
import type { AppDatabase } from "../client";
import { references } from "../schema";

export interface CreateReferenceInput {
  originalName: string;
  mimeType: string;
  sha256: string;
  durationSeconds: number;
  originalPath: string;
  normalisedPath: string;
}

export function toReference(
  row: Pick<
    typeof references.$inferSelect,
    "id" | "originalName" | "mimeType" | "durationSeconds" | "createdAt"
  >,
): Reference {
  return {
    id: row.id,
    originalName: row.originalName,
    mimeType: row.mimeType,
    durationSeconds: row.durationSeconds,
    createdAt: row.createdAt,
  };
}

export class ReferenceRepository {
  constructor(private readonly database: AppDatabase) {}

  create(input: CreateReferenceInput) {
    const reference = {
      id: Bun.randomUUIDv7(),
      ...input,
      createdAt: Date.now(),
    };

    this.database.insert(references).values(reference).run();
    return reference;
  }

  get(id: string) {
    return this.database
      .select()
      .from(references)
      .where(and(eq(references.id, id), isNull(references.trashedAt)))
      .get();
  }

  getPublic(id: string): Reference | undefined {
    const row = this.get(id);
    return row ? toReference(row) : undefined;
  }

  findBySha256(sha256: string) {
    return this.database
      .select()
      .from(references)
      .where(
        and(eq(references.sha256, sha256), isNull(references.trashedAt)),
      )
      .get();
  }
}
