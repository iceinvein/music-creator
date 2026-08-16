import {
  ConversationRepository,
  JobRepository,
  type AppDatabase,
} from "@music-creator/database";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { EventNotifier } from "../../runtime/event-notifier";

export function createGenerationEventRoutes(
  database: AppDatabase,
  notifier: EventNotifier,
  heartbeatMs = 15_000,
) {
  const conversations = new ConversationRepository(database);
  const jobs = new JobRepository(database);

  return new Hono().get("/conversations/:id/events", (context) => {
    const conversationId = context.req.param("id");
    if (!conversations.get(conversationId)) {
      return context.json({ code: "CONVERSATION_NOT_FOUND" as const }, 404);
    }
    const parsedLastId = Number(
      context.req.header("Last-Event-ID") ?? context.req.query("after") ?? "0",
    );
    let cursor =
      Number.isSafeInteger(parsedLastId) && parsedLastId >= 0 ? parsedLastId : 0;

    return streamSSE(context, async (stream) => {
      let dirty = true;
      let wake: (() => void) | undefined;
      const unsubscribe = notifier.subscribe(conversationId, () => {
        dirty = true;
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });

      try {
        while (!stream.aborted && !stream.closed) {
          if (dirty) {
            dirty = false;
            const pending = jobs.listEventsAfter(conversationId, cursor);
            for (const event of pending) {
              await stream.writeSSE({
                id: String(event.sequence),
                event: event.type,
                data: JSON.stringify(event),
              });
              cursor = event.sequence;
            }
          }
          if (dirty) continue;

          const notified = await Promise.race([
            new Promise<true>((resolve) => {
              wake = () => resolve(true);
            }),
            stream.sleep(heartbeatMs).then(() => false as const),
          ]);
          wake = undefined;
          if (!notified && !stream.aborted && !stream.closed) {
            await stream.writeSSE({
              event: "heartbeat",
              data: JSON.stringify({ serverTime: Date.now() }),
            });
          }
        }
      } finally {
        unsubscribe();
      }
    });
  });
}
