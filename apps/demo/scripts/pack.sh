#!/usr/bin/env bash
# Makes what a release attaches, the setup program: scripts/pack.sh <folder>
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
rm -rf kit/dist
pnpm run kit:build
node kit/dist/main.js --help > /dev/null
pnpm -C kit pack --pack-destination "$out"
