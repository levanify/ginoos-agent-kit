#!/usr/bin/env bash
# Tries the command on the oldest Node that it promises: scripts/oldest-node.sh
# The tests need the Node of this repository. Only the command itself runs on the old one.
set -euo pipefail
cd "$(dirname "$0")/.."
version=22.13.0
old=$(mktemp -d)
trap 'rm -rf "$old"' EXIT
npm install --prefix "$old" --no-save --no-audit --no-fund "node@$version"
export CLI_NODE="$old/node_modules/node/bin/node"
test "$("$CLI_NODE" --version)" = "v$version"
pnpm exec vitest run --project unit packages/cli
