#!/usr/bin/env bash
# Makes what a release attaches, the client and the command: scripts/pack.sh <folder>
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
# The client first, because the command is built with it.
for name in client cli; do pnpm -C "packages/$name" pack --pack-destination "$out"; done
