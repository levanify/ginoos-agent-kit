#!/usr/bin/env bash
# Lets the real service read real files: scripts/service.sh
# It asks the one at DOC_PARSER_URL, with DOC_PARSER_KEY. Without an address it starts one from compose.yaml, and removes it.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${DOC_PARSER_URL:-}" ]; then
  # A name and a port of its own, so that it never meets one that is in use here.
  export COMPOSE_PROJECT_NAME="doc-parser-test-$$" PORT=0 DOC_PARSER_KEY=only-for-this-run
  export DOC_PARSER_WORKERS=2 DOC_PARSER_WORKER_CPUS=2 DOC_PARSER_WORKER_MEMORY=5g
  clean_up() {
    docker compose stats --no-stream || true
    docker compose logs --tail 200 || true
    docker compose down --volumes --timeout 5
  }
  trap clean_up EXIT
  docker compose up --detach --quiet-pull
  DOC_PARSER_URL="http://$(docker compose port api 5001)"
  export DOC_PARSER_URL
  curl --fail --silent --show-error --retry 60 --retry-delay 2 --retry-all-errors "$DOC_PARSER_URL/ready"
fi
pnpm exec vitest run packages/client/test/live.test.ts
