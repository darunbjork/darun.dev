import type { FastifyInstance, FastifyPluginAsync, FastifyReply } from "fastify"
import { adminMutationGuards } from "../../middleware/admin-guards.js"
import { ok } from "../../utils/response.js"
import { PitchService } from "./pitch.service.js"

const pitchRoutes: FastifyPluginAsync = async (
  fastify: FastifyInstance,
): Promise<void> => {
  const service = new PitchService(fastify)

  // ! every admin mutation: JWT auth, then CSRF — in all environments
  const adminMutation = adminMutationGuards(fastify.csrfProtection)
  fastify.post<{ Body: { jdText: string } }>(
    "/api/v1/admin/pitch/generate",
    {
      preHandler: adminMutation,
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
      schema: {
        body: {
          type: "object",
          required: ["jdText"],
          properties: {
            jdText: { type: "string", minLength: 1, maxLength: 10000 },
          },
        },
      },
    },
    async (request, reply): Promise<FastifyReply> => {
      const data = await service.generate(request.body.jdText)
      return reply.status(200).send(ok(data, request.correlationId))
    },
  )
}

export { pitchRoutes }
