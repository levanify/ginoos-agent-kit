#!/usr/bin/env bash
# Starts an image and looks at what its users see: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
# The name of the container, then more settings and the image.
start() {
  local name=$1
  shift
  docker run --detach --name "$run-$name" --network "$run" --publish 3000 "$@" > /dev/null
  answers "http://$(at "$run-$name" 3000)/"
}
start demo "$1"
grep --quiet "Agent Mail" <<< "$(curl --fail --silent --show-error "http://$(at "$run-demo" 3000)/")"
# It starts for real mail, in a folder and with a Postgres server, and answers nobody without a sign-in.
export OWNER_KEY=example-owner-key MAIL_KEY
MAIL_KEY=$(head -c 32 /dev/zero | base64)
start_postgres
start folder --env OWNER_KEY --env MAIL_KEY "$1"
start server --env OWNER_KEY --env MAIL_KEY --env DATABASE_URL="$DATABASE" "$1"
for name in folder server; do
  # Without --fail, because the right answer to nobody is 401.
  said=$(curl --silent --show-error --header "X-Mail-Client: 1" "http://$(at "$run-$name" 3000)/api/overview")
  grep --quiet "Sign in again" <<< "$said"
done
# Nothing for MCP or for models came along, because of Google's rules on AI access to mail.
found=$(docker run --rm "$1" sh -c 'ls node_modules node_modules/@* node_modules/.pnpm')
grep --quiet "^effect$" <<< "$found"
if grep --extended-regexp "mcp|modelcontextprotocol|@miso-agent-stack[/+]product|openai|anthropic|@google[/+]genai|ai-sdk|langchain" <<< "$found"; then exit 1; fi
