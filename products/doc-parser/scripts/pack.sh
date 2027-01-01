#!/usr/bin/env bash
# Makes what a release attaches, the client: scripts/pack.sh <folder>
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
pnpm -C "$(dirname "$0")/../packages/client" pack --pack-destination "$out"
