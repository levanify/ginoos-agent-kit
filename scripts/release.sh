#!/usr/bin/env bash
# What a release of a part is called, and what it says: scripts/release.sh <part> <file for the notes>
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "$1" = agent-kit ]; then folder=.; elif [ -d "products/$1" ]; then folder="products/$1"; else folder="apps/$1"; fi
version=$(jq --exit-status --raw-output .version "$folder/package.json")
tag="$1-v$version"
# Links in a changelog start at its folder, and a release has none.
here="https://github.com/levanify/miso-agent-stack/blob/$tag/${folder#.}"
if [ -f "$folder/CHANGELOG.md" ]; then
  # From the heading with this version to the next heading with a version.
  awk -v version="$version" '
    /^##? .*[0-9]+\.[0-9]+\.[0-9]+/ { match($0, /[0-9]+\.[0-9]+\.[0-9]+/); is_ours = substr($0, RSTART, RLENGTH) == version; next }
    is_ours' "$folder/CHANGELOG.md" | here="${here%/}" perl -pe 's{\]\((?![a-z]+:|#)}{]($ENV{here}/}g' > "$2"
  grep --quiet '[^[:space:]]' "$2" || { echo "$folder/CHANGELOG.md does not say what changed in $version" >&2; exit 1; }
else
  echo "[The code of this version](https://github.com/levanify/miso-agent-stack/tree/$tag/${folder#.})" > "$2"
fi
echo "folder=$folder"
echo "tag=$tag"
echo "title=$(sed -n 's/^# //p' "$folder/README.md" | head -n 1) $version"
jq --raw-output '"needs=\([.ci[]?.needs[]?] | unique | join(" "))"' "$folder/package.json"
