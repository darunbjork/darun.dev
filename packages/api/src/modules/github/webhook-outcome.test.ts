import { describe, expect, it } from "vitest"
import { webhookOutcome } from "./webhook-outcome.js"

const push = (ref: string) => ({ ref, repository: { full_name: "darunbjork/darun.dev", default_branch: "main" } })

describe("webhookOutcome", () => {
  it("reports an ingested README", () => {
    expect(
      webhookOutcome("push", push("refs/heads/main"), { ingested: true, fullName: "darunbjork/darun.dev", unchanged: false })
    ).toEqual({ event: "push", repo: "darunbjork/darun.dev", branch: "main", action: "ingested", reason: null })
  })

  it("reports an unchanged README", () => {
    expect(webhookOutcome("push", push("refs/heads/main"), { ingested: true, unchanged: true })).toMatchObject({
      action: "unchanged",
      reason: null,
    })
  })

  it("reports ignored pushes with their reason, including tags", () => {
    expect(webhookOutcome("push", push("refs/heads/feature/x"), { ingested: false, reason: "not_default_branch" })).toEqual({
      event: "push",
      repo: "darunbjork/darun.dev",
      branch: "feature/x",
      action: "ignored",
      reason: "not_default_branch",
    })
    expect(webhookOutcome("push", push("refs/tags/v1.0.0"), { ingested: false, reason: "not_default_branch" }).branch).toBe(
      "refs/tags/v1.0.0"
    )
  })

  it("reports pings, other events and ingest errors as ignored", () => {
    expect(webhookOutcome("ping", { zen: "x" }, null)).toEqual({ event: "ping", repo: null, branch: null, action: "ignored", reason: "ping" })
    expect(webhookOutcome("issues", push("refs/heads/main"), null)).toMatchObject({ action: "ignored", reason: "event_not_handled" })
    expect(webhookOutcome("push", push("refs/heads/main"), "error")).toMatchObject({ action: "ignored", reason: "ingest_error" })
  })

  it("copies only the five fields, never anything else from the payload", () => {
    const out = webhookOutcome(
      "push",
      { ...push("refs/heads/main"), hook: { config: { secret: "s3cret" } }, sender: { login: "x" } } as never,
      { ingested: true }
    )
    expect(Object.keys(out).sort()).toEqual(["action", "branch", "event", "reason", "repo"])
    expect(JSON.stringify(out)).not.toContain("s3cret")
  })
})
