// Waits until the database answers before migrations run.
// Pure apart from the injected check/clock, so the schedule is testable without a DB.

export type WaitOptions = {
  /** resolves when the DB answers (e.g. SELECT 1), throws otherwise */
  check: () => Promise<void>
  sleep: (ms: number) => Promise<void>
  now: () => number
  log: (line: string) => void
  delaysMs?: readonly number[]
  maxWaitMs?: number
}

const DEFAULT_DELAYS_MS = [1000, 2000, 4000, 8000] as const
const DEFAULT_MAX_WAIT_MS = 60_000

// ! Only the error code or class: pg messages can contain the host or the URL
function describeError(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const code = (err as { code?: unknown }).code
    if (typeof code === "string" && code.length > 0) return code
    if (err instanceof Error) return err.name
  }
  return "unknown error"
}

export async function waitForDatabase(opts: WaitOptions): Promise<void> {
  const delays = opts.delaysMs ?? DEFAULT_DELAYS_MS
  const maxWait = opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS
  const start = opts.now()

  for (let attempt = 1; ; attempt++) {
    let failure: string
    try {
      await opts.check()
      opts.log(`db check ${attempt}: ok`)
      return
    } catch (err) {
      failure = describeError(err)
    }

    const remaining = maxWait - (opts.now() - start)
    if (remaining <= 0) {
      throw new Error(
        `Database did not answer within ${Math.round(maxWait / 1000)}s (${attempt} attempts, last error: ${failure})`
      )
    }
    // 1, 2, 4, 8 s, then 8 s; the last wait is cut short at the budget
    const delay = Math.min(delays[Math.min(attempt - 1, delays.length - 1)]!, remaining)
    opts.log(`db check ${attempt}: failed (${failure}), retrying in ${Math.round(delay / 1000)}s`)
    await opts.sleep(delay)
  }
}
