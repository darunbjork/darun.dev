import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { FastifyInstance } from "fastify"
import { createHmac } from "node:crypto"
import { buildApp } from "../../app.js"
import { env } from "../../env.js"
import { GithubWebhookService } from "./github-webhook.service.js"

// ! The route reads env per request, so a test secret can be set here.
const SECRET = "test-webhook-secret-0123456789"
const push = JSON.stringify({
  ref: "refs/heads/main",
  repository: { default_branch: "main", full_name: "darunbjork/darun.dev" },
})
const sign = (body: string, secret = SECRET) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`

let app: FastifyInstance
let previousSecret: string | undefined
const handlePush = vi.spyOn(GithubWebhookService.prototype, "handlePush")

beforeAll(async () => {
  previousSecret = env.GITHUB_WEBHOOK_SECRET
  env.GITHUB_WEBHOOK_SECRET = SECRET
  app = await buildApp()
  await app.ready()
})

afterAll(async () => {
  env.GITHUB_WEBHOOK_SECRET = previousSecret
  handlePush.mockRestore()
  await app.close()
})

function post(headers: Record<string, string>, payload = push) {
  return app.inject({
    method: "POST",
    url: "/api/v1/github/webhook",
    headers: { "content-type": "application/json", "x-github-event": "push", ...headers },
    payload,
  })
}

describe("POST /api/v1/github/webhook signature check", () => {
  it.each([
    ["missing", {}],
    ["empty", { "x-hub-signature-256": "" }],
    ["signed with another secret", { "x-hub-signature-256": sign(push, "some-other-secret-0123456789") }],
    ["for a different body", { "x-hub-signature-256": sign(push.replace("main", "dev")) }],
    ["malformed", { "x-hub-signature-256": "sha256=not-hex" }],
    ["without the sha256= prefix", { "x-hub-signature-256": sign(push).slice("sha256=".length) }],
  ])("rejects a %s signature with 401 and ingests nothing", async (_label, headers) => {
    handlePush.mockClear()
    const res = await post(headers)
    expect(res.statusCode).toBe(401)
    expect(handlePush).not.toHaveBeenCalled()
  })

  it("accepts a correctly signed ping", async () => {
    const ping = JSON.stringify({ zen: "Keep it logically awesome." })
    const res = await post({ "x-github-event": "ping", "x-hub-signature-256": sign(ping) }, ping)
    expect(res.statusCode).toBe(200)
  })

  it("passes a correctly signed push to the ingest service", async () => {
    handlePush.mockClear()
    handlePush.mockResolvedValueOnce({ ingested: false, reason: "test" })
    const res = await post({ "x-hub-signature-256": sign(push) })
    expect(res.statusCode).toBe(202)
    expect(handlePush).toHaveBeenCalledTimes(1)
  })
})
