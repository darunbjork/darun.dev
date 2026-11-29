import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyInstance } from "fastify"
import { buildApp } from "../../app.js"
import { createIngestService } from "./ingest.service.js"
import { contentHash } from "./content-hash.js"
import type { RepoRegistry } from "./registry.js"

// ! counts Gemini embed calls; no network. setup.ts already refused a non-local DB.
const embedTexts = vi.hoisted(() =>
  vi.fn(async (texts: string[]) => texts.map(() => new Array<number>(768).fill(0.02)))
)
vi.mock("./embed.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./embed.js")>()),
  embedTexts,
}))

const tag = `ingesthash${Date.now()}`
const slug = `${tag}-project`
const fullName = `darunbjork/${tag}-repo`
const registry: RepoRegistry = {
  [`${tag}-repo`]: { url: `https://github.com/${fullName}`, aliases: [slug] },
}

let app: FastifyInstance
let readme = "# README\n\nfirst version"
const fetchMock = vi.fn(async (url: string | URL) =>
  String(url).includes("/commits")
    ? new Response(JSON.stringify([{ commit: { committer: { date: "2026-11-01T00:00:00Z" } } }]))
    : new Response(readme)
)

const rows = (source: string) =>
  app.prisma.portfolioEmbedding.findMany({ where: { source }, select: { id: true, metadata: true } })
const ingest = () => createIngestService(app, { registry })

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
  // ! published: false so other test files that list projects never see it
  await app.prisma.project.create({
    data: { slug, title: "Hash fixture", description: "first description", published: false },
  })
  vi.stubGlobal("fetch", fetchMock)
})

beforeEach(() => {
  embedTexts.mockClear()
})

afterAll(async () => {
  vi.unstubAllGlobals()
  await app.prisma.portfolioEmbedding.deleteMany({ where: { source: { contains: tag } } })
  await app.prisma.project.deleteMany({ where: { slug } })
  await app.close()
})

describe("contentHash", () => {
  it("is a stable sha256 that changes with the text", () => {
    expect(contentHash("abc")).toMatch(/^[0-9a-f]{64}$/)
    expect(contentHash("abc")).toBe(contentHash("abc"))
    expect(contentHash("abc")).not.toBe(contentHash("abd"))
  })
})

describe("project ingest with a content hash", () => {
  it("embeds on first ingest and stores the hash on every chunk", async () => {
    const result = await ingest().ingestProject(slug)
    expect(embedTexts).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ unchanged: false, deleted: 0 })
    expect(result.inserted).toBeGreaterThan(0)

    const stored = await rows(`project:${slug}`)
    const hashes = new Set(stored.map((r) => (r.metadata as { contentHash?: string }).contentHash))
    expect(hashes.size).toBe(1)
    expect([...hashes][0]).toMatch(/^[0-9a-f]{64}$/)
  })

  it("makes no embed call and keeps the rows when the text is unchanged", async () => {
    const before = await rows(`project:${slug}`)
    const result = await ingest().ingestProject(slug)
    expect(embedTexts).not.toHaveBeenCalled()
    expect(result).toEqual({ source: `project:${slug}`, slug, deleted: 0, inserted: 0, unchanged: true })
    expect((await rows(`project:${slug}`)).map((r) => r.id)).toEqual(before.map((r) => r.id))
  })

  it("re-embeds and replaces the rows when the text changes", async () => {
    const before = await rows(`project:${slug}`)
    await app.prisma.project.update({ where: { slug }, data: { description: "second description" } })

    const result = await ingest().ingestProject(slug)
    expect(embedTexts).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ unchanged: false, deleted: before.length })

    const after = await rows(`project:${slug}`)
    expect(after.map((r) => r.id)).not.toEqual(before.map((r) => r.id))
    const oldHash = (before[0]!.metadata as { contentHash: string }).contentHash
    expect((after[0]!.metadata as { contentHash: string }).contentHash).not.toBe(oldHash)
  })
})

describe("README ingest with a content hash", () => {
  it("embeds first, skips an unchanged README, re-embeds a changed one", async () => {
    expect((await ingest().ingestReadme(fullName)).unchanged).toBe(false)
    expect(embedTexts).toHaveBeenCalledTimes(1)

    embedTexts.mockClear()
    expect((await ingest().ingestReadme(fullName)).unchanged).toBe(true)
    expect(embedTexts).not.toHaveBeenCalled()

    readme = "# README\n\nsecond version"
    expect((await ingest().ingestReadme(fullName)).unchanged).toBe(false)
    expect(embedTexts).toHaveBeenCalledTimes(1)
  })
})
