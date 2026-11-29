import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { FastifyInstance } from "fastify"
import jwt from "jsonwebtoken"
import { buildApp } from "../app.js"
import { env } from "../env.js"

// ! Production mode must never call a real model on boot
vi.mock("../utils/gemini-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils/gemini-client.js")>()),
  probeLlmModels: vi.fn(async () => undefined),
}))

type Session = { cookie: string; token: string }

/** GET /api/v1/csrf → the signed _csrf cookie plus the token the frontend sends back. */
async function csrfSession(app: FastifyInstance): Promise<Session> {
  const res = await app.inject({ method: "GET", url: "/api/v1/csrf" })
  const cookie = res.cookies.find((c) => c.name === "_csrf")
  expect(cookie, "GET /api/v1/csrf sets the _csrf cookie").toBeDefined()
  return {
    cookie: `_csrf=${cookie!.value}`,
    token: res.json<{ data: { csrfToken: string } }>().data.csrfToken,
  }
}

describe("CSRF protection as configured in buildApp", () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp()
    // a probe route guarded by exactly the plugin instance the app configured
    app.post("/__csrf-probe", { preHandler: app.csrfProtection }, async () => ({ ok: true }))
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
  })

  const probe = (headers: Record<string, string>) =>
    app.inject({ method: "POST", url: "/__csrf-probe", headers, payload: {} })

  it("rejects a request with no token and no cookie", async () => {
    expect((await probe({})).statusCode).toBe(403)
  })

  it("rejects a token without its cookie, and a cookie without its token", async () => {
    const s = await csrfSession(app)
    expect((await probe({ "x-csrf-token": s.token })).statusCode).toBe(403)
    expect((await probe({ cookie: s.cookie })).statusCode).toBe(403)
  })

  it("rejects a forged token and a tampered cookie", async () => {
    const s = await csrfSession(app)
    expect((await probe({ cookie: s.cookie, "x-csrf-token": "forged" })).statusCode).toBe(403)
    expect(
      (await probe({ cookie: `${s.cookie}x`, "x-csrf-token": s.token })).statusCode
    ).toBe(403)
  })

  it("rejects a token issued to a different session", async () => {
    const a = await csrfSession(app)
    const b = await csrfSession(app)
    expect((await probe({ cookie: a.cookie, "x-csrf-token": b.token })).statusCode).toBe(403)
  })

  it("accepts the matching cookie and token", async () => {
    const s = await csrfSession(app)
    const res = await probe({ cookie: s.cookie, "x-csrf-token": s.token })
    expect(res.statusCode).toBe(200)
  })
})

describe("CSRF on a real admin mutation in production mode", () => {
  let app: FastifyInstance
  let previousNodeEnv: typeof env.NODE_ENV
  const admin = () =>
    `token=${jwt.sign({ adminId: "csrf-test-admin", email: "csrf@test.local" }, env.JWT_SECRET, { expiresIn: "5m" })}`

  beforeAll(async () => {
    // ! admin routes attach csrfProtection only when NODE_ENV is production at register time
    previousNodeEnv = env.NODE_ENV
    env.NODE_ENV = "production"
    app = await buildApp()
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
    env.NODE_ENV = previousNodeEnv
  })

  const approve = (cookie: string, headers: Record<string, string> = {}) =>
    app.inject({
      method: "PATCH",
      url: "/api/v1/admin/feedback/no-such-feedback/approve",
      headers: { cookie, ...headers },
      payload: { approved: true },
    })

  it("returns 403 for a logged-in admin without a CSRF token", async () => {
    expect((await approve(admin())).statusCode).toBe(403)
  })

  it("returns 403 for a forged CSRF token", async () => {
    const s = await csrfSession(app)
    expect((await approve(`${admin()}; ${s.cookie}`, { "x-csrf-token": "forged" })).statusCode).toBe(403)
  })

  it("lets a valid CSRF token through to the handler", async () => {
    const s = await csrfSession(app)
    const res = await approve(`${admin()}; ${s.cookie}`, { "x-csrf-token": s.token })
    // past auth and CSRF; the handler then reports the made-up id as missing
    expect(res.statusCode).toBe(404)
  })
})
