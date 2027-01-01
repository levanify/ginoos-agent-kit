# The harnesses and the worker that drives them. Build it yourself with `pnpm build-sandbox`:
# Claude Code's licence does not let us publish an image that contains it.
FROM node:26-bookworm-slim AS base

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
    cd /out && pnpm install --prod --frozen-lockfile --filter . --filter "@levanify/harness-adapters..."

FROM base
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates git python3 ripgrep \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app/products/harness
ENV ANTIGRAVITY_BINARY=/opt/antigravity/localharness
COPY products/harness/packages/harnesses/src/install-antigravity.ts products/harness/packages/harnesses/src/antigravity-binary.ts packages/harnesses/src/
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    node packages/harnesses/src/install-antigravity.ts "$ANTIGRAVITY_BINARY" \
    && install -d -o 1000 -g 1000 /workspace /home/agent

COPY --from=build /out /app

ENTRYPOINT ["node", "/app/products/harness/packages/harnesses/src/sandbox/worker.ts"]
