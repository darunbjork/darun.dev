import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, it, expect } from "vitest"
import { getFallbackReply } from "./fallback.service.js"
import { parseTech } from "./tech-stack.js"

const site = {
  aboutSubtitle: "Full-stack AI engineer · Stockholm · Open to roles",
  aboutParagraphs: [
    "Recently shipped **darun.dev**, a portfolio platform with hybrid RAG chat.",
    "Now building **LIA App** — internships in Sweden, built on the Arbetsförmedlingen API.",
  ],
}

describe("current-work fallback (site copy)", () => {
  it("answers what Darun is building from the site copy", () => {
    const out = getFallbackReply("What are you working on right now?", {
      site,
    })

    expect(out).not.toBeNull()
    expect(out?.reply).toContain("LIA App")
    expect(out?.reply).toContain("Cached answer")
    expect(out?.reply).not.toContain("**")
  })

  it("matches LIA App and Arbetsförmedlingen questions", () => {
    expect(getFallbackReply("Tell me about LIA App", { site })?.reply).toContain(
      "LIA App"
    )
    expect(
      getFallbackReply("Hur fungerar integrationen med Arbetsförmedlingen?", {
        site,
      })?.reply
    ).toContain("Arbetsförmedlingen")
  })

  it("serves the cached catch-all when there is no site copy", () => {
    const out = getFallbackReply("what are you working on", {})

    expect(out?.reply).toContain("Cached answer")
    expect(out?.reply).toContain("at capacity")
  })

  it("answers the 'one standout app' question without Gemini", () => {
    const out = getFallbackReply(
      "What is one App, that make Darun standout from other Developers?",
      { site }
    )

    expect(out?.reply).toContain("hybrid RAG chat")
    expect(out?.reply).toContain("Cached answer")
  })

  it("answers 'what recent app is Darun building' from the site copy", () => {
    const out = getFallbackReply(
      "What is the recent App that Darun is building?",
      { site }
    )

    expect(out?.reply).toContain("hybrid RAG chat")
    expect(out?.reply).toContain("LIA App")
    expect(out?.reply).toContain("Cached answer")
  })

  it("does not shadow availability or project answers", () => {
    expect(
      getFallbackReply("Are you available for hire?", { site })?.reply
    ).toContain("Immediately available")
  })

  it("answers 'Brief me on Darun?' from the cached profile", () => {
    const out = getFallbackReply("Brief me on Darun?", {
      profile: {
        name: "Darun Mustafa",
        title: "Full-Stack & AI Developer",
        bio: "Backend & AI engineer building production-grade systems.",
      },
    })

    expect(out?.reply).toContain("Darun Mustafa")
    expect(out?.reply).toContain("Backend & AI engineer")
    expect(out?.reply).toContain("Cached answer")
  })
})

describe("retired darun-dev-portfolio project", () => {
  const shipped = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), "portfolio-context.json"), "utf-8")
  ) as Parameters<typeof getFallbackReply>[1] & { projects: { slug: string; title: string }[] }

  it("is no longer in the static project list", () => {
    expect(shipped.projects.map((p) => p.slug)).not.toContain("darun-dev-portfolio")
    expect(JSON.stringify(shipped)).not.toContain("darun.dev Portfolio Platform")
  })

  it("is not served by the fallback for questions about this site", () => {
    for (const q of ["Tell me about darun.dev", "How was this site built?", "What is this portfolio platform?"]) {
      const reply = getFallbackReply(q, shipped)?.reply ?? ""
      expect(reply, q).not.toContain("darun.dev Portfolio Platform")
    }
  })

  it("is not referenced by the fallback code", () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fallback.service.ts"), "utf-8")
    expect(source).not.toContain("darun-dev-portfolio")
  })
})

describe("'about this site' fallback", () => {
  const dir = dirname(fileURLToPath(import.meta.url))
  // the context as chat.service builds it: repos + stack come through parseTech
  const raw = JSON.parse(readFileSync(join(dir, "portfolio-context.json"), "utf-8")) as Record<string, unknown>
  const shipped = { ...raw, ...parseTech(raw) } as Parameters<typeof getFallbackReply>[1]

  it.each(["Tell me about darun.dev", "How was this site built?", "What is this portfolio platform?", "what's darun-dev?"])(
    "answers %j from the darun.dev registry entry",
    (q) => {
      const reply = getFallbackReply(q, shipped)?.reply ?? ""
      expect(reply).toContain("https://github.com/darunbjork/darun.dev")
      expect(reply).toContain("https://darun-dev.pages.dev")
      expect(reply).toMatch(/shipped/i)
      for (const tech of ["Fastify", "pgvector", "React", "Fly.io"]) expect(reply).toContain(tech)
    }
  )

  it("lists only technologies the darun.dev repo proves", () => {
    const reply = getFallbackReply("Tell me about this site", shipped)?.reply ?? ""
    // proven by other repos only
    for (const other of ["whisper.cpp", "Kafka", "MQTT"]) expect(reply).not.toContain(other)
  })

  it("does not fire on words that merely start with 'dev'", () => {
    const reply = getFallbackReply("What does darun develop?", shipped)?.reply ?? ""
    expect(reply).not.toContain("https://github.com/darunbjork/darun.dev")
  })

  it("falls through when the registry has no darun.dev entry", () => {
    const reply = getFallbackReply("Tell me about this site", { ...shipped, repos: {} } as typeof shipped)?.reply ?? ""
    expect(reply).not.toContain("https://github.com/darunbjork/darun.dev")
  })
})

describe("location fallback matches whole words", () => {
  const dir = dirname(fileURLToPath(import.meta.url))
  const ctx = JSON.parse(readFileSync(join(dir, "portfolio-context.json"), "utf-8")) as Parameters<typeof getFallbackReply>[1]

  const locationAnswer = (ctx as { faqs: { q: string; a: string }[] }).faqs.find((f) => f.q.toLowerCase().includes("based"))!.a

  it("still answers location questions with the location FAQ", () => {
    for (const q of ["Where are you located?", "Which city are you based in?", "Var bor du, vilken ort?"]) {
      expect(getFallbackReply(q, ctx)?.reply, q).toContain(locationAnswer)
    }
  })

  it("does not answer location for words that only contain a keyword ('portfolio' ⊃ 'ort')", () => {
    for (const q of ["Where can I see your portfolio?", "Where do you report bugs?", "Where did you deliver this?"]) {
      expect(getFallbackReply(q, ctx)?.reply ?? "", q).not.toContain(locationAnswer)
    }
  })
})
