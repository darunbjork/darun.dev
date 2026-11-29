// Lists every RAG embedding source with its chunk count and marks the ones whose
// repo is not in the portfolio-context.json "repos" registry.
// Usage: pnpm --filter @darun/api rag:orphans            (dry run, the default)
//        pnpm --filter @darun/api rag:orphans --apply    (deletes the orphans)
// ! Dry run runs inside a READ ONLY transaction. --apply deletes in one transaction
// ! and logs every source it deletes. Prints sources and counts only — no content, no secrets.
import pg from "pg"
import {
  applyOrphanDeletion,
  listSourceCounts,
  loadRepoRegistry,
  planOrphans,
  type PlannedSource,
} from "../src/modules/rag/orphans.js"

function parseArgs(argv: string[]): { apply: boolean } {
  const unknown = argv.filter((a) => a !== "--apply" && a !== "--dry-run")
  if (unknown.length > 0) throw new Error(`Unknown argument(s): ${unknown.join(" ")}`)
  if (argv.includes("--apply") && argv.includes("--dry-run")) {
    throw new Error("Pass either --dry-run or --apply, not both")
  }
  return { apply: argv.includes("--apply") }
}

function targetLabel(url: string): string {
  try {
    const host = new URL(url).hostname
    return host === "localhost" || host === "127.0.0.1" ? "local" : "remote"
  } catch {
    return "unknown"
  }
}

function printPlan(plan: PlannedSource[]): void {
  const width = Math.max(...plan.map((p) => p.source.length), "source".length)
  console.log(`${"status".padEnd(12)} ${"chunks".padStart(6)}  source`)
  for (const p of plan) {
    const mark = p.status === "orphan" ? "ORPHAN" : p.status
    console.log(`${mark.padEnd(12)} ${String(p.chunks).padStart(6)}  ${p.source.padEnd(width)}`)
  }
  const orphans = plan.filter((p) => p.status === "orphan")
  const orphanChunks = orphans.reduce((n, p) => n + p.chunks, 0)
  console.log(
    `\n${plan.length} source(s), ${orphans.length} orphan source(s), ${orphanChunks} orphan chunk(s)`
  )
  const unrecognised = plan.filter((p) => p.status === "unrecognised")
  if (unrecognised.length > 0) {
    console.log(`${unrecognised.length} unrecognised source(s) kept — review by hand`)
  }
}

async function main(): Promise<void> {
  const { apply } = parseArgs(process.argv.slice(2))
  const url = process.env.DATABASE_URL
  if (url === undefined || url.length === 0) throw new Error("DATABASE_URL is not set")

  const registry = loadRepoRegistry()
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    console.log(`mode: ${apply ? "APPLY" : "dry run"} · database: ${targetLabel(url)}`)
    console.log(`registry: ${Object.keys(registry).sort().join(", ")}\n`)

    if (!apply) {
      await client.query("BEGIN TRANSACTION READ ONLY")
      try {
        printPlan(planOrphans(await listSourceCounts(client), registry))
      } finally {
        await client.query("ROLLBACK")
      }
      console.log("\nDry run — nothing deleted. Re-run with --apply to delete the ORPHAN rows.")
      return
    }

    const plan = planOrphans(await listSourceCounts(client), registry)
    printPlan(plan)
    const deleted = await applyOrphanDeletion(client, plan, (line) => console.log(line))
    console.log(`\nCommitted: deleted ${deleted.reduce((n, d) => n + d.deleted, 0)} chunk(s).`)
  } finally {
    await client.end()
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
