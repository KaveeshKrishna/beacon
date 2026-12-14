import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Match Next.js precedence closely enough for migrations: local overrides
// first, then the production file used on a VPS, then the generic default.
// dotenv does not overwrite a variable that is already set, so an explicitly
// exported DATABASE_URL always wins.
config({ path: ".env.local", quiet: true });
config({ path: ".env.production", quiet: true });
config({ quiet: true });

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
  strict: false,
  verbose: true,
});
