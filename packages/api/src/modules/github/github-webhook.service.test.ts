import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyInstance } from "fastify"
import { GithubWebhookService } from "./github-webhook.service.js"

const ingestReadme = vi.hoisted(() =>
  vi.fn(async (fullName: string) => ({ source: `readme:${fullName}`, fullName, deleted: 2, inserted: 2, unchanged: false }))
)
vi.mock("../rag/ingest.service.js", () => ({
  createIngestService: () => ({ ingestReadme }),
}))

// darun.dev is in the shipped registry (default branch main); voxcript is too
const fastify = {
  log: { warn: vi.fn(), info: vi.fn() },
  redis: { del: vi.fn(async () => 1) },
} as unknown as FastifyInstance
const service = new GithubWebhookService(fastify)
const repo = (full_name: string, default_branch?: string) => ({ full_name, ...(default_branch && { default_branch }) })

beforeEach(() => {
  ingestReadme.mockClear()
})

describe("GithubWebhookService.handlePush branch filter", () => {
  it("re-ingests on a push to the repo's default branch", async () => {
    const result = await service.handlePush({ ref: "refs/heads/main", repository: repo("darunbjork/darun.dev", "main") })
    expect(result).toEqual({ ingested: true, fullName: "darunbjork/darun.dev", deleted: 2, inserted: 2, unchanged: false })
    expect(ingestReadme).toHaveBeenCalledWith("darunbjork/darun.dev")
  })

  it("follows a default branch that is not main", async () => {
    const onMaster = await service.handlePush({ ref: "refs/heads/master", repository: repo("darunbjork/voxcript", "master") })
    expect(onMaster.ingested).toBe(true)
    const onMain = await service.handlePush({ ref: "refs/heads/main", repository: repo("darunbjork/voxcript", "master") })
    expect(onMain).toEqual({ ingested: false, reason: "not_default_branch" })
  })

  it.each([
    ["a feature branch", "refs/heads/feature/readme"],
    ["a branch named like the default branch's suffix", "refs/heads/x/main"],
    ["a tag", "refs/tags/v1.0.0"],
    ["a tag named like the default branch", "refs/tags/main"],
    ["an empty ref", ""],
  ])("ignores a push to %s", async (_label, ref) => {
    const result = await service.handlePush({ ref, repository: repo("darunbjork/darun.dev", "main") })
    expect(result).toEqual({ ingested: false, reason: "not_default_branch" })
    expect(ingestReadme).not.toHaveBeenCalled()
  })

  it("ignores a push when the payload does not name the default branch, instead of assuming main", async () => {
    const result = await service.handlePush({ ref: "refs/heads/main", repository: repo("darunbjork/darun.dev") })
    expect(result).toEqual({ ingested: false, reason: "not_default_branch" })
    expect(ingestReadme).not.toHaveBeenCalled()
  })

  it("ignores a push that deletes the branch", async () => {
    const result = await service.handlePush({
      ref: "refs/heads/main",
      deleted: true,
      repository: repo("darunbjork/darun.dev", "main"),
    })
    expect(result).toEqual({ ingested: false, reason: "branch_deleted" })
    expect(ingestReadme).not.toHaveBeenCalled()
  })

  it("reports an unchanged README without re-embedding", async () => {
    ingestReadme.mockResolvedValueOnce({
      source: "readme:darunbjork/darun.dev",
      fullName: "darunbjork/darun.dev",
      deleted: 0,
      inserted: 0,
      unchanged: true,
    })
    const result = await service.handlePush({ ref: "refs/heads/main", repository: repo("darunbjork/darun.dev", "main") })
    expect(result).toMatchObject({ ingested: true, unchanged: true, inserted: 0 })
  })
})
