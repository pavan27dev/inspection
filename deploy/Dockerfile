# syntax=docker/dockerfile:1
#
# Builds the two images the installation runs:
#   api  the NestJS API, with Chromium and fonts for printing the PDF reports
#   web  the built web app, served by Caddy, which also provides HTTPS and passes /api to the API
#
# Build from the project folder:  docker compose -f deploy/docker-compose.yml build

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /repo

# --- Install and build everything once ---------------------------------------
FROM base AS build
# Dependency lists first, so this slow layer is reused until a dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY packages packages
COPY apps apps
RUN pnpm --filter @hi/contracts build
# Generating the database client reads DATABASE_URL but never connects during a build.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm --filter @hi/api build
RUN pnpm --filter @hi/web build

# --- API ----------------------------------------------------------------------
FROM base AS api
# Chromium prints the reports. The fonts are the ones the report asks for (Liberation Sans stands
# in for Arial) plus Noto for Indian scripts and symbols, so names and remarks never print as boxes.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core fonts-noto-color-emoji ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    REPORT_BROWSER_PATH=/usr/bin/chromium \
    REPORT_BROWSER_NO_SANDBOX=true \
    STORAGE_DRIVER=local \
    STORAGE_LOCAL_DIR=/data/storage \
    PORT=4000
COPY --from=build --chown=node:node /repo /repo
# The API runs as an ordinary user. Uploaded files live in /data/storage, which the
# compose file keeps on a volume so they survive a new image.
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
WORKDIR /repo/apps/api
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
# tini passes the stop signal on, so the API finishes what it is doing before it exits.
ENTRYPOINT ["tini", "--"]
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && ./node_modules/.bin/tsx prisma/seed.ts && node dist/main.js"]

# --- Web and HTTPS --------------------------------------------------------------
FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv
