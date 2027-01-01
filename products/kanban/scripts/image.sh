#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
start_postgres
# It starts and answers, with a folder and with a server.
docker run --detach --name "$run-folder" --publish 4610 "$1"
docker run --detach --name "$run-server" --network "$run" --publish 4610 --env DATABASE_URL="$DATABASE" "$1"
for name in folder server; do answers "http://$(at "$run-$name" 4610)/healthz"; done
stops "$run-folder" "$run-server"
