import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Redis } from "ioredis"
import { app } from "./setup.js"
import { TOKEN_BUDGET, utcDateKey } from "../modules/chat/cost-limits.js"
import { checkTokenBudget } from "../utils/token-budget.js"

// ! A raw, unprefixed client: what a dev server or an earlier test run leaves behind.
// ! The leftover key is restored afterwards so local dev counters are untouched.
const raw = new Redis(process.env.REDIS_URL!, { lazyConnect: true })
const leftoverKey = `tokens:global:${utcDateKey()}`
let previous: string | null = null

beforeAll(async () => {
  await raw.connect()
  previous = await raw.get(leftoverKey)
  await raw.set(leftoverKey, String(TOKEN_BUDGET.globalDay * 10))
})

afterAll(async () => {
  if (previous === null) await raw.del(leftoverKey)
  else await raw.set(leftoverKey, previous, "KEEPTTL")
  await raw.quit()
})

describe("test Redis isolation", () => {
  it("prefixes every key the app writes with a per-run test prefix", async () => {
    const prefix = app.redis.options.keyPrefix
    expect(prefix).toMatch(/^test:[\w-]+:$/)
    await app.redis.set("isolation-probe", "1", "EX", 60)
    expect(await raw.get(`${prefix}isolation-probe`)).toBe("1")
    expect(await raw.get("isolation-probe")).toBeNull()
  })

  it("ignores a leftover over-cap global counter in the shared local Redis", async () => {
    const result = await checkTokenBudget(app, {
      sessionId: `isolation-${Date.now()}`,
      ip: "198.51.100.7",
      estimatedTokens: 1_000,
    })
    expect(result).toEqual({ allowed: true })
  })
})
