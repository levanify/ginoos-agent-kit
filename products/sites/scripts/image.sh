#!/usr/bin/env bash
# Starts an image, by itself and with Postgres, and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
start_postgres
start() {
  docker run --detach --name "$run-$1" --network "$run" --publish 8787 "${@:3}" \
    --env APP_ORIGIN=https://console.test --env SITES_HOST=sites.test \
    --env MASTER_KEY="$(openssl rand -base64 32)" --env OWNER_KEY="$(openssl rand -hex 24)" "$2"
}
start sqlite "$1"
start postgres "$1" --env DATABASE_URL="$DATABASE"
for name in sqlite postgres; do answers "http://$(at "$run-$name" 8787)/healthz"; done
docker exec "$run-db" psql --username postgres --tuples-only \
  --command "SELECT 'sites' WHERE to_regclass('sites') IS NOT NULL" | grep sites
