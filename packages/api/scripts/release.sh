#!/bin/sh
# Fly release_command: wait for the database, then run `prisma migrate deploy` once.
# Runs in the release machine from the image's /app (see packages/api/Dockerfile).
# Needs the MIGRATION_DATABASE_URL secret (Supabase session pooler, port 5432).
set -eu
cd "$(dirname "$0")/.."
exec node dist/release/release.js
