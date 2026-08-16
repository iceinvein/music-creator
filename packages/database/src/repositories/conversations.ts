import type { Conversation, Message, Track } from "@music-creator/domain";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { AppDatabase } from "../client";
import { conversations, generationJobs, messages, tracks } from "../schema";
import { toTrack } from "./tracks";

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

function toMessage(row: typeof messages.$inferSelect): Message {
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role,
    content: row.content,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class ConversationRepository {
  constructor(private readonly database: AppDatabase) {}

  create(input: { title: string }): ConversationSummary {
    const now = Date.now();
    const conversation = {
      id: Bun.randomUUIDv7(),
      title: input.title.trim(),
      createdAt: now,
      updatedAt: now,
    };

    this.database.insert(conversations).values(conversation).run();
    return conversation;
  }

  list(): ConversationSummary[] {
    return this.database
      .select({
        id: conversations.id,
        title: conversations.title,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
      })
      .from(conversations)
      .where(isNull(conversations.archivedAt))
      .orderBy(desc(conversations.updatedAt))
      .all();
  }

  get(id: string): Conversation | undefined {
    const conversation = this.database
      .select()
      .from(conversations)
      .where(
        and(eq(conversations.id, id), isNull(conversations.archivedAt)),
      )
      .get();

    if (!conversation) {
      return undefined;
    }

    const conversationMessages = this.database
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(messages.createdAt)
      .all()
      .map(toMessage);

    const conversationTracks: Track[] = this.database
      .select({ track: tracks })
      .from(tracks)
      .innerJoin(
        generationJobs,
        eq(tracks.jobId, generationJobs.id),
      )
      .where(
        and(
          eq(generationJobs.conversationId, id),
          isNull(tracks.trashedAt),
        ),
      )
      .orderBy(tracks.createdAt)
      .all()
      .map(({ track }) => toTrack(track));

    return {
      id: conversation.id,
      title: conversation.title,
      messages: conversationMessages,
      tracks: conversationTracks,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
    };
  }

  archive(id: string): boolean {
    const archived = this.database
      .update(conversations)
      .set({ archivedAt: Date.now(), updatedAt: Date.now() })
      .where(and(eq(conversations.id, id), isNull(conversations.archivedAt)))
      .returning({ id: conversations.id })
      .get();

    return archived !== undefined;
  }
}
