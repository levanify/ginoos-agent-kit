#!/usr/bin/env bash
# Packs the app with its built page, and starts it as people do: scripts/pack.sh <folder>
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
file="$out/agent-tables-$(node -p 'require("./package.json").version').tgz"
work=$(mktemp -d)
clean_up() {
  # `set -m` gave pnpm and what it started a group of their own.
  if [ -n "${server:-}" ]; then kill -- "-$server" && wait "$server" || true; fi
  rm -rf "$work"
}
trap clean_up EXIT
pnpm run build
node ../../scripts/slice.ts products/tables "$work/agent-tables"
tar -czf "$file" -C "$work" agent-tables
# What its README says.
mkdir "$work/user"
tar -xzf "$file" -C "$work/user"
cd "$work/user/agent-tables"
pnpm install --prod --frozen-lockfile
port=$(node -p 'const server = require("net").createServer().listen(0); const { port } = server.address(); server.close(); port')
set -m
PORT=$port DATABASE="$work/data/tables.db" pnpm start &
server=$!
curl --fail --silent --show-error --retry 30 --retry-delay 1 --retry-all-errors "http://localhost:$port/" | grep "Agent Tables" > /dev/null
