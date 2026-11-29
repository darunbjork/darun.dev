// One log line per handled (signature-verified) GitHub webhook delivery.
// ! Built field by field from the payload: never the signature, secret or raw body.

export type WebhookOutcome = {
  event: string
  repo: string | null
  branch: string | null
  action: "ignored" | "ingested" | "unchanged"
  reason: string | null
}

// extra fields are allowed (real payloads carry many) but never read
type Payload = { ref?: unknown; repository?: { full_name?: unknown }; [key: string]: unknown }
type PushResult = { ingested: boolean; reason?: string; unchanged?: boolean; [key: string]: unknown }

function text(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null
}

/** result: the push handler's result, "error" if it threw, null when no push handler ran. */
export function webhookOutcome(event: string, payload: Payload, result: PushResult | "error" | null): WebhookOutcome {
  const ref = text(payload.ref)
  const base = {
    event,
    repo: text(payload.repository?.full_name),
    // tags and other refs keep their full name so they never read as a branch
    branch: ref === null ? null : ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref,
  }

  if (result === null) {
    return { ...base, action: "ignored", reason: event === "ping" ? "ping" : "event_not_handled" }
  }
  if (result === "error") return { ...base, action: "ignored", reason: "ingest_error" }
  if (!result.ingested) return { ...base, action: "ignored", reason: result.reason ?? null }
  return { ...base, action: result.unchanged === true ? "unchanged" : "ingested", reason: null }
}
