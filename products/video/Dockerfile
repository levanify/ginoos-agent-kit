# Build it at the top of the repository: docker build --file products/video/Dockerfile .
FROM node:26-bookworm-slim AS dependencies
WORKDIR /repository
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
COPY scripts/deploy.mjs scripts/
COPY packages/ packages/
# The client of Agent Access, with the settings that its build uses.
COPY products/access/package.json products/access/tsconfig.json products/access/effect.json products/access/
COPY products/access/packages/client/ products/access/packages/client/
COPY products/video/ products/video/
# ONE_PART: the packages that it uses are built below, and the others not at all.
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global "$(node -p 'require("./package.json").packageManager')" --no-audit --no-fund && \
    ONE_PART=1 pnpm install --frozen-lockfile --filter "@agent-video/sdk..."
RUN pnpm --filter "@agent-video/sdk^..." run build && node scripts/deploy.mjs @agent-video/sdk /out

FROM node:26-bookworm-slim
WORKDIR /srv/video
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* && mkdir data && chown node:node data
COPY --from=dependencies /out/node_modules ./node_modules
COPY --from=dependencies --chown=node:node /out/package.json ./
COPY --chown=node:node products/video/src ./src
COPY --chown=node:node products/video/public ./public
ENV HOST=0.0.0.0 PORT=4800 NODE_ENV=production PRODUCER_HEADLESS_SHELL_PATH=/usr/bin/chromium
EXPOSE 4800
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4800/healthz').then(r=>process.exit(r.ok?0:1))"
CMD ["node","src/main.ts"]
