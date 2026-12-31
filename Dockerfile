# By digest, so the same commit always builds on the same base.
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
WORKDIR /srv/kit
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"
COPY vendor ./vendor
COPY packages ./packages
# Only what the server needs: packages/database is for the products.
RUN pnpm install --prod --frozen-lockfile --ignore-scripts --filter "@agent-kit/server..."
COPY src ./src
ENV KIT_BIND=0.0.0.0 PORT=4600
USER node
EXPOSE 4600
CMD ["node", "src/main.ts"]
