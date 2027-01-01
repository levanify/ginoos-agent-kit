#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
image=$1 run="image-$$"

trap 'docker rm --force --volumes "$run-folder" "$run-server" "$run-db" > /dev/null; docker volume rm "$run" > /dev/null; docker network rm "$run" > /dev/null' EXIT
answers() {
  curl --fail --silent --show-error --output /dev/null --retry 30 --retry-delay 1 --retry-all-errors "$1" && return
  docker ps --all --quiet --filter "name=$run" | xargs --no-run-if-empty --max-args 1 docker logs
  return 1
}
# The port that Docker chose, so that runs side by side do not meet.
at() { docker port "$1" "$2" | head -1 | sed "s/0.0.0.0/localhost/"; }

has() { grep --quiet "Alex Morgan" <<< "$1"; }
docker network create "$run"
docker run --detach --name "$run-db" --network "$run" --env POSTGRES_PASSWORD=test postgres:18
until docker exec "$run-db" pg_isready --host 127.0.0.1 --username postgres; do sleep 1; done
# It starts, answers and keeps its work.
docker run --detach --name "$run-folder" --volume "$run:/crm/data" --publish 4620 "$image"
answers "http://$(at "$run-folder" 4620)/health"
docker stop "$run-folder"
has "$(docker run --rm --volume "$run:/crm/data" "$image" node dist/src/member.js list)"
# It does the same with a Postgres server.
docker run --detach --name "$run-server" --network "$run" --publish 4620 \
  --env DATABASE_URL="postgres://postgres:test@$run-db/postgres" "$image"
answers "http://$(at "$run-server" 4620)/health"
has "$(docker exec "$run-server" node dist/src/member.js list)"
