#!/usr/bin/env bash
# Makes what a release of Kit attaches: scripts/pack.sh <folder>
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
version=v$(node -p 'require("./package.json").version')
pnpm plugins https://kit.example.com/mcp
pnpm plugins http://127.0.0.1:19674/mcp
for name in product database; do pnpm -C "packages/$name" pack --pack-destination "$out"; done
git archive --format=tar.gz --prefix="agent-kit-$version/" -o "$out/agent-kit-$version.tar.gz" HEAD -- . ':!products' ':!apps'
(cd dist && zip -qr "$out/agent-kit-local-demo-$version.zip" agent-kit)
