# Build it at the top of the repository: docker build --file products/whiteboard/Dockerfile .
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
COPY products/whiteboard/ products/whiteboard/
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" && \
    sh scripts/install.sh products/whiteboard && \
    pnpm -C products/whiteboard run build && \
    node scripts/slice.ts products/whiteboard /out && \
    cd /out && pnpm install --prod --frozen-lockfile

FROM base
# A SQLite file of an earlier version is copied to TMPDIR while its data moves.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4400 DATABASE=/data/whiteboard.db TMPDIR=/data
WORKDIR /app/products/whiteboard
COPY --from=build /out /app
# Only this folder is written to. The rest can be read-only.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 4400
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --start-interval=1s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "app/src/main.ts"]
