#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
image=$1
key=$(openssl rand -hex 24)
origin=http://localhost:4500
jar=
# As compose.yaml starts it: start <name> <more for docker>
start() {
  docker run --detach --name "$run-$1" --network "$run" --publish 4500 --env ORIGIN="$origin" --env OWNER_KEY="$key" \
    --read-only --cap-drop ALL --security-opt no-new-privileges:true "${@:2}" "$image"
}
# Docker gives it another port at each start.
is_up() {
  address=http://$(at "$run-$1" 4500)
  answers "$address/healthz"
}
ask() { curl --fail --silent --show-error --cookie "$jar" --header "Origin: $origin" "${@:2}" "$address$1"; }
# Makes a base. After a restart it is still there.
use() {
  is_up "$1"
  ask / | grep "Agent Tables" > /dev/null
  jar=$(curl --silent --show-error --output /dev/null --cookie-jar - --header "Origin: $origin" \
    --data-urlencode "key=$key" --data return=/ "$address/access/signin" | awk 'NF == 7 { printf "%s=%s; ", $6, $7 }')
  ask /api/bases | grep '"bases":\[\]' > /dev/null
  ask /api/bases --header "Content-Type: application/json" --data '{"title":"Teas"}'
  docker restart "$run-$1"
  is_up "$1"
  ask /api/bases | grep Teas > /dev/null
}
start folder --volume "$run:/data"
use folder
# The same again on a Postgres server, which starts empty.
start_postgres
start server --volume /data --env DATABASE_URL="$DATABASE"
use server
docker exec "$run-db" psql --username postgres --tuples-only --command "SELECT title FROM bases" | grep --word-regexp Teas > /dev/null
