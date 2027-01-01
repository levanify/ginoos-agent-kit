#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
image=$1 run="image-$$"

trap 'docker rm --force --volumes "$run" > /dev/null' EXIT
answers() {
  curl --fail --silent --show-error --output /dev/null --retry 30 --retry-delay 1 --retry-all-errors "$1" && return
  docker ps --all --quiet --filter "name=$run" | xargs --no-run-if-empty --max-args 1 docker logs
  return 1
}
# The port that Docker chose, so that runs side by side do not meet.
at() { docker port "$1" "$2" | head -1 | sed "s/0.0.0.0/localhost/"; }

# It starts without rights and with nothing to write to but its data, answers and stops.
docker run --detach --name "$run" --publish 4700 --read-only --volume /data --cap-drop ALL \
  --env ORIGIN=http://localhost:4700 --env OWNER_KEY="$(openssl rand -hex 24)" "$image"
answers "http://$(at "$run" 4700)/healthz"
docker stop --time 10 "$run"
test "$(docker inspect --format '{{.State.ExitCode}}' "$run")" = 0
