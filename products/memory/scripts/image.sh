#!/usr/bin/env bash
# Follows docs/self-hosting.md, a restart included: scripts/image.sh [image]. Without an image, compose.yaml builds one.
set -euo pipefail
cd "$(dirname "$0")/.."
source ../../scripts/image-lib.sh
work=$(mktemp -d)
key=$(openssl rand -hex 24)
port=$(node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
# Settings of its own, whatever stands in the .env of this folder. The commands below run in the container, where the port is 7490.
printf 'POSTGRES_PASSWORD=%s\nOWNER_KEY=%s\nPORT=%s\nAGENT_MEMORY_ORIGIN=http://127.0.0.1:7490\n' \
  "$(openssl rand -hex 24)" "$key" "$port" > "$work/.env"
printf 'services:\n  server:\n    image: %s\n    env_file: !override [%s]\n' "${1:-$run}" "$work/.env" > "$work/own.yaml"
compose() { docker compose --project-name "$run" --env-file "$work/.env" --file compose.yaml --file "$work/own.yaml" "$@"; }
end() {
  [ "$1" = 0 ] || compose logs
  compose down --volumes --timeout 10
  [ -n "$2" ] || docker rmi "$run" > /dev/null
  rm -rf "$work"
  clean_up
}
trap 'end $? "${1:-}"' EXIT

[ $# = 1 ] || compose build
compose up --detach --wait --no-build
memory() { compose exec -T --env AGENT_MEMORY_OWNER_KEY="$key" --env AGENT_MEMORY_HOME=/tmp/m server agent-memory "$@"; }
curl --fail --silent --show-error "http://127.0.0.1:$port/js/update.js" | grep "export function update" > /dev/null
memory login http://127.0.0.1:7490
memory remember "Uses metric units"
compose restart server
compose up --detach --wait --no-recreate --no-build
memory recall metric | grep "Uses metric units"
# No word in common: this needs the word table to be in the image.
memory recall "kilometres or miles" | grep "Uses metric units"
