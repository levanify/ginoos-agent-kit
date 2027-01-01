#!/bin/sh
# Packs the SDK into a folder, and installs it as people do: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
rm -f dist/agent-mail-sdk-*.tgz
pnpm pack:sdk
cp dist/agent-mail-sdk-*.tgz "$out"
user=$(mktemp -d)
trap 'rm -rf "$user"' EXIT
cd "$user"
npm init --yes > /dev/null
npm install --prefer-offline --no-audit --no-fund "$out"/agent-mail-sdk-*.tgz
# The client with promises needs nothing. The other one needs Effect, which a project brings.
node --input-type=module --eval 'await import("agent-mail-sdk")'
npm install --prefer-offline --no-audit --no-fund effect@4.2.3
node --input-type=module --eval 'await import("agent-mail-sdk/effect")'
