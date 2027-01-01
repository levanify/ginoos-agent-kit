#!/bin/sh
# Packs the last commit into a folder, and installs it as people do, in a project and as a command: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
node "$(dirname "$0")/../../../scripts/bundle.ts" products/brain "$out"
user=$(mktemp -d)
trap 'rm -rf "$user"' EXIT
cd "$user"
npm install --prefer-offline --no-audit --no-fund "$out"/agent-brain-sdk-*.tgz
node --input-type=module --eval 'for (const part of ["", "/effect"]) await import("agent-brain-sdk" + part)'
npm install --global --prefix "$user/global" --prefer-offline --no-audit --no-fund "$out"/agent-brain-sdk-*.tgz
global/bin/agent-brain --help
