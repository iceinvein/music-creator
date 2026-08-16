import { Hono } from "hono";

export const healthRoutes = new Hono().get("/", (context) =>
  context.json({
    status: "ok" as const,
    version: "0.1.0",
    database: "pending" as const,
    engine: "not_configured" as const,
  }),
);
