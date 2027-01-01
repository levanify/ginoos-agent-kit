#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/image-lib.sh"
docker run --detach --name "$run-kit" --publish 4600 --env AGENT_ACCESS_URL=https://access.test \
  --env AGENT_ACCESS_ID=prj_kit --env AGENT_ACCESS_SECRET=example --env KIT_ORIGIN=https://kit.test "$1"
answers "http://$(at "$run-kit" 4600)/healthz"
