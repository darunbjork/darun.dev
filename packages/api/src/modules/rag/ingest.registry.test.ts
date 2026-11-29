import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { FastifyInstance } from "fastify"
import { buildApp } from "../../app.js"
import { createIngestService } from "./ingest.service.js"
import { GithubWebhookService } from "../github/github-webhook.service.js"
import type { RepoRegistry } from "./registry.js"

// ! No Gemini calls: deterministic 768-dim vectors. setup.ts already refused a non-local DB.
vi.mock("./embed.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./embed.js")>()),
  embedTexts: async (texts: string[]) => texts.map(() => new Array<number>(768).fill(0.01)),
}))

const tag = `ingestreg${Date.now()}`
const gh = (repo: string) => `https://github.com/darunbjork/${repo}`
const registry: RepoRegistry = {
  [`${tag}-repo`]: { url: gh(`${tag}-repo`), aliases: [`${tag}-alias`] },
}
const registeredSlug = `${tag}-alias`
const unregisteredSlug = `${tag}-unregistered`

let app: FastifyInstance
const fetchMock = vi.fn(async () => new Response("# README\n\nfixture readme", { status: 200 }))

async function chunksFor(source: string): Promise<number> {
  return app.prisma.portfolioEmbedding.count({ where: { source } })
}

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  // ! published: false so other test files that list projects never see these rows
  for (const [slug, repoUrl] of [
    [registeredSlug, gh(`${tag}-repo`)],
    [unregisteredSlug, gh(`${tag}-other`)],
  ] as const) {
    await app.prisma.project.create({
      data: { slug, title: slug, description: "fixture project", repoUrl, published: false },
    })
  }
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  fetchMock.mockClear()
})

afterAll(async () => {
  vi.unstubAllGlobals()
  await app.prisma.portfolioEmbedding.deleteMany({ where: { source: { contains: tag } } })
  await app.prisma.project.deleteMany({ where: { slug: { startsWith: tag } } })
  await app.close()
})

describe("ingest only embeds registered projects and repos", () => {
  it("embeds a project registered through a slug alias, under its DB slug", async () => {
    const result = await createIngestService(app, { registry }).ingestProject(registeredSlug)
    expect(result.inserted).toBeGreaterThan(0)
    expect(await chunksFor(`project:${registeredSlug}`)).toBe(result.inserted)
  })

  it("refuses an unregistered project row and writes no embedding", async () => {
    await expect(
      createIngestService(app, { registry }).ingestProject(unregisteredSlug)
    ).rejects.toMatchObject({ statusCode: 422 })
    expect(await chunksFor(`project:${unregisteredSlug}`)).toBe(0)
  })

  it("refuses an unregistered repo README without calling GitHub", async () => {
    const fullName = `darunbjork/${tag}-other`
    await expect(
      createIngestService(app, { registry }).ingestReadme(fullName)
    ).rejects.toMatchObject({ statusCode: 422 })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await chunksFor(`readme:${fullName}`)).toBe(0)
  })

  it("embeds a registered repo README", async () => {
    const fullName = `darunbjork/${tag}-repo`
    const result = await createIngestService(app, { registry }).ingestReadme(fullName)
    expect(result.inserted).toBeGreaterThan(0)
    expect(await chunksFor(`readme:${fullName}`)).toBe(result.inserted)
  })
})

describe("GitHub push webhook", () => {
  it("ignores a push to a repo that is not in the registry", async () => {
    const result = await new GithubWebhookService(app).handlePush({
      ref: "refs/heads/main",
      repository: { default_branch: "main", full_name: "darunbjork/darunbjork" },
    })
    expect(result).toEqual({ ingested: false, fullName: "darunbjork/darunbjork", reason: "repo_not_registered" })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
