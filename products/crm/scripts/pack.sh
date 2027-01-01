#!/bin/sh
# Packs the last commit into a folder and installs the package as people do: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
node "$(dirname "$0")/../../../scripts/bundle.ts" products/crm "$out"
user=$(mktemp -d)
trap 'rm -rf "$user"' EXIT
cd "$user"
npm install --prefer-offline --no-audit --no-fund "$out"/agent-crm-sdk-*.tgz
node --input-type=module --eval 'for (const part of ["", "/effect", "/react", "/schema"]) await import("agent-crm-sdk" + part)'
