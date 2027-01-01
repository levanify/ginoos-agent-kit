# Build it at the top of the repository: docker build --file products/tables/Dockerfile .
# By digest, so the same commit always builds on the same base. For security fixes, take the new digest
# of node:26-alpine from https://hub.docker.com/_/node/tags now and then.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base

FROM base AS build
WORKDIR /repository
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
COPY scripts/ scripts/
COPY packages/ packages/
# The client of Agent Access, with the settings that its build uses.
COPY products/access/package.json products/access/tsconfig.json products/access/effect.json products/access/
COPY products/access/packages/client/ products/access/packages/client/
COPY products/tables/ products/tables/
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" && \
    sh scripts/install.sh products/tables && \
    pnpm -C products/tables run build && \
    node scripts/slice.ts products/tables /out && \
    cd /out && pnpm install --prod --frozen-lockfile

FROM base
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4500 DATABASE=/data/tables.db
WORKDIR /app/products/tables
COPY --from=build /out /app
# Only this folder is written to, and nothing is with DATABASE_URL and LINK_SECRET. The rest can be read-only.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 4500
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --start-interval=1s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "app/src/main.ts"]
