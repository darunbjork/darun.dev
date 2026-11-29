// Vitest global setup/teardown: deletes the keys this test run wrote to Redis.
// The per-run prefix comes from vitest.config.ts.
import { Redis } from "ioredis"
import { assertLocalTestEnv } from "./helpers/test-env-guard.js"

export function setup(): void {
  const prefix = process.env.REDIS_KEY_PREFIX
  if (prefix === undefined || !prefix.startsWith("test:")) {
    throw new Error("REDIS_KEY_PREFIX must be a test: prefix (set in vitest.config.ts)")
  }
}

export async function teardown(): Promise<void> {
  const prefix = process.env.REDIS_KEY_PREFIX
  if (prefix === undefined || !prefix.startsWith("test:")) return
  // ! same guard as the tests: never touch a non-local Redis
  assertLocalTestEnv()

  const redis = new Redis(process.env.REDIS_URL!, { lazyConnect: true })
  await redis.connect()
  try {
    let cursor = "0"
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 500)
      if (keys.length > 0) await redis.del(...keys)
      cursor = next
    } while (cursor !== "0")
  } finally {
    await redis.quit()
  }
}
