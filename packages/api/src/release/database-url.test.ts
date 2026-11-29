import { afterEach, describe, expect, it, vi } from "vitest"
import { join } from "node:path"
import { migrationDatabaseUrl } from "./database-url.js"

const SESSION = "postgresql://u:p@aws-0-eu.pooler.supabase.com:5432/postgres"
const TRANSACTION = "postgresql://u:p@aws-0-eu.pooler.supabase.com:6543/postgres"
const LOCAL = "postgresql://u:p@localhost:5434/darundev"

describe("migrationDatabaseUrl", () => {
  it("uses MIGRATION_DATABASE_URL when it is set", () => {
    expect(migrationDatabaseUrl({ MIGRATION_DATABASE_URL: SESSION, DATABASE_URL: TRANSACTION })).toBe(SESSION)
    expect(
      migrationDatabaseUrl({ NODE_ENV: "production", MIGRATION_DATABASE_URL: SESSION, DATABASE_URL: TRANSACTION })
    ).toBe(SESSION)
  })

  it("falls back to DATABASE_URL outside production", () => {
    expect(migrationDatabaseUrl({ DATABASE_URL: LOCAL })).toBe(LOCAL)
    expect(migrationDatabaseUrl({ NODE_ENV: "test", MIGRATION_DATABASE_URL: "  ", DATABASE_URL: LOCAL })).toBe(LOCAL)
    expect(migrationDatabaseUrl({})).toBeUndefined()
  })

  it("refuses to fall back in production, naming the secret and never echoing a URL", () => {
    const run = () => migrationDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: TRANSACTION })
    expect(run).toThrow(/MIGRATION_DATABASE_URL is not set/)
    expect(run).toThrow(/5432/)
    expect(() => run()).not.toThrow(/pooler\.supabase|u:p@/)
  })

  it("refuses the transaction pooler port for migrations", () => {
    expect(() => migrationDatabaseUrl({ MIGRATION_DATABASE_URL: TRANSACTION })).toThrow(/6543/)
    expect(() => migrationDatabaseUrl({ MIGRATION_DATABASE_URL: TRANSACTION })).not.toThrow(/u:p@/)
  })
})

describe("prisma.config.ts", () => {
  // ! non-literal path so tsc does not pull a file outside rootDir into the program
  const configPath = join(import.meta.dirname, "../../prisma.config.ts")
  const load = async () => {
    vi.resetModules()
    return ((await import(configPath)) as { default: { datasource?: { url?: string } } }).default
  }

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("gives the CLI MIGRATION_DATABASE_URL when set", async () => {
    vi.stubEnv("MIGRATION_DATABASE_URL", SESSION)
    vi.stubEnv("DATABASE_URL", TRANSACTION)
    expect((await load()).datasource?.url).toBe(SESSION)
  })

  it("gives the CLI DATABASE_URL when MIGRATION_DATABASE_URL is unset", async () => {
    vi.stubEnv("MIGRATION_DATABASE_URL", "")
    vi.stubEnv("DATABASE_URL", LOCAL)
    expect((await load()).datasource?.url).toBe(LOCAL)
  })

  it("fails to load in production without MIGRATION_DATABASE_URL", async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("MIGRATION_DATABASE_URL", "")
    vi.stubEnv("DATABASE_URL", TRANSACTION)
    await expect(load()).rejects.toThrow(/MIGRATION_DATABASE_URL is not set/)
  })
})
