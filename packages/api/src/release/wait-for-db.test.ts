import { describe, expect, it } from "vitest"
import { waitForDatabase } from "./wait-for-db.js"

/** A fake clock: sleep() advances time instantly and records each delay. */
function fakeClock() {
  let t = 0
  const sleeps: number[] = []
  return {
    sleeps,
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms)
      t += ms
    },
  }
}

/** A check that fails `failures` times, then succeeds. */
function flaky(failures: number) {
  let calls = 0
  const check = async () => {
    calls += 1
    if (calls <= failures) {
      throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432 postgresql://u:p@db/x"), { code: "ECONNREFUSED" })
    }
  }
  return { check, calls: () => calls }
}

describe("waitForDatabase", () => {
  it("returns after the first check when the DB answers", async () => {
    const clock = fakeClock()
    const db = flaky(0)
    const log: string[] = []
    await waitForDatabase({ ...clock, check: db.check, log: (l) => log.push(l) })
    expect(db.calls()).toBe(1)
    expect(clock.sleeps).toEqual([])
    expect(log).toEqual(["db check 1: ok"])
  })

  it("backs off 1, 2, 4, 8 s and then keeps retrying every 8 s", async () => {
    const clock = fakeClock()
    const db = flaky(6)
    await waitForDatabase({ ...clock, check: db.check, log: () => {} })
    expect(clock.sleeps).toEqual([1000, 2000, 4000, 8000, 8000, 8000])
    expect(db.calls()).toBe(7)
  })

  it("logs each attempt with the error code only, never the URL or host", async () => {
    const clock = fakeClock()
    const log: string[] = []
    await waitForDatabase({ ...clock, check: flaky(2).check, log: (l) => log.push(l) })
    expect(log).toEqual([
      "db check 1: failed (ECONNREFUSED), retrying in 1s",
      "db check 2: failed (ECONNREFUSED), retrying in 2s",
      "db check 3: ok",
    ])
    expect(log.join("\n")).not.toMatch(/postgresql:|10\.0\.0\.1|u:p@/)
  })

  it("gives up with a clear error once 60 s have passed", async () => {
    const clock = fakeClock()
    const db = flaky(Infinity)
    await expect(waitForDatabase({ ...clock, check: db.check, log: () => {} })).rejects.toThrow(
      /Database did not answer within 60s \(\d+ attempts, last error: ECONNREFUSED\)/
    )
    // never sleeps past the 60 s budget
    expect(clock.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60_000)
    expect(clock.now()).toBeLessThanOrEqual(60_000)
  })

  it("names an error without a code by its class", async () => {
    const clock = fakeClock()
    const log: string[] = []
    let first = true
    const check = async () => {
      if (first) {
        first = false
        throw new TypeError("boom at postgresql://secret")
      }
    }
    await waitForDatabase({ ...clock, check, log: (l) => log.push(l) })
    expect(log[0]).toBe("db check 1: failed (TypeError), retrying in 1s")
  })
})
