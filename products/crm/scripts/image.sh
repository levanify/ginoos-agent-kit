#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
has() { grep --quiet "Alex Morgan" <<< "$1"; }
# It starts, answers and keeps its work.
docker run --detach --name "$run-folder" --volume "$run:/crm/data" --publish 4620 "$1"
answers "http://$(at "$run-folder" 4620)/health"
docker stop "$run-folder"
has "$(docker run --rm --volume "$run:/crm/data" "$1" node dist/src/member.js list)"
# It does the same with a Postgres server.
start_postgres
docker run --detach --name "$run-server" --network "$run" --publish 4620 --env DATABASE_URL="$DATABASE" "$1"
answers "http://$(at "$run-server" 4620)/health"
has "$(docker exec "$run-server" node dist/src/member.js list)"
