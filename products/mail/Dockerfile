# Build it at the top of the repository: docker build --file products/mail/Dockerfile .
FROM node:26-bookworm-slim AS build
WORKDIR /repository
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
COPY scripts/deploy.mjs scripts/
COPY packages/database/ packages/database/
# The client of Agent Access, with the settings that its build uses.
COPY products/access/package.json products/access/tsconfig.json products/access/effect.json products/access/
COPY products/access/packages/client/ products/access/packages/client/
COPY products/mail/ products/mail/
# ONE_PART: the packages that it uses are built below, and the others not at all.
RUN --mount=type=secret,id=ca if [ -r /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; npm install --global "$(node -p 'require("./package.json").packageManager')" && ONE_PART=1 pnpm install --frozen-lockfile --filter "agent-mail-sdk..."
RUN pnpm --filter "agent-mail-sdk^..." run build && pnpm --filter agent-mail-sdk run build && \
    node scripts/deploy.mjs agent-mail-sdk /out

FROM node:26-bookworm-slim
WORKDIR /app
COPY --chown=node:node --from=build /out/node_modules ./node_modules
COPY --chown=node:node --from=build /out/package.json ./
COPY --chown=node:node --from=build /repository/products/mail/dist ./dist
COPY --chown=node:node products/mail/src ./src
RUN mkdir /app/data && chown node:node /app/data
USER node
ENV HOST=0.0.0.0 PORT=3000
EXPOSE 3000
CMD ["node","src/main.ts"]
