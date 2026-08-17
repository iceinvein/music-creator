import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { FakeMusicEngine } from "../../engine/fake-engine";

export interface FakeEngineTestControls {
  engine: FakeMusicEngine;
  restart: () => void;
}

const controlSchema = z.object({
  pollsBeforeCompletion: z.number().int().min(0).max(1_000_000).optional(),
  failure: z
    .object({
      code: z.string().trim().min(1).max(100),
      message: z.string().trim().min(1).max(500),
    })
    .nullable()
    .optional(),
});

export function createFakeEngineTestRoutes(controls: FakeEngineTestControls) {
  return new Hono()
    .post(
      "/fake-engine",
      zValidator("json", controlSchema, (result, context) => {
        if (!result.success) {
          return context.json({ code: "INVALID_TEST_CONTROL" as const }, 400);
        }
      }),
      (context) => {
        controls.engine.configure(context.req.valid("json"));
        return context.json(controls.engine.controlState());
      },
    )
    .post("/restart", (context) => {
      setTimeout(controls.restart, 50);
      return context.json({ status: "restarting" as const }, 202);
    });
}
