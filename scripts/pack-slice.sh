#!/usr/bin/env bash
# Makes what a release attaches of a product that Node runs from its TypeScript, and starts it as its README says:
#   scripts/pack-slice.sh products/tables <folder> agent-tables "Agent Tables"
# The third is the folder inside the archive, and the last stands on the first page. The product reads PORT and DATABASE.
set -euo pipefail
part=$1 inside=$3 words=$4
mkdir -p "$2"
out=$(cd "$2" && pwd)
cd "$(dirname "$0")/.."
file="$out/agent-${part##*/}-$(node -p "require('./$part/package.json').version").tgz"
work=$(mktemp -d)
clean_up() {
  # `set -m` gave pnpm and what it started a group of their own.
  if [ -n "${server:-}" ]; then kill -- "-$server" && wait "$server" || true; fi
  rm -rf "$work"
}
trap clean_up EXIT
pnpm -C "$part" run build
node scripts/slice.ts "$part" "$work/$inside"
tar -czf "$file" -C "$work" "$inside"
mkdir "$work/user"
tar -xzf "$file" -C "$work/user"
cd "$work/user/$inside"
pnpm install --prod --frozen-lockfile
port=$(node -p 'const server = require("net").createServer().listen(0); const { port } = server.address(); server.close(); port')
set -m
PORT=$port DATABASE="$work/data/product.db" pnpm start &
server=$!
curl --fail --silent --show-error --retry 30 --retry-delay 1 --retry-all-errors "http://localhost:$port/" | grep "$words" > /dev/null
