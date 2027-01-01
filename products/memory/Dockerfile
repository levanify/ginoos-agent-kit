# Build it at the top of the repository: docker build --file products/memory/Dockerfile .
FROM node:26-slim AS build
WORKDIR /repository
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
COPY scripts/deploy.mjs scripts/
COPY packages/ packages/
# The client of Agent Access, with the settings that its build uses.
COPY products/access/package.json products/access/tsconfig.json products/access/effect.json products/access/
COPY products/access/packages/client/ products/access/packages/client/
COPY products/memory/ products/memory/
# A corporate proxy CA can be supplied as a BuildKit secret. It never enters the image.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" && \
    pnpm install --frozen-lockfile --ignore-scripts --filter "agent-memory-sdk..."
RUN pnpm --filter "agent-memory-sdk^..." run build && pnpm --filter agent-memory-sdk run build && \
    node scripts/deploy.mjs agent-memory-sdk /out

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=7490
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
COPY --from=build /out/package.json /out/LICENSE ./
COPY --from=build /out/skills ./skills
COPY --from=build /out/models ./models
RUN ln -s /app/dist/cli.js /usr/local/bin/agent-memory && chmod +x dist/cli.js
USER node
EXPOSE 7490
HEALTHCHECK --interval=30s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["agent-memory", "serve"]
