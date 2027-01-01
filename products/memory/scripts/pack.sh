#!/usr/bin/env bash
# Packs the last commit as agent-memory-sdk.tgz into a folder, and uses it as people do: scripts/pack.sh <folder>
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
work=$(mktemp -d)
trap 'global/bin/agent-memory stop > /dev/null 2>&1 || true; rm -rf "$work"' EXIT
node "$(dirname "$0")/../../../scripts/bundle.ts" products/memory "$work/packed"
# Without a version, because the address in the README ends with this name.
mv "$work"/packed/agent-memory-sdk-*.tgz "$out/agent-memory-sdk.tgz"

# (`grep --quiet` would leave before curl is done, and that counts as a failure.)
# A home and a port of its own: what follows must not touch the memory of whoever runs this.
npm_config_cache=$(npm config get cache)
export npm_config_cache HOME="$work/home" AGENT_MEMORY_HOME="$work/home/.agent-memory"
unset CODEX_HOME CLAUDE_CONFIG_DIR
mkdir "$HOME" "$work/folder"
port=$(node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
# Into an empty folder and for the whole computer: npm puts the packages inside at different places.
cd "$work/folder"
npm init -y > /dev/null
npm install --prefer-offline --no-audit --no-fund "$out/agent-memory-sdk.tgz"
node --input-type=module --eval 'for (const part of ["", "/client", "/server", "/effect"]) await import("agent-memory-sdk" + part)'
npx agent-memory start --port "$port"
npx agent-memory stop
rm -r "$AGENT_MEMORY_HOME"
cd "$work"
npm install --global --prefix "$work/global" --prefer-offline --no-audit --no-fund "$out/agent-memory-sdk.tgz"
memory() { "$work/global/bin/agent-memory" "$@"; }
memory start --port "$port" || { cat "$AGENT_MEMORY_HOME/server.log"; exit 1; }
memory remember "Uses metric units"
memory recall "kilometres or miles" | grep "Uses metric units"
curl --fail --silent --show-error "http://127.0.0.1:$port/" | grep "<html" > /dev/null
curl --fail --silent --show-error "http://127.0.0.1:$port/js/update.js" | grep "export function update" > /dev/null
memory connect codex
memory status
memory stop
