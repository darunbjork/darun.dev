// Keeps exactly one push webhook per registered repo pointing at the production API,
// so README changes reach the chatbot. Used by scripts/github-webhooks.ts.
// ! Never logs the secret or the token. GitHub never returns a stored secret, so an
// ! existing hook's secret cannot be checked; --reset-secret rewrites it.
import { parseGithubFullName, type RepoRegistry } from "../rag/registry.js"

export const DEFAULT_WEBHOOK_URL = "https://darun-ai-portfolio.fly.dev/api/v1/github/webhook"
const EVENTS = ["push"] as const
const MIN_SECRET_LENGTH = 16 // same rule as GITHUB_WEBHOOK_SECRET in src/env.ts

export type Hook = {
  id: number
  active: boolean
  events: string[]
  config: { url?: string; content_type?: string; insecure_ssl?: string; secret?: string }
}

type HookBody = {
  name?: "web"
  active: true
  events: string[]
  config: { url: string; content_type: "json"; insecure_ssl: "0"; secret: string }
}

export type HooksApi = {
  list(fullName: string): Promise<Hook[]>
  create(fullName: string, body: HookBody): Promise<void>
  update(fullName: string, id: number, body: HookBody): Promise<void>
}

export type RepoPlan = {
  fullName: string
  action: "create" | "update" | "ok" | "duplicate" | "error"
  hookId?: number
  reasons: string[]
  duplicateIds?: number[]
  /** hooks on this repo pointing elsewhere; left untouched */
  otherHooks: number
  error?: string
}

export function registryRepos(registry: RepoRegistry): string[] {
  return Object.values(registry)
    .map((r) => parseGithubFullName(r.url))
    .filter((name): name is string => name !== null)
}

function sameUrl(a: string | undefined, b: string): boolean {
  const norm = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase()
  return a !== undefined && norm(a) === norm(b)
}

export function planRepo(fullName: string, hooks: Hook[], url: string, resetSecret: boolean): RepoPlan {
  const ours = hooks.filter((h) => sameUrl(h.config.url, url))
  const otherHooks = hooks.length - ours.length

  if (ours.length === 0) return { fullName, action: "create", reasons: [], otherHooks }
  if (ours.length > 1) {
    return { fullName, action: "duplicate", reasons: [], duplicateIds: ours.map((h) => h.id), otherHooks }
  }

  const hook = ours[0]!
  const reasons: string[] = []
  if (!hook.active) reasons.push("inactive")
  if (hook.events.length !== EVENTS.length || !EVENTS.every((e) => hook.events.includes(e))) reasons.push("events")
  if (hook.config.content_type !== "json") reasons.push("content_type")
  if (hook.config.insecure_ssl !== "0") reasons.push("insecure_ssl")
  if (hook.config.secret === undefined || hook.config.secret === "") reasons.push("no secret")
  if (resetSecret) reasons.push("secret reset requested")

  return { fullName, action: reasons.length > 0 ? "update" : "ok", hookId: hook.id, reasons, otherHooks }
}

function describe(p: RepoPlan): string {
  const extra = [
    p.reasons.length > 0 ? `(${p.reasons.join(", ")})` : "",
    p.duplicateIds ? `hooks ${p.duplicateIds.join(", ")} — keep one, delete the rest by hand` : "",
    p.otherHooks > 0 ? `[${p.otherHooks} other hook(s) left alone]` : "",
    p.error ?? "",
  ].filter((s) => s.length > 0)
  return `${p.action.padEnd(9)} ${p.fullName}${extra.length > 0 ? ` ${extra.join(" ")}` : ""}`
}

export async function syncWebhooks(opts: {
  repos: string[]
  api: HooksApi
  url: string
  secret?: string
  apply: boolean
  resetSecret?: boolean
  log: (line: string) => void
}): Promise<RepoPlan[]> {
  if (opts.apply) {
    if (opts.secret === undefined || opts.secret.length === 0) {
      throw new Error("GITHUB_WEBHOOK_SECRET is required with --apply (it must match the Fly secret)")
    }
    if (opts.secret.length < MIN_SECRET_LENGTH) {
      throw new Error(`GITHUB_WEBHOOK_SECRET must be at least ${MIN_SECRET_LENGTH} characters`)
    }
  }

  const body = (create: boolean): HookBody => ({
    ...(create ? { name: "web" as const } : {}),
    active: true,
    events: [...EVENTS],
    // ! PATCH replaces config, so every write carries the secret
    config: { url: opts.url, content_type: "json", insecure_ssl: "0", secret: opts.secret! },
  })

  const plans: RepoPlan[] = []
  for (const fullName of opts.repos) {
    let plan: RepoPlan
    try {
      plan = planRepo(fullName, await opts.api.list(fullName), opts.url, opts.resetSecret === true)
      if (opts.apply && plan.action === "create") await opts.api.create(fullName, body(true))
      if (opts.apply && plan.action === "update") await opts.api.update(fullName, plan.hookId!, body(false))
    } catch (err) {
      plan = { fullName, action: "error", reasons: [], otherHooks: 0, error: err instanceof Error ? err.message : "unknown error" }
    }
    opts.log(describe(plan))
    plans.push(plan)
  }
  return plans
}

/** GitHub REST hooks API with a bearer token. Errors name the status, never the token. */
export function createGithubHooksApi(token: string, fetchImpl: typeof fetch = fetch): HooksApi {
  const request = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const res = await fetchImpl(`https://api.github.com${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "darun.dev-webhook-sync",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    if (!res.ok) {
      const hint = res.status === 404 ? " (repo missing, or the token lacks admin access to its hooks)" : ""
      throw new Error(`GitHub ${method} ${path} → ${res.status}${hint}`)
    }
    return res.status === 204 ? undefined : res.json()
  }
  const repoPath = (fullName: string) => `/repos/${fullName.split("/").map(encodeURIComponent).join("/")}/hooks`

  return {
    list: async (fullName) => (await request("GET", `${repoPath(fullName)}?per_page=100`)) as Hook[],
    create: async (fullName, body) => {
      await request("POST", repoPath(fullName), body)
    },
    update: async (fullName, id, body) => {
      await request("PATCH", `${repoPath(fullName)}/${id}`, body)
    },
  }
}
