#!/bin/sh
# Packs the app with its built page, and starts it as people do: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
exec "$(dirname "$0")/../../../scripts/pack-slice.sh" products/tables "$out" agent-tables "Agent Tables"
