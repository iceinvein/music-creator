import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./packages/database/src/schema.ts",
  out: "./packages/database/drizzle",
  dialect: "sqlite",
  dbCredentials: {
    url: "./data/music-creator.db",
  },
});
