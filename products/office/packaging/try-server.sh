#!/usr/bin/env bash
# Starts the server from its sources with an empty database, and asks it to describe its API.
set -euo pipefail
cd "$(dirname "$0")/.."
# The database at the end is deleted with everything in it, so it must not be one that somebody works with.
if docker inspect agent-office-db > /dev/null 2>&1 || docker volume inspect agent-office_agent-office-data > /dev/null 2>&1; then
  echo "There is a database of \`pnpm database\` already, and this test would delete it. Remove it yourself first" >&2
  exit 1
fi
pnpm --filter @office/app build
log=$(mktemp)
node app/src/server/start.ts > "$log" 2>&1 &
server=$!
trap 'kill "$server" 2> /dev/null || true; docker compose down --volumes; rm "$log"' EXIT
curl --retry 30 --retry-delay 3 --retry-connrefused --max-time 10 --fail --silent --show-error \
  http://localhost:4100/v1/description | node -e 'JSON.parse(require("node:fs").readFileSync(0, "utf8"))' || { cat "$log"; exit 1; }
