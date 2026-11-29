FROM node:22-alpine AS builder

WORKDIR /app

RUN npm install -g pnpm@9.15.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/api/package.json packages/api/
COPY packages/web/package.json packages/web/

RUN pnpm install --frozen-lockfile

COPY packages/shared-types packages/shared-types
COPY packages/api packages/api

RUN pnpm --filter=@darun/shared-types build

ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"
RUN pnpm --filter=@darun/api exec prisma generate
RUN pnpm --filter=@darun/api build

RUN mkdir -p packages/api/dist/modules/chat \
  && cp packages/api/src/modules/chat/portfolio-context.json packages/api/dist/modules/chat/portfolio-context.json 2>/dev/null || true

# ! deploy copies the whole package (dist, prisma/migrations, prisma.config.ts,
# ! src/release, scripts/release.sh) plus prod dependencies, including the prisma CLI
# ! used by the release_command. No extra copies: they nested as dist/dist, prisma/prisma.
RUN pnpm --filter=@darun/api deploy --prod /app/deploy \
  && test -f /app/deploy/dist/release/release.js \
  && test -x /app/deploy/node_modules/.bin/prisma \
  && test -d /app/deploy/prisma/migrations \
  && test -f /app/deploy/scripts/release.sh

FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY --from=builder /app/deploy ./

# ! Run as the image's unprivileged `node` user: the app (CMD) and Fly's release_command
# ! both use this. /app stays root-owned, so the process can read but not modify its code.
USER node

EXPOSE 8080

CMD ["node", "dist/app.js"]