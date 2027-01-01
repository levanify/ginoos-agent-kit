#!/bin/sh
# Packs the last commit into a folder, installs the package as people do and starts it: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
work=$(mktemp -d)
trap 'kill "${server:-}" 2>/dev/null || true; rm -rf "$work"' EXIT
mkdir "$work/source" "$work/user"
git archive HEAD | tar -x -C "$work/source"

# The vendored packages travel inside the package, which pnpm packs only from a flat node_modules.
cd "$work/source"
pnpm install --frozen-lockfile --prefer-offline --config.node-linker=hoisted
# What they need and this package installs anyway is taken off their lists. Otherwise `npm install -g` takes Effect, their
# peer, for a part of this file and leaves its folder empty.
node --input-type=module --eval '
  import { readFileSync, writeFileSync } from "node:fs";
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  const own = read("package.json");
  for (const name of own.bundleDependencies) {
    const path = `node_modules/${name}/package.json`;
    const { peerDependencies, peerDependenciesMeta, ...rest } = read(path);
    const missing = Object.keys(peerDependencies ?? {}).filter((each) => !own.dependencies[each]);
    if (missing.length) throw new Error(`${name} needs ${missing}, which package.json does not list.`);
    writeFileSync(path, JSON.stringify(rest, null, 2));
  }'
pnpm pack --config.node-linker=hoisted --pack-destination "$out"

cd "$work/user"
echo '{ "private": true, "type": "module" }' > package.json
# Scripts of dependencies would fetch a browser. The renderer uses the one of the system.
npm install --ignore-scripts --prefer-offline --no-audit --no-fund "$out"/agent-video-sdk-*.tgz typescript@7 @types/node@26
node --eval 'for (const part of ["", "/effect", "/server", "/engine"]) await import("@agent-video/sdk" + part)' --input-type=module
# The types, without `skipLibCheck`. What a program gets is its own, so it may change it.
cat > use.ts <<'END'
import { createClient, type Video } from "@agent-video/sdk";
import { VideoClient } from "@agent-video/sdk/effect";
import { cut } from "@agent-video/sdk/engine";
import { createVideo } from "@agent-video/sdk/server";

const made = cut.parse({ title: "Mine", scenes: [{ text: "Hi", seconds: 2 }] });
made.title = "Changed";
made.scenes.push({ text: "More", seconds: 1, transition: "cut", background: "#000000", color: "#ffffff" });
const client = createClient({ origin: "http://localhost", token: "" });
export const found: Promise<{ title: string }[]> = client.list();
export const read: Promise<Video> = client.read("");
export const server = [createVideo, VideoClient];
END
node_modules/.bin/tsc --noEmit --strict --target esnext --module nodenext --types node use.ts

npm install --global --prefix "$work/global" --ignore-scripts --prefer-offline --no-audit --no-fund "$out"/agent-video-sdk-*.tgz
node --eval 'await import(process.argv[1])' --input-type=module "$work/global/lib/node_modules/@agent-video/sdk/dist/server.js"

export PORT="${PORT:-4811}"
export ORIGIN="http://localhost:$PORT" OWNER_KEY="$(openssl rand -hex 32)"
DATABASE="$work/video" node node_modules/@agent-video/sdk/dist/main.js &
server=$!
curl --fail --silent --show-error --retry 20 --retry-delay 1 --retry-all-errors "$ORIGIN/healthz"
# Studio is sent from files of the package.
curl --fail --silent --show-error --output /dev/null "$ORIGIN/static/studio/main.ts"
