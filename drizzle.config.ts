import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Load local dev overrides first, then `.env` (VPS production), then legacy `.env.production`.
config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });
config({ path: ".env.production", quiet: true });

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
