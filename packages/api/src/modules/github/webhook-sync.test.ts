import { describe, expect, it } from "vitest"
import {
  createGithubHooksApi,
  registryRepos,
  syncWebhooks,
  type Hook,
} from "./webhook-sync.js"

const URL_ = "https://darun-ai-portfolio.fly.dev/api/v1/github/webhook"
const TOKEN = "ghp_TESTTOKEN0123456789"
const SECRET = "webhook-secret-0123456789abcdef"

type Call = { method: string; path: string; body?: unknown; auth?: string | null }

/** In-memory GitHub hooks API behind a fetch mock. */
function fakeGithub(initial: Record<string, Hook[]>, missing: string[] = []) {
  const hooks = structuredClone(initial)
  const calls: Call[] = []
  let nextId = 1000
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input)
    const method = init?.method ?? "GET"
    const body = init?.body !== undefined ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path: url.pathname, body, auth: new Headers(init?.headers).get("authorization") })

    const m = /^\/repos\/([^/]+\/[^/]+)\/hooks(?:\/(\d+))?$/.exec(url.pathname)
    const repo = m?.[1]?.toLowerCase()
    if (m === null || repo === undefined || missing.includes(repo)) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 })
    }
    const list = (hooks[repo] ??= [])
    // GitHub never returns the secret
    const view = (h: Hook) => ({ ...h, config: { ...h.config, secret: h.config.secret ? "********" : undefined } })

    if (method === "GET") return new Response(JSON.stringify(list.map(view)))
    if (method === "POST") {
      const hook: Hook = { id: nextId++, active: body.active, events: body.events, config: body.config }
      list.push(hook)
      return new Response(JSON.stringify(view(hook)), { status: 201 })
    }
    if (method === "PATCH") {
      const hook = list.find((h) => h.id === Number(m[2]))
      if (hook === undefined) return new Response("{}", { status: 404 })
      Object.assign(hook, { active: body.active, events: body.events, config: body.config })
      return new Response(JSON.stringify(view(hook)))
    }
    return new Response("{}", { status: 405 })
  }
  return { hooks, calls, api: createGithubHooksApi(TOKEN, fetchImpl) }
}

const good = (id: number, url = URL_): Hook => ({
  id,
  active: true,
  events: ["push"],
  config: { url, content_type: "json", insecure_ssl: "0", secret: "set" },
})
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET")

describe("registryRepos", () => {
  it("turns registry URLs into owner/repo names", () => {
    expect(
      registryRepos({
        "darun.dev": { url: "https://github.com/darunbjork/darun.dev" },
        DevQuiz: { url: "https://github.com/darunbjork/DevQuiz" },
      })
    ).toEqual(["darunbjork/darun.dev", "darunbjork/DevQuiz"])
  })
})

