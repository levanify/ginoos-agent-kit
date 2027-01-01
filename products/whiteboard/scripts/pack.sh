#!/bin/sh
# Packs the app with its built page, and starts it as people do: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
version=$(node -p 'require(process.argv[1]).version' "$(cd "$(dirname "$0")/.." && pwd)/package.json")
exec "$(dirname "$0")/../../../scripts/pack-slice.sh" products/whiteboard "$out" "agent-whiteboard-$version" "Agent Whiteboard"
