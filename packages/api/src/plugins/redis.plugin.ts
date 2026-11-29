import fp from "fastify-plugin"
import type { FastifyPluginAsync } from "fastify"
import { Redis } from "ioredis"
import { env } from "../env.js"

declare module "fastify" {
  interface FastifyInstance {
    redis: Redis
  }
}

const redisPlugin: FastifyPluginAsync = async (fastify) => {
  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 3,
    lazyConnect: true,
    ...(env.REDIS_KEY_PREFIX ? { keyPrefix: env.REDIS_KEY_PREFIX } : {}),
  })

  await redis.connect()
  fastify.log.info("Redis connected")

  fastify.decorate("redis", redis)

  fastify.addHook("onClose", async () => {
    await redis.quit()
    fastify.log.info("Redis disconnected")
  })
}

export { redisPlugin }
export default fp(redisPlugin, { name: "redis" })