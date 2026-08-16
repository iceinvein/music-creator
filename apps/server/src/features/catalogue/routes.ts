import { rm } from "node:fs/promises";
import { TrackRepository, type AppDatabase } from "@music-creator/database";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import type { ManagedPaths } from "../media/managed-paths";
import { trackFiltersSchema, trackPatchSchema } from "./schemas";

export function createCatalogueRoutes(database: AppDatabase, paths: ManagedPaths) {
  const tracks = new TrackRepository(database);
  return new Hono()
    .get(
      "/",
      zValidator("query", trackFiltersSchema, (result, context) => {
        if (!result.success) {
          return context.json(
            { code: "INVALID_FILTERS" as const, issues: result.error.issues },
            400,
          );
        }
      }),
      (context) => context.json(tracks.list(context.req.valid("query"))),
    )
    .get("/:id", (context) => {
      const track = tracks.getDetail(context.req.param("id"));
      return track
        ? context.json(track)
        : context.json({ code: "TRACK_NOT_FOUND" as const }, 404);
    })
    .patch(
      "/:id",
      zValidator("json", trackPatchSchema, (result, context) => {
        if (!result.success) {
          return context.json(
            { code: "INVALID_REQUEST" as const, issues: result.error.issues },
            400,
          );
        }
      }),
      (context) => {
        const track = tracks.update(
          context.req.param("id"),
          context.req.valid("json"),
        );
        return track
          ? context.json(track)
          : context.json({ code: "TRACK_NOT_FOUND" as const }, 404);
      },
    )
    .delete("/:id", (context) => {
      const trashed = tracks.trash(context.req.param("id"));
      return trashed
        ? context.body(null, 204)
        : context.json({ code: "TRACK_NOT_FOUND" as const }, 404);
    })
    .post("/:id/restore", (context) => {
      const track = tracks.restore(context.req.param("id"));
      return track
        ? context.json(track)
        : context.json({ code: "TRACK_NOT_FOUND" as const }, 404);
    })
    .delete("/:id/permanent", async (context) => {
      const trackId = context.req.param("id");
      const track = tracks.get(trackId, true);
      if (!track?.trashedAt) {
        return context.json({ code: "TRACK_NOT_FOUND" as const }, 404);
      }

      await rm(paths.trackDirectory(trackId), { recursive: true, force: true });
      const deleted = tracks.deletePermanently(trackId);
      return deleted
        ? context.body(null, 204)
        : context.json({ code: "TRACK_NOT_FOUND" as const }, 404);
    });
}
