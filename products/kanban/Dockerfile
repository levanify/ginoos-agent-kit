FROM node:26-bookworm-slim AS build
WORKDIR /kanban
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor/ vendor/
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" && \
    pnpm install --frozen-lockfile
COPY effect.json tsconfig.json build.mjs ./
COPY src/ src/
COPY web/ web/
RUN pnpm build && pnpm prune --prod

FROM node:26-bookworm-slim
WORKDIR /kanban
COPY --from=build /kanban/dist dist/
COPY --from=build /kanban/node_modules node_modules/
COPY package.json ./
RUN mkdir data && chown node:node data
# Without DATABASE_URL the boards are in this folder. Mount a volume on /kanban/data to keep them.
ENV HOST=0.0.0.0 KANBAN_DB=data/boards
USER node
EXPOSE 4610
CMD ["node","dist/server.js"]
