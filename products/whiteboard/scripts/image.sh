#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
image=$1
key=$(openssl rand -hex 24)
# As compose.yaml starts it: start <name> <more for docker>
start() {
  docker run --detach --name "$run-$1" --network "$run" --publish 4400 --volume "$run:/data" --env OWNER_KEY="$key" \
    --read-only --cap-drop ALL --security-opt no-new-privileges:true "${@:2}" "$image"
  answers "http://$(at "$run-$1" 4400)/healthz"
  curl --fail --silent --show-error "http://$(at "$run-$1" 4400)/" | grep "Agent Whiteboard" > /dev/null
}
start folder
docker stop "$run-folder"
# The same image on a Postgres server, filled from the SQLite file of an earlier version.
docker run --rm --volume "$run:/data" --volume "$(cd "$(dirname "$0")/../packages/server/fixtures" && pwd):/old:ro" \
  --entrypoint cp "$image" /old/boards-0.6.0.db /data/old.db
start_postgres
start server --env DATABASE_URL="$DATABASE" --env SQLITE_FILE=/data/old.db
docker logs "$run-server" 2>&1 | grep "Moved .* rows from /data/old.db"
docker exec "$run-db" psql --username postgres --tuples-only --command "SELECT title FROM boards" | grep "From 0.6"
