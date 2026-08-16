import { z } from "zod";

const queryBooleanSchema = z.union([
  z.boolean(),
  z.enum(["true", "false"]).transform((value) => value === "true"),
]);

export const trackFiltersSchema = z
  .object({
    search: z.string().trim().max(200).optional(),
    sort: z
      .enum(["newest", "oldest", "title", "duration", "recently_played"])
      .default("newest"),
    favourite: queryBooleanSchema.optional(),
    genre: z.string().trim().max(100).optional(),
    tag: z.string().trim().max(100).optional(),
    composition: z.enum(["instrumental", "song"]).optional(),
    mode: z.enum(["create", "inspired", "remix"]).optional(),
    referenceId: z.string().uuid().optional(),
    minDuration: z.coerce.number().min(10).max(600).optional(),
    maxDuration: z.coerce.number().min(10).max(600).optional(),
    createdAfter: z.coerce.number().int().nonnegative().optional(),
    createdBefore: z.coerce.number().int().nonnegative().optional(),
    trashed: queryBooleanSchema.default(false),
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine(
    ({ minDuration, maxDuration }) =>
      minDuration === undefined ||
      maxDuration === undefined ||
      minDuration <= maxDuration,
    {
      path: ["maxDuration"],
      message: "Maximum duration must be greater than minimum duration.",
    },
  );

export const trackPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    isFavourite: z.boolean().optional(),
    tags: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "At least one editable field is required.",
  });
