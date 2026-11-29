import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// ! CI builds its database from `prisma migrate deploy` alone. A model that only
// ! ever reached a database through `db push` has no table there, so every
// ! mapped table in schema.prisma must be created by some migration.
const __dirname = dirname(fileURLToPath(import.meta.url))
const prismaDir = join(__dirname, "../../prisma")

const schema = readFileSync(join(prismaDir, "schema.prisma"), "utf-8")
const migrationsSql = readdirSync(join(prismaDir, "migrations"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => readFileSync(join(prismaDir, "migrations", d.name, "migration.sql"), "utf-8"))
  .join("\n")

describe("prisma migrations", () => {
  it("create every table mapped in schema.prisma", () => {
    const tables = [...schema.matchAll(/@@map\("([^"]+)"\)/g)].map((m) => m[1]!)
    expect(tables.length).toBeGreaterThan(0)

    const created = new Set(
      [...migrationsSql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"([^"]+)"/g)].map((m) => m[1]!)
    )
    expect(tables.filter((t) => !created.has(t))).toEqual([])
  })

  it("enable pgvector when the schema uses a vector column", () => {
    expect(schema).toMatch(/vector\(\d+\)/)
    expect(migrationsSql).toMatch(/CREATE EXTENSION IF NOT EXISTS (?:"vector"|vector)/)
  })
})
