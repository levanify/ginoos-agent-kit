#!/bin/sh
# Packs the last commit into a folder and installs the package as people do: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
top=$(git rev-parse --show-toplevel)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/source" "$work/packed" "$work/package" "$work/user"
git -C "$top" archive HEAD | tar -x -C "$work/source"
cd "$work/source"
pnpm install --frozen-lockfile --prefer-offline --ignore-scripts --filter "agent-crm-sdk..."
pnpm --filter "agent-crm-sdk^..." run build
pnpm --filter agent-crm-sdk run build
# Without `hoisted` pnpm packs nothing that has bundled dependencies, and with it, it leaves out those that are links.
for folder in products/crm packages/product packages/database; do
  pnpm -C "$folder" pack --config.node-linker=hoisted --pack-destination "$work/packed"
done

# What is not published travels inside the package.
put() { mkdir -p "$2" && tar -xzf "$1" -C "$2" --strip-components 1; }
put "$work"/packed/agent-crm-sdk-*.tgz "$work/package"
for name in product database; do put "$work"/packed/agent-kit-$name-*.tgz "$work/package/node_modules/@agent-kit/$name"; done
put products/crm/vendor/agent-access-client-*.tgz "$work/package/node_modules/@agent-access/client"
cd "$work/package"
npm pack --ignore-scripts --pack-destination "$out"

cd "$work/user"
npm install --prefer-offline --no-audit --no-fund "$out"/agent-crm-sdk-*.tgz
node --input-type=module --eval 'for (const part of ["", "/effect", "/react", "/schema"]) await import("agent-crm-sdk" + part)'
