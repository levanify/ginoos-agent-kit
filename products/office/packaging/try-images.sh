#!/usr/bin/env bash
# Builds the images and tries them: packaging/try-images.sh image
#   image    starts the server with its workers, stops it and starts it again
#   engines  compares both engines on new random workbooks, and calculates with both in the archive that people install
set -euo pipefail
cd "$(dirname "$0")/.."
# The files of a container belong to another user, whom only the administrator of a Linux machine may read.
try() {
  if [ "$(uname)" = Linux ] && [ "$(id -u)" != 0 ]; then
    sudo --preserve-env=PATH,HOME "$(command -v node)" "$@"
  else node "$@"; fi
}
docker pull --quiet postgres:16
if [ "$1" = engines ]; then
  node packaging/engine.mjs
  node packages/checks/factory/both-engines.ts packages/server/engine/sheet_engine.wasm 1000 "$(date -u +%Y%m%d)"
fi
pnpm --filter @office/app build
node packaging/packages.mjs
node packaging/image.mjs --tag "try-$1"
if [ "$1" = engines ]; then
  rm -f packaging/dist/office-try-engines-*.tar.gz
  node packaging/bundle.mjs --tag try-engines
  try packaging/try-engines.mjs packaging/dist/office-try-engines-*.tar.gz
else try packaging/try-image.mjs --tag "try-$1"; fi
