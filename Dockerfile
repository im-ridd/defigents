# syntax=docker/dockerfile:1
# DeFiGents images (ADR 0013). Two targets:
# - node-app: API, worker and the database tools; TypeScript runs as is (Node type stripping).
# - web: the Next.js standalone server.
# Built by GitHub Actions (deploy.yml) or, as a fallback, on the VPS by deploy/deploy.sh.
# Secrets are never part of an image (.dockerignore).

ARG NODE_IMAGE=node:24.13.1-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    npm_config_store_dir=/pnpm/store \
    CI=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
# Dependencies first, from the lockfile only: this layer is reused while the lockfile does not change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch --frozen-lockfile

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile --offline
ENV NEXT_STANDALONE=1 \
    NEXT_TELEMETRY_DISABLED=1 \
    API_INTERNAL_URL=http://api:3001
RUN pnpm --filter @defigents/web build

FROM base AS node-deps
COPY . .
# Production dependencies of the services that run from this image, and nothing else: the virtual
# store left by `pnpm fetch` holds every package, and the lint config package pulls in Next.js.
RUN rm -rf node_modules \
    && pnpm install --frozen-lockfile --offline --prod \
      --filter "@defigents/api..." --filter "@defigents/worker..." --filter "@defigents/db..." \
      --filter "!@defigents/config"

# Clean runtime: the sources and their node_modules, without the pnpm store of the build stages.
FROM ${NODE_IMAGE} AS node-app
ENV NODE_ENV=production
WORKDIR /app
COPY --from=node-deps /app ./
# The commit the image was built from, shown on the admin page (ADR 0031); last, so it never busts the cache.
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
USER node

FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
# Static files (app icons): the standalone server serves them but does not copy them itself.
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
