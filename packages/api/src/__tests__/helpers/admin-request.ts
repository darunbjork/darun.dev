import type { FastifyInstance } from "fastify"

/**
 * Auth + CSRF for an admin mutation in app.inject, as the web client sends them:
 * the JWT `token` cookie, the signed `_csrf` cookie from GET /api/v1/csrf, and the
 * matching x-csrf-token header. CSRF is enforced in every environment.
 */
export async function adminMutation(
  app: FastifyInstance,
  adminToken: string
): Promise<{ cookies: Record<string, string>; headers: Record<string, string> }> {
  const res = await app.inject({ method: "GET", url: "/api/v1/csrf" })
  const csrfCookie = res.cookies.find((c) => c.name === "_csrf")
  if (csrfCookie === undefined) throw new Error("GET /api/v1/csrf did not set the _csrf cookie")
  const csrfToken = res.json<{ data: { csrfToken: string } }>().data.csrfToken
  return {
    cookies: { token: adminToken, _csrf: csrfCookie.value },
    headers: { "x-csrf-token": csrfToken },
  }
}
