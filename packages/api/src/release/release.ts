// Fly release_command entry (scripts/release.sh runs the compiled dist/release/release.js).
// 1. pick the migration URL (fails fast in production without MIGRATION_DATABASE_URL)
// 2. wait for the DB to answer SELECT 1 (1/2/4/8 s backoff, 60 s max)
// 3. run `prisma migrate deploy` exactly once, via the local binary — never pnpm/npx,
//    which would download a package manager at release time
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import pg from "pg"
import { migrationDatabaseUrl } from "./database-url.js"
import { waitForDatabase } from "./wait-for-db.js"

const MIGRATE_TIMEOUT_MS = 5 * 60_000
const log = (line: string) => console.log(`[release] ${line}`)

async function selectOne(url: string): Promise<void> {
  // ! a single check must not hang: bounded connect and query time
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5_000, query_timeout: 5_000 })
  try {
    await client.connect()
    await client.query("SELECT 1")
  } finally {
    await client.end().catch(() => {})
  }
}

async function main(): Promise<number> {
  const url = migrationDatabaseUrl(process.env)
  if (url === undefined) throw new Error("Neither MIGRATION_DATABASE_URL nor DATABASE_URL is set")

  await waitForDatabase({
    check: () => selectOne(url),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    log,
  })

  const prisma = join(process.cwd(), "node_modules", ".bin", "prisma")
  if (!existsSync(prisma)) throw new Error(`prisma CLI not found at ${prisma}`)

  log("running prisma migrate deploy")
  const result = spawnSync(prisma, ["migrate", "deploy"], {
    stdio: "inherit",
    timeout: MIGRATE_TIMEOUT_MS,
    // no update-check network call from the release machine
    env: { ...process.env, CHECKPOINT_DISABLE: "1" },
  })
  if (result.error !== undefined) {
    throw new Error(`prisma migrate deploy did not finish: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`prisma migrate deploy exited with ${result.status ?? result.signal}`)
  }
  log("migrations applied")
  return 0
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(`[release] FAILED: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
