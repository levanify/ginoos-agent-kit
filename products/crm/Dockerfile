FROM node:26-bookworm-slim AS build
WORKDIR /crm
COPY package.json pnpm-lock.yaml ./
COPY vendor/ vendor/
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" && \
    pnpm install --frozen-lockfile
COPY tsconfig*.json effect.json ./
COPY src/ src/
COPY app/ app/
RUN pnpm build && pnpm prune --prod

FROM node:26-bookworm-slim
WORKDIR /crm
COPY --from=build /crm/dist dist/
COPY --from=build /crm/node_modules node_modules/
COPY --chown=node:node package.json ./
RUN mkdir data && chown node:node data
ENV HOST=0.0.0.0
USER node
EXPOSE 4620
CMD ["node","dist/src/server.js"]
