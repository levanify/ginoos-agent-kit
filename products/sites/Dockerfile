# Build it at the top of the repository: docker build --file products/sites/Dockerfile .
# By digest, so the same commit always builds on the same base. For security fixes, take the new digest
# of node:26-alpine from https://hub.docker.com/_/node/tags now and then.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base

FROM base AS build
WORKDIR /repository
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
COPY packages/ packages/
# The client of Agent Access, with the settings that its build uses.
COPY products/access/package.json products/access/tsconfig.json products/access/effect.json products/access/
COPY products/access/packages/client/ products/access/packages/client/
COPY products/sites/ products/sites/
# ONE_PART: the packages that it uses are built below, and the others not at all.
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" && \
    ONE_PART=1 pnpm install --frozen-lockfile --filter "@agent-sites/node..."
# What core and client build is in the repository.
RUN pnpm --filter @agent-kit/product --filter @agent-kit/database --filter @agent-access/client --filter @agent-sites/node run build

FROM base
# Amazon RDS signs with its own authority, which Node does not know. Node adds this to its list.
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem
ENV NODE_ENV=production \
    DATA_DIR=/data \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem
WORKDIR /app
COPY --from=build /repository/products/sites/targets/node/dist/main.js main.mjs
# Only this folder is written to, and only with SQLite or BLOBS=files. The rest can be read-only.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --start-interval=1s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-8787}/healthz" || exit 1
CMD ["node", "main.mjs"]
