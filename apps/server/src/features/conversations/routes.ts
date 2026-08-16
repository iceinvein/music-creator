import {
  ConversationRepository,
  type AppDatabase,
} from "@music-creator/database";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { createConversationSchema } from "./schemas";

export function createConversationRoutes(database: AppDatabase) {
  const conversations = new ConversationRepository(database);
  return new Hono()
    .get("/", (context) => context.json({ items: conversations.list() }))
    .post(
      "/",
      zValidator("json", createConversationSchema, (result, context) => {
        if (!result.success) {
          return context.json(
            { code: "INVALID_REQUEST" as const, issues: result.error.issues },
            400,
          );
        }
      }),
      (context) => {
        const created = conversations.create(context.req.valid("json"));
        const conversation = conversations.get(created.id);
        if (!conversation) {
          return context.json({ code: "CONVERSATION_NOT_FOUND" as const }, 404);
        }
        return context.json(conversation, 201);
      },
    )
    .get("/:id", (context) => {
      const conversation = conversations.get(context.req.param("id"));
      return conversation
        ? context.json(conversation)
        : context.json({ code: "CONVERSATION_NOT_FOUND" as const }, 404);
    })
    .delete("/:id", (context) => {
      const archived = conversations.archive(context.req.param("id"));
      return archived
        ? context.body(null, 204)
        : context.json({ code: "CONVERSATION_NOT_FOUND" as const }, 404);
    });
}
