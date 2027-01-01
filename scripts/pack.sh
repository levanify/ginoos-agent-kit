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
# Without the products, but for the client of Agent Access, which Kit is built with.
git archive --format=tar.gz --prefix="agent-kit-$version/" -o "$out/agent-kit-$version.tar.gz" HEAD -- \
  $(git ls-tree --name-only HEAD | grep --invert-match --line-regexp --extended-regexp 'products|apps') \
  products/access/{package.json,tsconfig.json,effect.json,packages/client}
(cd dist && zip -qr "$out/agent-kit-local-demo-$version.zip" agent-kit)
