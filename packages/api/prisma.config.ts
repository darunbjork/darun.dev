import { defineConfig } from "prisma/config"
import { migrationDatabaseUrl } from "./src/release/database-url.js"

// The Prisma CLI (generate, migrate) reads this file; the running app does not —
// it connects with DATABASE_URL in src/plugins/prisma.plugin.ts.
// ! migrate uses MIGRATION_DATABASE_URL when set, else DATABASE_URL; in production
// ! MIGRATION_DATABASE_URL is required (see src/release/database-url.ts).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url:
      migrationDatabaseUrl(process.env) ??
      "postgresql://placeholder:placeholder@localhost:5432/placeholder",
  },
})
