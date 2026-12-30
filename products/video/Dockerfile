FROM node:24-bookworm-slim
WORKDIR /srv/video
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir data && chown node:node data \
    && npm install -g pnpm@10.11.1
COPY package.json pnpm-lock.yaml ./
COPY vendor ./vendor
RUN pnpm install --prod --frozen-lockfile --ignore-scripts
RUN chmod a+r package.json
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
ENV HOST=0.0.0.0 PORT=4800 NODE_ENV=production PRODUCER_HEADLESS_SHELL_PATH=/usr/bin/chromium
EXPOSE 4800
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4800/healthz').then(r=>process.exit(r.ok?0:1))"
CMD ["node","src/main.ts"]
