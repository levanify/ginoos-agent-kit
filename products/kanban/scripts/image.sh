#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
image=$1 run="image-$$"

trap 'docker rm --force --volumes "$run-folder" "$run-server" "$run-db" > /dev/null; docker network rm "$run" > /dev/null' EXIT
answers() {
  curl --fail --silent --show-error --output /dev/null --retry 30 --retry-delay 1 --retry-all-errors "$1" && return
  docker ps --all --quiet --filter "name=$run" | xargs --no-run-if-empty --max-args 1 docker logs
  return 1
}
# The port that Docker chose, so that runs side by side do not meet.
at() { docker port "$1" "$2" | head -1 | sed "s/0.0.0.0/localhost/"; }

docker network create "$run"
docker run --detach --name "$run-db" --network "$run" --env POSTGRES_PASSWORD=test postgres:18
until docker exec "$run-db" pg_isready --host 127.0.0.1 --username postgres; do sleep 1; done
# It starts and answers, with a folder and with a server.
docker run --detach --name "$run-folder" --publish 4610 "$image"
docker run --detach --name "$run-server" --network "$run" --publish 4610 \
  --env DATABASE_URL="postgres://postgres:test@$run-db/postgres" "$image"
for name in folder server; do answers "http://$(at "$run-$name" 4610)/healthz"; done
docker stop --time 10 "$run-folder" "$run-server"
test "$(docker inspect --format '{{.State.ExitCode}}' "$run-folder" "$run-server" | sort -u)" = 0
