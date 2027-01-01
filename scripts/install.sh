#!/usr/bin/env bash
# Installs one part with what it uses, and builds the packages it imports: scripts/install.sh products/crm
set -euo pipefail
# `prepare` of the top would build packages that are not installed here.
export ONE_PART=1
cd "$(dirname "$0")/.."
if [ "$1" = . ]; then
  pnpm install --frozen-lockfile --ignore-scripts --filter . --filter "...{packages/*}" --filter "{.}..."
  pnpm --filter "{packages/*}" --filter "{.}^..." run build
else
  # The top has the tools that check the repository. A product has its own packages below it.
  pnpm install --frozen-lockfile --filter . --filter "{$1}..." --filter "{$1/**}..."
  pnpm --filter "{$1}^..." --filter "{$1/**}^..." --if-present run build
fi
