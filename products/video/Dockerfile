FROM node:26-bookworm-slim AS dependencies
WORKDIR /srv/video
COPY package.json pnpm-lock.yaml ./
COPY vendor ./vendor
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global "$(node -p 'require("./package.json").packageManager')" --no-audit --no-fund && \
    pnpm install --prod --frozen-lockfile --ignore-scripts

FROM node:26-bookworm-slim
WORKDIR /srv/video
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* && mkdir data && chown node:node data
COPY --from=dependencies /srv/video/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
ENV HOST=0.0.0.0 PORT=4800 NODE_ENV=production PRODUCER_HEADLESS_SHELL_PATH=/usr/bin/chromium
EXPOSE 4800
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4800/healthz').then(r=>process.exit(r.ok?0:1))"
CMD ["node","src/main.ts"]
