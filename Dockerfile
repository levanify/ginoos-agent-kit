# By digest, so the same commit always builds on the same base.
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /srv/kit
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json effect.json ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"
COPY scripts/deploy.mjs ./scripts/
COPY products/access/package.json products/access/tsconfig.json products/access/effect.json products/access/
COPY products/access/packages/client ./products/access/packages/client
COPY packages ./packages
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@agent-kit/server..." && pnpm --filter "@agent-kit/server^..." run build
COPY src ./src
# Only what the server needs: packages/database is for the products.
RUN node scripts/deploy.mjs @agent-kit/server /out

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
WORKDIR /srv/kit
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/src ./src
ENV KIT_BIND=0.0.0.0 PORT=4600
USER node
EXPOSE 4600
CMD ["node", "src/main.ts"]
