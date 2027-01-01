#!/usr/bin/env bash
# Packs the command into a folder, and runs it as people get it: scripts/pack.sh <folder>
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
pnpm --filter @agent-sites/cli run build
pnpm -C packages/cli pack --pack-destination "$out"
user=$(mktemp -d)
trap 'rm -rf "$user"' EXIT
npm install --global --prefix "$user" --prefer-offline --no-audit --no-fund "$out"/agent-sites-cli-*.tgz
"$user/bin/agent-sites" --help
# It brings the skills and the logo along.
"$user/bin/agent-sites" plugin https://sites.example.com "$user/plugin"
