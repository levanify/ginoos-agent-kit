#!/usr/bin/env bash
# Builds the engine, packs the packages and uses a deck without the server, as the guide says.
set -euo pipefail
cd "$(dirname "$0")/.."
node packaging/engine.mjs
(cd packages/sheet/engine && cargo fmt --check)
node packages/checks/factory/both-engines.ts packages/server/engine/sheet_engine.wasm 60
pnpm --filter @office/app build
node packaging/packages.mjs
node packaging/deck-consumer.mjs
