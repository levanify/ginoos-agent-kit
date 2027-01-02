# Build it at the top of the repository: docker build --file products/crm/Dockerfile .
FROM node:26-bookworm-slim AS build
WORKDIR /repository
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
COPY scripts/deploy.mjs scripts/
COPY packages/ packages/
# The client of Agent Access, with the settings that its build uses.
COPY products/access/package.json products/access/tsconfig.json products/access/
COPY products/access/packages/client/ products/access/packages/client/
COPY products/crm/ products/crm/
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
# ONE_PART: the packages that it uses are built below, and the others not at all.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" && \
    ONE_PART=1 pnpm install --frozen-lockfile --filter "agent-crm-sdk..."
RUN pnpm --filter "agent-crm-sdk^..." run build && pnpm --filter agent-crm-sdk run build && \
    node scripts/deploy.mjs agent-crm-sdk /out

FROM node:26-bookworm-slim
WORKDIR /crm
COPY --from=build /out/dist dist/
COPY --from=build /out/node_modules node_modules/
COPY --from=build --chown=node:node /out/package.json ./
RUN mkdir data && chown node:node data
ENV HOST=0.0.0.0
USER node
EXPOSE 4620
CMD ["node","dist/src/server.js"]
