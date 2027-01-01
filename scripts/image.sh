#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
image=$1 run="image-$$"

trap 'docker rm --force "$run" > /dev/null' EXIT
answers() {
  curl --fail --silent --show-error --output /dev/null --retry 30 --retry-delay 1 --retry-all-errors "$1" && return
  docker ps --all --quiet --filter "name=$run" | xargs --no-run-if-empty --max-args 1 docker logs
  return 1
}
# The port that Docker chose, so that runs side by side do not meet.
at() { docker port "$1" "$2" | head -1 | sed "s/0.0.0.0/localhost/"; }

docker run --detach --name "$run" --publish 4600 --env AGENT_ACCESS_URL=https://access.test \
  --env AGENT_ACCESS_ID=prj_kit --env AGENT_ACCESS_SECRET=example --env KIT_ORIGIN=https://kit.test "$image"
answers "http://$(at "$run" 4600)/healthz"
