-- These three tables were only ever created with `prisma db push`, so a database
-- built from migrations (CI, a fresh restore) did not have them.
-- ! Every statement is idempotent: on a database where `db push` already created
-- ! them (production, local dev) this migration changes nothing.

-- pgvector for portfolio_embeddings.embedding
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "AtsSource" AS ENUM ('greenhouse', 'lever', 'ashby');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "portfolio_embeddings" (
    "id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "metadata" JSONB,
    "embedding" vector(768),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portfolio_embeddings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "cv_documents" (
    "id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cv_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "job_watchers" (
    "id" TEXT NOT NULL,
    "ats" "AtsSource" NOT NULL,
    "companySlug" TEXT NOT NULL,
    "displayName" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_watchers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "cv_documents_isActive_idx" ON "cv_documents"("isActive");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "job_watchers_enabled_idx" ON "job_watchers"("enabled");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "job_watchers_ats_companySlug_key" ON "job_watchers"("ats", "companySlug");
