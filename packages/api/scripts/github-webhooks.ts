// Ensures every repo in the portfolio-context.json registry has exactly one GitHub webhook
// to the production API: push events only, JSON, signed with GITHUB_WEBHOOK_SECRET.
// Dry run by default (create/update/ok per repo); --apply writes.
//
// Usage: pnpm --filter @darun/api webhooks:sync [-- --apply] [-- --reset-secret] [-- --url=<url>]
// Env:   GITHUB_WEBHOOK_SECRET  required with --apply; must equal the Fly secret of the same name
//        GITHUB_TOKEN           optional; otherwise the token from `gh auth token` is used
// ! Prints repo names and actions only — never the secret or the token.
import { execFileSync } from "node:child_process"
import { loadRepoRegistry } from "../src/modules/rag/registry.js"
import {
  DEFAULT_WEBHOOK_URL,
  createGithubHooksApi,
  registryRepos,
  syncWebhooks,
} from "../src/modules/github/webhook-sync.js"

function parseArgs(argv: string[]): { apply: boolean; resetSecret: boolean; url: string } {
  let url = DEFAULT_WEBHOOK_URL
  for (const arg of argv) {
    if (arg === "--apply" || arg === "--reset-secret") continue
    if (arg.startsWith("--url=")) url = arg.slice("--url=".length)
    else throw new Error(`Unknown argument: ${arg}`)
  }
  if (!url.startsWith("https://")) throw new Error("--url must be https://")
  return { apply: argv.includes("--apply"), resetSecret: argv.includes("--reset-secret"), url }
}

function githubToken(): string {
  const fromEnv = process.env.GITHUB_TOKEN?.trim()
  if (fromEnv) return fromEnv
  try {
    // ! captured, never echoed
    const token = execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
    if (token.length > 0) return token
  } catch {
    // fall through
  }
  throw new Error("No GitHub token: set GITHUB_TOKEN or log in with `gh auth login`")
}

async function main(): Promise<number> {
  const { apply, resetSecret, url } = parseArgs(process.argv.slice(2).filter((a) => a !== "--"))
  const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim() || undefined
  const repos = registryRepos(loadRepoRegistry())

  console.log(`mode: ${apply ? "APPLY" : "dry run"} · target: ${url} · events: push · ${repos.length} repo(s)`)
  if (!apply && secret === undefined) console.log("(GITHUB_WEBHOOK_SECRET not set — fine for a dry run, required for --apply)")
  console.log("")

  const plans = await syncWebhooks({
    repos,
    api: createGithubHooksApi(githubToken()),
    url,
    secret,
    apply,
    resetSecret,
    log: (line) => console.log(line),
  })

  const count = (a: string) => plans.filter((p) => p.action === a).length
  console.log(
    `\ncreate ${count("create")} · update ${count("update")} · ok ${count("ok")} · duplicate ${count("duplicate")} · error ${count("error")}`
  )
  if (!apply) console.log("Dry run — nothing written. Re-run with --apply to write.")
  console.log("Note: GitHub never returns a stored secret; an 'ok' hook's secret is not verified (use --reset-secret).")
  return count("error") + count("duplicate") > 0 ? 1 : 0
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
