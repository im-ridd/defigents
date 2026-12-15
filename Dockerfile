# syntax=docker/dockerfile:1
# DeFiGents images (ADR 0013). Three targets:
# - node-app: API, worker, engine and the database tools; TypeScript runs as is (Node type stripping).
# - web: the Next.js standalone server.
# - signer: the signer of the managed wallets (ADR 0039, 0041), with only its own code.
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
      --filter "@defigents/api..." --filter "@defigents/worker..." --filter "@defigents/engine..." \
      --filter "@defigents/db..." \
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

# Signer: its sources without tests and its production dependencies, nothing else (it imports no
# workspace package). pnpm's state files carry timestamps and the whole lockfile: removed, so the
# content below depends only on what the signer runs.
FROM base AS signer-deps
COPY . .
RUN rm -rf node_modules \
    && pnpm install --frozen-lockfile --offline --prod --filter "@defigents/signer" \
    && rm -f node_modules/.modules.yaml node_modules/.pnpm/lock.yaml node_modules/.pnpm-workspace-state*.json \
    && find apps/signer/src -name '*.test.ts' -delete

FROM ${NODE_IMAGE} AS signer
ENV NODE_ENV=production
WORKDIR /app
COPY --from=signer-deps /app/node_modules ./node_modules
COPY --from=signer-deps /app/apps/signer/package.json ./apps/signer/package.json
COPY --from=signer-deps /app/apps/signer/node_modules ./apps/signer/node_modules
COPY --from=signer-deps /app/apps/signer/src ./apps/signer/src
# Hash of everything the signer runs, independent of build times: the deploy restarts the signer
# only when it changes (a restart locks the signer until the operator unlocks it, ADR 0041).
RUN tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf - -C /app . \
    | sha256sum | cut -d' ' -f1 >/signer-content.sha256
USER node
CMD ["node", "apps/signer/src/main.ts"]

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
