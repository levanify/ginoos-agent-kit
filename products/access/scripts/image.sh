#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
docker run --detach --name "$run-server" --publish 8788 --env APP_ORIGIN=https://access.test --env PORT=8788 \
  --env MASTER_KEY="$(openssl rand -base64 32)" --env OWNER_KEY="$(openssl rand -hex 24)" "$1"
answers "http://$(at "$run-server" 8788)/healthz"
docker exec "$run-server" agent-access --help > /dev/null
