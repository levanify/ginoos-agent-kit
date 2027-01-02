# Build it at the top of the repository: docker build --file products/template/Dockerfile .
# By digest, so that the same commit always builds on the same base. Dependabot brings the new one.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /repository
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"
COPY scripts/deploy.mjs scripts/
COPY packages/ packages/
# The client of Agent Access, with the settings that its build uses.
COPY products/access/package.json products/access/tsconfig.json products/access/
COPY products/access/packages/client/ products/access/packages/client/
COPY products/template/ products/template/
# ONE_PART: the packages that it uses are built below, and the others not at all.
RUN ONE_PART=1 pnpm install --frozen-lockfile --filter "agent-notes..." && pnpm --filter "agent-notes^..." run build && \
    node scripts/deploy.mjs agent-notes /out

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
WORKDIR /app
COPY --from=build /out ./
# Only this folder is written to. The rest can be read-only.
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4700 DATABASE_URL=/data/notes
USER node
EXPOSE 4700
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --start-interval=1s \
  CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/healthz" || exit 1
CMD ["node", "src/main.ts"]
