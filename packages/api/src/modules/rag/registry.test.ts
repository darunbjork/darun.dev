import { describe, expect, it } from "vitest"
import {
  isRegisteredProject,
  isRegisteredRepo,
  loadRepoRegistry,
  selectIngestTargets,
  type RepoRegistry,
} from "./registry.js"

const gh = (repo: string) => `https://github.com/darunbjork/${repo}`
const registry: RepoRegistry = {
  "darun.dev": { url: gh("darun.dev"), aliases: ["darun-dev"] },
  quickserve: { url: gh("quickserve"), aliases: ["quickserve-1"] },
  DevQuiz: { url: gh("DevQuiz") },
}

describe("isRegisteredProject", () => {
  it("matches a registry key or one of its aliases, ignoring case", () => {
    expect(isRegisteredProject("darun.dev", registry)).toBe(true)
    expect(isRegisteredProject("darun-dev", registry)).toBe(true)
    expect(isRegisteredProject("quickserve-1", registry)).toBe(true)
    expect(isRegisteredProject("devquiz", registry)).toBe(true)
  })

  it("rejects slugs that are neither a key nor an alias", () => {
    for (const slug of ["darun-dev-portfolio", "filmwebbsida", "quickserve-2", ""]) {
      expect(isRegisteredProject(slug, registry), slug).toBe(false)
    }
  })
})

describe("isRegisteredRepo", () => {
  it("matches owner/repo against registry URLs, ignoring case", () => {
    expect(isRegisteredRepo("darunbjork/quickserve", registry)).toBe(true)
    expect(isRegisteredRepo("DarunBjork/devquiz", registry)).toBe(true)
  })

  it("does not treat an alias as a GitHub repo name", () => {
    expect(isRegisteredRepo("darunbjork/darun-dev", registry)).toBe(false)
    expect(isRegisteredRepo("darunbjork/darunbjork", registry)).toBe(false)
    expect(isRegisteredRepo("someone/quickserve", registry)).toBe(false)
  })
})

describe("selectIngestTargets", () => {
  it("keeps only registered project rows and registered README repos", () => {
    const targets = selectIngestTargets(
      [
        { slug: "darun-dev", repoUrl: gh("darun.dev") },
        { slug: "quickserve-1", repoUrl: gh("quickserve") },
        { slug: "netflixapp", repoUrl: gh("NetflixApp") },
        { slug: "darun-dev-portfolio", repoUrl: gh("darun.dev") },
        { slug: "darunbjork", repoUrl: gh("darunbjork") },
        { slug: "quickserve-1-copy", repoUrl: null },
      ],
      registry
    )
    expect(targets.projectSlugs).toEqual(["darun-dev", "quickserve-1"])
    // ! a README is ingested once per registered repo, whichever row points at it
    expect(targets.readmeFullNames).toEqual(["darunbjork/darun.dev", "darunbjork/quickserve"])
  })
})

describe("shipped registry", () => {
  const shipped = loadRepoRegistry()

  it("keeps darun-dev and QuickServe via aliases", () => {
    expect(isRegisteredProject("darun-dev", shipped)).toBe(true)
    expect(isRegisteredProject("quickserve-1", shipped)).toBe(true)
    expect(isRegisteredRepo("darunbjork/quickserve", shipped)).toBe(true)
  })

  it("does not register any source marked for deletion", () => {
    for (const slug of [
      "filmwebbsida",
      "netflixapp",
      "my-portfolio-os",
      "portfolio-ui",
      "darun-dev-portfolio",
      "darunbjork",
    ]) {
      expect(isRegisteredProject(slug, shipped), slug).toBe(false)
    }
    for (const repo of [
      "darunbjork/NetflixApp",
      "darunbjork/my-portfolio-os",
      "darunbjork/portfolio-ui",
      "darunbjork/darunbjork",
    ]) {
      expect(isRegisteredRepo(repo, shipped), repo).toBe(false)
    }
  })
})
