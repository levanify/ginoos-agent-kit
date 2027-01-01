#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
# It starts without rights and with nothing to write to but its data, answers and stops.
docker run --detach --name "$run-server" --publish 4700 --read-only --volume /data --cap-drop ALL \
  --env ORIGIN=http://localhost:4700 --env OWNER_KEY="$(openssl rand -hex 24)" "$1"
answers "http://$(at "$run-server" 4700)/healthz"
stops "$run-server"
