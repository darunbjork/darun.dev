import type { FastifyInstance } from "fastify"
import { createIngestService } from "./ingest.service.js"
import { adminMutationGuards } from "../../middleware/admin-guards.js"
import { ok } from "../../utils/response.js"
import { ValidationError } from "../../utils/errors.js"

export async function ingestRoutes(fastify: FastifyInstance): Promise<void> {
  const ingest = createIngestService(fastify)

  // ! every admin mutation: JWT auth, then CSRF — in all environments
  const adminMutation = adminMutationGuards(fastify.csrfProtection)
  const adminOnly = { preHandler: adminMutation }

  fastify.post(
    "/api/v1/admin/rag/ingest/cv",
    adminOnly,
    async (request, reply) => {
      const data = await ingest.ingestCv()
      return reply.status(200).send(ok(data, request.correlationId))
    }
  )

  fastify.post(
    "/api/v1/admin/rag/ingest/project",
    adminOnly,
    async (request, reply) => {
      const body = request.body as { slug?: string } | undefined
      if (body === undefined || body.slug === undefined || body.slug.length === 0) {
        throw new ValidationError("slug is required")
      }
      const data = await ingest.ingestProject(body.slug)
      return reply.status(200).send(ok(data, request.correlationId))
    }
  )

  fastify.post(
    "/api/v1/admin/rag/ingest/readme",
    adminOnly,
    async (request, reply) => {
      const body = request.body as { fullName?: string } | undefined
      if (
        body === undefined ||
        body.fullName === undefined ||
        body.fullName.length === 0
      ) {
        throw new ValidationError("fullName is required")
      }
      const data = await ingest.ingestReadme(body.fullName)
      return reply.status(200).send(ok(data, request.correlationId))
    }
  )

  fastify.post(
    "/api/v1/admin/rag/ingest/all",
    adminOnly,
    async (request, reply) => {
      const data = await ingest.ingestAll()
      return reply.status(200).send(ok(data, request.correlationId))
    }
  )
}