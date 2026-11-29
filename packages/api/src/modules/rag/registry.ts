// The portfolio-context.json "repos" registry decides what the chatbot may know.
// RAG ingest, the GitHub webhook and the orphan report all ask it the same two
// questions: is this project row registered, and is this GitHub repo registered.
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { repoKey } from "../projects/project-corrections.js"

// ! aliases are DB project slugs that differ from the repo name (darun.dev ↔ darun-dev).
// ! They match project rows only, never GitHub repo names.
export type RepoRegistry = Record<string, { url: string; aliases?: string[] }>

const __dirname = dirname(fileURLToPath(import.meta.url))

export function parseGithubFullName(repoUrl: string | null | undefined): string | null {
  if (repoUrl === null || repoUrl === undefined || repoUrl.length === 0) {
    return null
  }

  const clean = repoUrl.trim().replace(/\.git\/?$/i, "")

  try {
    const url = new URL(clean)
    if (url.hostname.toLowerCase() !== "github.com") return null
    const path = url.pathname.replace(/^\/+/, "").replace(/\/+$/, "")
    return path.length > 0 ? path : null
  } catch {
    const normalized = clean.replace(/^https?:\/\/github\.com\//i, "")
    const trimmed = normalized.replace(/\/+$/, "")
    return trimmed.includes("/") ? trimmed : null
  }
}

export function loadRepoRegistry(
  path: string = join(__dirname, "../chat/portfolio-context.json")
): RepoRegistry {
  const parsed = JSON.parse(readFileSync(path, "utf-8")) as { repos?: RepoRegistry }
  if (parsed.repos === undefined || Object.keys(parsed.repos).length === 0) {
    throw new Error(`${path} has no "repos" registry`)
  }
  return parsed.repos
}

export function isRegisteredProject(slug: string, registry: RepoRegistry): boolean {
  const wanted = slug.toLowerCase()
  if (wanted.length === 0) return false
  return Object.entries(registry).some(
    ([name, repo]) =>
      name.toLowerCase() === wanted || (repo.aliases ?? []).some((a) => a.toLowerCase() === wanted)
  )
}

export function isRegisteredRepo(fullName: string, registry: RepoRegistry): boolean {
  const key = repoKey(`https://github.com/${fullName}`)
  if (key === null) return false
  return Object.values(registry).some((repo) => repoKey(repo.url) === key)
}

/** Which project rows and README repos ingestAll may embed. */
export function selectIngestTargets(
  projects: { slug: string; repoUrl: string | null }[],
  registry: RepoRegistry
): { projectSlugs: string[]; readmeFullNames: string[] } {
  const projectSlugs: string[] = []
  const readmes = new Map<string, string>()

  for (const project of projects) {
    if (isRegisteredProject(project.slug, registry)) projectSlugs.push(project.slug)

    // ! README gating is by repo alone; one README per repo, however many rows point at it
    const fullName = parseGithubFullName(project.repoUrl)
    if (fullName === null) continue
    const key = fullName.toLowerCase()
    if (isRegisteredRepo(fullName, registry) && !readmes.has(key)) readmes.set(key, fullName)
  }

  return { projectSlugs, readmeFullNames: [...readmes.values()] }
}
