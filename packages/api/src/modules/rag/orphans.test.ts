import { afterAll, beforeAll, describe, expect, it } from "vitest"
import pg from "pg"
import {
  applyOrphanDeletion,
  classifySource,
  listSourceCounts,
  loadRepoRegistry,
  planOrphans,
  type RepoRegistry,
  type SourceCount,
} from "./orphans.js"

// ! setup.ts has already refused any non-localhost DATABASE_URL before this file runs
const registry: RepoRegistry = {
  voxcript: { url: "https://github.com/darunbjork/voxcript" },
  "darun.dev": { url: "https://github.com/darunbjork/darun.dev", aliases: ["darun-dev"] },
  DevQuiz: { url: "https://github.com/darunbjork/DevQuiz" },
}

describe("classifySource", () => {
  it("keeps project and README sources whose repo is in the registry", () => {
    expect(classifySource("project:voxcript", registry)).toMatchObject({ repo: "voxcript", status: "registered" })
    expect(classifySource("project:devquiz", registry).status).toBe("registered")
    expect(classifySource("readme:darunbjork/darun.dev", registry)).toMatchObject({
      repo: "darunbjork/darun.dev",
      status: "registered",
    })
    expect(classifySource("readme:DarunBjork/DevQuiz", registry).status).toBe("registered")
    expect(classifySource("project:darun-dev", registry).status).toBe("registered")
  })

  it("marks sources whose repo is not in the registry as orphans", () => {
    for (const source of [
      "project:filmwebbsida",
      "project:netflixapp",
      "project:darun-dev-portfolio",
      "readme:darunbjork/darunbjork",
      "readme:darunbjork/darun-dev",
      "readme:someone-else/voxcript",
    ]) {
      expect(classifySource(source, registry).status, source).toBe("orphan")
    }
  })

  it("never marks the CV or an unrecognised source format as an orphan", () => {
    expect(classifySource("cv", registry)).toMatchObject({ repo: null, status: "not-a-repo" })
    expect(classifySource("faq:pricing", registry)).toMatchObject({ repo: null, status: "unrecognised" })
    expect(classifySource("project:", registry).status).toBe("unrecognised")
  })
})

describe("loadRepoRegistry", () => {
  it("reads the shipped portfolio-context.json registry", () => {
    const shipped = loadRepoRegistry()
    expect(Object.keys(shipped)).toContain("darun.dev")
    expect(Object.keys(shipped)).not.toContain("filmwebbsida")
  })
})

describe("orphan selection against the local test DB", () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  const tag = `orphantest${Date.now()}`
  const kept = `project:voxcript`
  const orphanA = `project:${tag}-filmwebbsida`
  const orphanB = `readme:darunbjork/${tag}-netflixapp`
  const ids: string[] = []

  async function insert(source: string, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
      const id = `${tag}_${source}_${i}`
      ids.push(id)
      await client.query(
        `INSERT INTO portfolio_embeddings (id, content, source, metadata, "createdAt")
         VALUES ($1, 'fixture', $2, '{}'::jsonb, NOW())`,
        [id, source]
      )
    }
  }

  beforeAll(async () => {
    await client.connect()
    await insert(kept, 2)
    await insert(orphanA, 3)
    await insert(orphanB, 1)
    await insert("cv", 1)
  })

  afterAll(async () => {
    await client.query(`DELETE FROM portfolio_embeddings WHERE id = ANY($1)`, [ids])
    await client.end()
  })

  function fixtureRows(rows: SourceCount[]): SourceCount[] {
    return rows.filter((r) => r.source.includes(tag) || r.source === kept || r.source === "cv")
  }

  it("lists every source with its chunk count and flags only unregistered repos", async () => {
    const plan = planOrphans(fixtureRows(await listSourceCounts(client)), registry)
    const bySource = new Map(plan.map((p) => [p.source, p]))

    expect(bySource.get(orphanA)).toMatchObject({ chunks: 3, status: "orphan" })
    expect(bySource.get(orphanB)).toMatchObject({ chunks: 1, status: "orphan" })
    expect(bySource.get(kept)?.status).toBe("registered")
    expect(bySource.get(kept)?.chunks).toBeGreaterThanOrEqual(2)
    expect(bySource.get("cv")?.status).toBe("not-a-repo")
  })

  it("--apply deletes only the orphan rows, in one transaction, and reports what it deleted", async () => {
    const plan = planOrphans(fixtureRows(await listSourceCounts(client)), registry)
    const logged: string[] = []

    const deleted = await applyOrphanDeletion(client, plan, (line) => logged.push(line))

    expect(deleted).toEqual([
      { source: orphanA, deleted: 3 },
      { source: orphanB, deleted: 1 },
    ].sort((a, b) => a.source.localeCompare(b.source)))
    expect(logged.some((l) => l.includes(orphanA))).toBe(true)

    const left = await client.query<{ source: string }>(
      `SELECT source FROM portfolio_embeddings WHERE id = ANY($1)`,
      [ids]
    )
    const sources = new Set(left.rows.map((r) => r.source))
    expect(sources.has(orphanA)).toBe(false)
    expect(sources.has(orphanB)).toBe(false)
    expect(sources.has(kept)).toBe(true)
    expect(sources.has("cv")).toBe(true)
  })
})

describe("applyOrphanDeletion", () => {
  it("rolls back and deletes nothing when a delete fails", async () => {
    const calls: string[] = []
    const failing = {
      async query(sql: string) {
        calls.push(sql.trim().split(/\s+/)[0]!)
        if (sql.trim().startsWith("DELETE")) throw new Error("boom")
        return { rows: [], rowCount: 0 }
      },
    }
    const plan = planOrphans([{ source: "project:netflixapp", chunks: 4 }], registry)

    await expect(applyOrphanDeletion(failing, plan, () => {})).rejects.toThrow("boom")
    expect(calls).toEqual(["BEGIN", "DELETE", "ROLLBACK"])
  })

  it("does not open a transaction when there is nothing to delete", async () => {
    const calls: string[] = []
    const client = {
      async query(sql: string) {
        calls.push(sql)
        return { rows: [], rowCount: 0 }
      },
    }
    const plan = planOrphans([{ source: "project:voxcript", chunks: 2 }], registry)
    expect(await applyOrphanDeletion(client, plan, () => {})).toEqual([])
    expect(calls).toEqual([])
  })
})
