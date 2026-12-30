FROM node:24-bookworm-slim AS build
WORKDIR /crm
COPY package*.json ./
COPY vendor/ vendor/
RUN --mount=type=secret,id=ca if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; npm ci --no-audit
COPY tsconfig.json ./
COPY src/ src/
COPY app/ app/
RUN npm run build && npm prune --omit=dev --no-audit

FROM node:24-bookworm-slim
WORKDIR /crm
COPY --from=build /crm/dist dist/
COPY --from=build /crm/node_modules node_modules/
COPY --chown=node:node package.json ./
RUN mkdir data && chown node:node data
ENV HOST=0.0.0.0
USER node
EXPOSE 4600
CMD ["node","dist/src/server.js"]
