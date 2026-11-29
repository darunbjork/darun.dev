import type { FastifyInstance } from "fastify"
import { env } from "../../env.js"
import { chunkText, type ChunkMeta } from "./chunk.js"
import { contentHash } from "./content-hash.js"
import { embedTexts } from "./embed.js"
import { createEmbeddingRepository } from "./embedding.repository.js"
import {
  isRegisteredProject,
  isRegisteredRepo,
  loadRepoRegistry,
  selectIngestTargets,
  type RepoRegistry,
} from "./registry.js"

function asStringArray(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string")
    : []
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** Date of the last commit that touched the README; null if GitHub can't say. */
async function readmeCommitDate(
  owner: string,
  repoName: string,
  headers: Record<string, string>
): Promise<string | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/commits?path=README.md&per_page=1`,
      { headers: { ...headers, Accept: "application/vnd.github+json" } }
    )
    if (!res.ok) return null
    const commits = (await res.json()) as { commit?: { committer?: { date?: string } } }[]
    const date = commits[0]?.commit?.committer?.date
    return typeof date === "string" ? date.slice(0, 10) : null
  } catch {
    return null
  }
}

// ! Only repos/projects in the portfolio-context.json registry may be embedded,
// ! so a stray DB project row or a push to any other repo never reaches the chatbot.
function notRegistered(what: string): Error {
  return Object.assign(
    new Error(`${what} is not in the portfolio-context.json repos registry`),
    { statusCode: 422 }
  )
}

export function createIngestService(
  app: FastifyInstance,
  opts: { registry?: RepoRegistry } = {}
) {
  const prisma = app.prisma
  const repo = createEmbeddingRepository(app)
  const registry = opts.registry ?? loadRepoRegistry()

  type EmbedResult = { deleted: number; inserted: number; unchanged: boolean }

  // ! The one path from text to embeddings: skips Gemini when the text is unchanged
  async function embedSource(
    source: string,
    text: string,
    extra: Partial<Omit<ChunkMeta, "source" | "ingestedAt" | "contentHash">>
  ): Promise<EmbedResult> {
    const hash = contentHash(text)
    if ((await repo.currentHash(source)) === hash) {
      return { deleted: 0, inserted: 0, unchanged: true }
    }
    const chunks = chunkText(text, source, { ...extra, contentHash: hash })
    const vectors = await embedTexts(chunks.map((c) => c.content))
    return { ...(await repo.replaceSource(source, chunks, vectors)), unchanged: false }
  }

  async function ingestCv(): Promise<{ source: string; deleted: number; inserted: number; unchanged: boolean }> {
    const cv = await prisma.cvDocument.findFirst({
      where: { isActive: true },
      orderBy: { version: "desc" },
    })

    if (cv === null) {
      throw Object.assign(
        new Error("No active CV document. Run seed-cv first."),
        { statusCode: 404 }
      )
    }

    const source = "cv"
    const result = await embedSource(source, cv.content, {
      section: "cv",
      contentDate: isoDay(cv.updatedAt),
    })
    return { source, ...result }
  }

  async function ingestProject(
    slug: string
  ): Promise<{ source: string; slug: string; deleted: number; inserted: number; unchanged: boolean }> {
    if (!isRegisteredProject(slug, registry)) throw notRegistered(`Project "${slug}"`)

    const project = await prisma.project.findUnique({
      where: { slug },
    })

    if (project === null) {
      throw Object.assign(new Error(`Project "${slug}" not found`), {
        statusCode: 404,
      })
    }

    const tech = asStringArray(project.techStack)

    const parts = [
      `Title: ${project.title}`,
      project.description,
      project.problem,
      project.solution,
      project.impact,
      project.learnings,
      tech.length > 0 ? `Tech: ${tech.join(", ")}` : null,
    ].filter((part): part is string => typeof part === "string" && part.trim().length > 0)

    const source = `project:${slug}`
    const result = await embedSource(source, parts.join("\n\n"), {
      section: "project",
      slug,
      contentDate: isoDay(project.updatedAt),
    })
    return { source, slug, ...result }
  }

  async function ingestReadme(
    fullName: string
  ): Promise<{ source: string; fullName: string; deleted: number; inserted: number; unchanged: boolean }> {
    const [owner, repoName] = fullName.split("/")

    if (owner === undefined || repoName === undefined || owner.length === 0 || repoName.length === 0) {
      throw Object.assign(new Error(`Invalid GitHub full name: ${fullName}`), {
        statusCode: 400,
      })
    }
    if (!isRegisteredRepo(fullName, registry)) throw notRegistered(`Repo "${fullName}"`)

    const headers: Record<string, string> = {
      "User-Agent": "darun.dev-portfolio",
      Accept: "application/vnd.github.raw",
    }

    if (env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`
    }

    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/readme`,
      { headers }
    )

    if (!res.ok) {
      if (res.status === 404) {
        throw Object.assign(new Error(`README not found for ${fullName}`), {
          statusCode: 404,
        })
      }
      throw Object.assign(new Error(`GitHub error ${res.status} for ${fullName}`), {
        statusCode: 502,
      })
    }

    const readme = await res.text()
    if (readme.trim().length === 0) {
      throw Object.assign(new Error(`README is empty for ${fullName}`), {
        statusCode: 404,
      })
    }

    const contentDate =
      (await readmeCommitDate(owner, repoName, headers)) ?? isoDay(new Date())
    const source = `readme:${fullName}`
    const result = await embedSource(source, readme, {
      section: "readme",
      slug: fullName,
      contentDate,
    })
    return { source, fullName, ...result }
  }

  async function ingestAll(): Promise<{
    cv: { source: string; deleted: number; inserted: number; unchanged: boolean }
    project: { source: string; slug: string; deleted: number; inserted: number; unchanged: boolean }[]
    readme: { source: string; fullName: string; deleted: number; inserted: number; unchanged: boolean }[]
  }> {
    const cvResult = await ingestCv()

    const projects = await prisma.project.findMany({
      where: { published: true },
      select: { slug: true, repoUrl: true },
    })
    const targets = selectIngestTargets(projects, registry)
    const skipped = projects.filter((p) => !targets.projectSlugs.includes(p.slug)).map((p) => p.slug)
    if (skipped.length > 0) {
      app.log.info({ skipped }, "Published projects not in the repos registry — not embedded")
    }

    const projectResults: {
      source: string
      slug: string
      deleted: number
      inserted: number
      unchanged: boolean
    }[] = []

    for (const slug of targets.projectSlugs) {
      try {
        projectResults.push(await ingestProject(slug))
      } catch (err) {
        app.log.warn({ err, slug }, "Project ingest failed, skipping")
      }
    }

    const readmeResults: {
      source: string
      fullName: string
      deleted: number
      inserted: number
      unchanged: boolean
    }[] = []

    for (const fullName of targets.readmeFullNames) {
      try {
        readmeResults.push(await ingestReadme(fullName))
      } catch (err) {
        app.log.warn({ err, fullName }, "README ingest failed, skipping")
      }
    }

    return {
      cv: cvResult,
      project: projectResults,
      readme: readmeResults,
    }
  }

  return {
    ingestCv,
    ingestProject,
    ingestReadme,
    ingestAll,
  }
}
