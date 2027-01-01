# The server, with the harness programs it runs. Build it yourself and keep it to yourself: Claude Code's licence
# does not let us, or you, publish an image that contains it.
# Build it at the top of the repository: docker build --file products/harness/Dockerfile .
# By digest, so the same commit always builds on the same base.
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS base

FROM base AS build
WORKDIR /repository
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
COPY scripts/slice.ts scripts/parts.ts scripts/
COPY packages/ packages/
# The client of Agent Access, with the settings that its build uses.
COPY products/access/package.json products/access/tsconfig.json products/access/effect.json products/access/
COPY products/access/packages/client/ products/access/packages/client/
COPY products/harness/ products/harness/
# ONE_PART: the packages that it uses are built below, and the others not at all.
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" && \
    ONE_PART=1 pnpm install --frozen-lockfile --filter . --filter "{packages/*}" --filter "@agent-access/client" && \
    pnpm --filter "{packages/*}" --filter "@agent-access/client" run build && \
    node scripts/slice.ts products/harness /out && \
    cd /out && pnpm install --prod --frozen-lockfile

FROM base
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app/products/harness
ENV ANTIGRAVITY_BINARY=/opt/antigravity/localharness
COPY products/harness/packages/harnesses/src/install-antigravity.ts products/harness/packages/harnesses/src/antigravity-binary.ts packages/harnesses/src/
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    node packages/harnesses/src/install-antigravity.ts "$ANTIGRAVITY_BINARY" \
    && install -d -o node -g node -m 700 /data

COPY --from=build /out /app

ENV NODE_ENV=production HOST=0.0.0.0 PORT=4700 HARNESS_DATA_DIR=/data
USER node
EXPOSE 4700
HEALTHCHECK --interval=30s --timeout=3s --start-period=60s --start-interval=1s \
  CMD node -e 'fetch(`http://127.0.0.1:${process.env.PORT}/healthz`).then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1))'
CMD ["node", "packages/server/src/main.ts"]
