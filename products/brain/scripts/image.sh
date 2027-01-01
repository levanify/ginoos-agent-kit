#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
start_postgres
# It starts, answers and makes a brain, by itself and with a server.
docker run --detach --name "$run-folder" --publish 4747 --env OWNER_KEY="$(openssl rand -hex 24)" "$1"
docker run --detach --name "$run-server" --network "$run" --publish 4747 --env OWNER_KEY="$(openssl rand -hex 24)" \
  --env AGENT_BRAIN_DB="$DATABASE" "$1"
for name in folder server; do
  answers "http://$(at "$run-$name" 4747)/healthz"
  docker exec "$run-$name" agent-brain create Test
done
