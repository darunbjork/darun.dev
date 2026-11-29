// Finds RAG embeddings whose repo is not in the portfolio-context.json "repos" registry.
// Used by scripts/rag-orphans.ts; selection is pure so it can be tested on its own.
import { isRegisteredProject, isRegisteredRepo, type RepoRegistry } from "./registry.js"

export { loadRepoRegistry, type RepoRegistry } from "./registry.js"

export type SourceCount = { source: string; chunks: number }

// ! registered / orphan apply to repo-backed sources only. "cv" and formats this
// ! module does not know are reported but never selected for deletion.
export type SourceStatus = "registered" | "orphan" | "not-a-repo" | "unrecognised"

export type PlannedSource = SourceCount & { repo: string | null; status: SourceStatus }

/** The minimal pg surface used here, so pg.Client, PoolClient and test fakes all fit. */
export type Queryable = {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>
}

export function classifySource(
  source: string,
  registry: RepoRegistry
): { repo: string | null; status: SourceStatus } {
  if (source === "cv") return { repo: null, status: "not-a-repo" }

  const project = /^project:(.+)$/.exec(source)
  if (project !== null) {
    const slug = project[1]!
    return { repo: slug, status: isRegisteredProject(slug, registry) ? "registered" : "orphan" }
  }

  const readme = /^readme:([^/\s]+\/[^/\s]+)$/.exec(source)
  if (readme !== null) {
    const fullName = readme[1]!
    return { repo: fullName, status: isRegisteredRepo(fullName, registry) ? "registered" : "orphan" }
  }

  return { repo: null, status: "unrecognised" }
}

export async function listSourceCounts(client: Queryable): Promise<SourceCount[]> {
  const result = await client.query(
    `SELECT source, COUNT(*)::int AS chunks
       FROM portfolio_embeddings
      GROUP BY source
      ORDER BY source`
  )
  return (result.rows as { source: string; chunks: number }[]).map((r) => ({
    source: r.source,
    chunks: Number(r.chunks),
  }))
}

export function planOrphans(rows: SourceCount[], registry: RepoRegistry): PlannedSource[] {
  return rows
    .map((row) => ({ ...row, ...classifySource(row.source, registry) }))
    .sort((a, b) => a.source.localeCompare(b.source))
}

/**
 * Deletes every "orphan" source in the plan inside one transaction, logging each
 * delete. Any failure rolls the whole thing back.
 */
export async function applyOrphanDeletion(
  client: Queryable,
  plan: PlannedSource[],
  log: (line: string) => void
): Promise<{ source: string; deleted: number }[]> {
  const orphans = plan.filter((p) => p.status === "orphan")
  if (orphans.length === 0) return []

  const deleted: { source: string; deleted: number }[] = []
  await client.query("BEGIN")
  try {
    for (const orphan of orphans) {
      const result = await client.query(`DELETE FROM portfolio_embeddings WHERE source = $1`, [
        orphan.source,
      ])
      const count = result.rowCount ?? 0
      log(`deleted ${count} chunk(s) from ${orphan.source}`)
      deleted.push({ source: orphan.source, deleted: count })
    }
    await client.query("COMMIT")
  } catch (err) {
    await client.query("ROLLBACK")
    throw err
  }
  return deleted
}
