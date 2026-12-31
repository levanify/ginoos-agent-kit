#!/bin/sh
# Packs the last commit into a folder, installs the package in an empty project and starts it: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
work=$(mktemp -d)
trap 'kill "${server:-}" 2>/dev/null || true; rm -rf "$work"' EXIT
mkdir "$work/source" "$work/user"
git archive HEAD | tar -x -C "$work/source"

# The vendored packages travel inside the package, which pnpm packs only from a flat node_modules.
cd "$work/source"
pnpm install --frozen-lockfile --prefer-offline --config.node-linker=hoisted
pnpm pack --config.node-linker=hoisted --pack-destination "$out"

cd "$work/user"
echo '{ "private": true, "type": "module" }' > package.json
# Scripts of dependencies would fetch a browser. The renderer uses the one of the system.
npm install --ignore-scripts --prefer-offline --no-audit --no-fund "$out"/agent-video-sdk-*.tgz
node --eval 'for (const part of ["", "/effect", "/server", "/engine"]) await import("@agent-video/sdk" + part)' --input-type=module
export PORT="${PORT:-4811}"
export ORIGIN="http://localhost:$PORT" OWNER_KEY="$(openssl rand -hex 32)"
DATABASE="$work/video" node node_modules/@agent-video/sdk/dist/main.js &
server=$!
curl --fail --silent --show-error --retry 20 --retry-delay 1 --retry-all-errors "$ORIGIN/healthz"
# Studio is sent from files of the package.
curl --fail --silent --show-error --output /dev/null "$ORIGIN/static/studio/main.ts"
