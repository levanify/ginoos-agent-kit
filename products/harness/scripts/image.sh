#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
start() {
  docker run --detach --name "$run-$1" --network "$run" --publish 4700 --env ORIGIN=http://localhost:4700 \
    --env HARNESS_MASTER_KEY="$(openssl rand -hex 32)" --env OWNER_KEY="$(openssl rand -hex 32)" "${@:3}" "$2"
  answers "http://$(at "$run-$1" 4700)/healthz"
}
# It starts and answers, with a database of its own and with one on a server.
start alone "$1"
start_postgres
start hosted "$1" --env DATABASE_URL="$DATABASE"
stops "$run-alone" "$run-hosted"