describe("syncWebhooks", () => {
  const initial = () => ({
    "darunbjork/ok-repo": [good(1)],
    "darunbjork/wrong-events": [{ ...good(2), events: ["push", "pull_request"] }],
    "darunbjork/form-content": [{ ...good(3), config: { ...good(3).config, content_type: "form" } }],
    "darunbjork/old-url": [good(4, "https://api.darun.dev/api/v1/github/webhook")],
    "darunbjork/no-hooks": [],
  })
  const repos = Object.keys(initial())

  it("dry run plans create/update/ok per repo and writes nothing", async () => {
    const gh = fakeGithub(initial())
    const plan = await syncWebhooks({ repos, api: gh.api, url: URL_, apply: false, log: () => {} })
    expect(plan.map((p) => [p.fullName, p.action])).toEqual([
      ["darunbjork/ok-repo", "ok"],
      ["darunbjork/wrong-events", "update"],
      ["darunbjork/form-content", "update"],
      ["darunbjork/old-url", "create"],
      ["darunbjork/no-hooks", "create"],
    ])
    expect(plan.find((p) => p.fullName === "darunbjork/wrong-events")?.reasons).toEqual(["events"])
    expect(plan.find((p) => p.fullName === "darunbjork/old-url")?.otherHooks).toBe(1)
    expect(writes(gh.calls)).toEqual([])
  })

  it("--apply creates and updates with push-only JSON and the secret, sending the token", async () => {
    const gh = fakeGithub(initial())
    await syncWebhooks({ repos, api: gh.api, url: URL_, secret: SECRET, apply: true, log: () => {} })

    expect(writes(gh.calls).map((c) => `${c.method} ${c.path}`)).toEqual([
      "PATCH /repos/darunbjork/wrong-events/hooks/2",
      "PATCH /repos/darunbjork/form-content/hooks/3",
      "POST /repos/darunbjork/old-url/hooks",
      "POST /repos/darunbjork/no-hooks/hooks",
    ])
    for (const c of writes(gh.calls)) {
      expect(c.body).toEqual({
        name: c.method === "POST" ? "web" : undefined,
        active: true,
        events: ["push"],
        config: { url: URL_, content_type: "json", insecure_ssl: "0", secret: SECRET },
      })
    }
    expect(new Set(gh.calls.map((c) => c.auth))).toEqual(new Set([`Bearer ${TOKEN}`]))
    // the hook on the old URL is left alone
    expect(gh.hooks["darunbjork/old-url"]!.find((h) => h.id === 4)?.config.url).toContain("api.darun.dev")
  })

  it("is idempotent: a second --apply plans only ok and creates no duplicates", async () => {
    const gh = fakeGithub(initial())
    await syncWebhooks({ repos, api: gh.api, url: URL_, secret: SECRET, apply: true, log: () => {} })
    gh.calls.length = 0
    const again = await syncWebhooks({ repos, api: gh.api, url: URL_, secret: SECRET, apply: true, log: () => {} })
    expect(again.every((p) => p.action === "ok")).toBe(true)
    expect(writes(gh.calls)).toEqual([])
    for (const repo of repos) {
      expect(gh.hooks[repo]!.filter((h) => h.config.url === URL_)).toHaveLength(1)
    }
  })

  it("--reset-secret rewrites the secret on hooks that are otherwise ok", async () => {
    const gh = fakeGithub({ "darunbjork/ok-repo": [good(1)] })
    const plan = await syncWebhooks({
      repos: ["darunbjork/ok-repo"], api: gh.api, url: URL_, secret: SECRET, apply: true, resetSecret: true, log: () => {},
    })
    expect(plan[0]).toMatchObject({ action: "update", reasons: ["secret reset requested"] })
    expect(writes(gh.calls)).toHaveLength(1)
  })

  it("reports duplicates for that URL and does not write to that repo", async () => {
    const gh = fakeGithub({ "darunbjork/dupes": [good(7), good(8)] })
    const plan = await syncWebhooks({ repos: ["darunbjork/dupes"], api: gh.api, url: URL_, secret: SECRET, apply: true, log: () => {} })
    expect(plan[0]).toMatchObject({ action: "duplicate", duplicateIds: [7, 8] })
    expect(writes(gh.calls)).toEqual([])
  })

  it("reports a repo GitHub refuses and carries on with the rest", async () => {
    const gh = fakeGithub({ "darunbjork/no-hooks": [] }, ["darunbjork/gone"])
    const plan = await syncWebhooks({
      repos: ["darunbjork/gone", "darunbjork/no-hooks"], api: gh.api, url: URL_, secret: SECRET, apply: true, log: () => {},
    })
    expect(plan.map((p) => p.action)).toEqual(["error", "create"])
    expect(plan[0]?.error).toMatch(/404/)
  })

  it("refuses --apply without a valid secret, before any request", async () => {
    const gh = fakeGithub(initial())
    await expect(syncWebhooks({ repos, api: gh.api, url: URL_, apply: true, log: () => {} })).rejects.toThrow(
      /GITHUB_WEBHOOK_SECRET/
    )
    await expect(
      syncWebhooks({ repos, api: gh.api, url: URL_, secret: "short", apply: true, log: () => {} })
    ).rejects.toThrow(/at least 16/)
    expect(gh.calls).toEqual([])
  })

  it("never logs the secret or the token", async () => {
    const gh = fakeGithub(initial(), ["darunbjork/gone"])
    const lines: string[] = []
    await syncWebhooks({
      repos: [...repos, "darunbjork/gone"], api: gh.api, url: URL_, secret: SECRET, apply: true, log: (l) => lines.push(l),
    })
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.join("\n")).not.toContain(SECRET)
    expect(lines.join("\n")).not.toContain(TOKEN)
  })
})
