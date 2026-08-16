import type { AppType } from "@music-creator/server/app";
import { hc } from "hono/client";

export const api = hc<AppType>("/");
