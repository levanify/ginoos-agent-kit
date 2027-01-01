#!/bin/sh
# Packs the product into a folder: scripts/pack.sh <folder>. tests/package.test.ts starts the same outside the repository.
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
pnpm -C "$(dirname "$0")/.." pack --pack-destination "$out"
