// Which database URL the Prisma CLI (migrate) uses. The running app never calls this:
// it connects with DATABASE_URL directly (src/plugins/prisma.plugin.ts).
//
// ! Production DATABASE_URL is Supabase's transaction pooler (port 6543), where
// ! `prisma migrate` hangs. Migrations need the session pooler (port 5432) in
// ! MIGRATION_DATABASE_URL. Errors name the variable, never echo a URL.

type Env = Partial<Record<"NODE_ENV" | "DATABASE_URL" | "MIGRATION_DATABASE_URL", string>>

const TRANSACTION_POOLER_PORT = "6543"

function portOf(url: string): string | null {
  try {
    return new URL(url).port
  } catch {
    return null
  }
}

export function migrationDatabaseUrl(env: Env): string | undefined {
  const migration = env.MIGRATION_DATABASE_URL?.trim()
  if (migration !== undefined && migration.length > 0) {
    if (portOf(migration) === TRANSACTION_POOLER_PORT) {
      throw new Error(
        "MIGRATION_DATABASE_URL points at port 6543 (Supabase transaction pooler), where prisma migrate hangs. " +
          "Use the session pooler connection string (port 5432)."
      )
    }
    return migration
  }

  if (env.NODE_ENV === "production") {
    throw new Error(
      "MIGRATION_DATABASE_URL is not set. Production migrations must use the Supabase session pooler " +
        "(port 5432); DATABASE_URL is the transaction pooler (6543), where prisma migrate hangs. " +
        "Set it with: fly secrets set MIGRATION_DATABASE_URL=<session pooler URL>"
    )
  }

  const fallback = env.DATABASE_URL?.trim()
  return fallback !== undefined && fallback.length > 0 ? fallback : undefined
}
