#!/usr/bin/env bash
# Makes what a release attaches, and installs it as people do: scripts/pack.sh <folder>
# These are the four packages, and the three that are not on npm and that the server needs. No image, because
# Claude Code's licence does not let us publish one that contains it.
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/files" "$work/app"
pnpm run build
for folder in packages/{core,harnesses,server,client} ../../packages/{product,database} ../access/packages/client; do
  pnpm -C "$folder" pack --pack-destination "$work/files" > /dev/null
done
cp "$work"/files/*.tgz "$out"

cd "$work/app"
node - "$work/files" <<'JS'
const { readdirSync, writeFileSync } = require("node:fs");
const files = process.argv[2];
const file = (start) => `file:${files}/${readdirSync(files).find((name) => name.startsWith(start))}`;
const use = (...names) => Object.fromEntries(names.map(([name, start]) => [name, file(start)]));
const inside = use(
  ["@agent-access/client", "agent-access-client"],
  ["@miso-agent-stack/database", "miso-agent-stack-database"],
  ["@miso-agent-stack/product", "miso-agent-stack-product"],
  ["@levanify/harness-core", "levanify-harness-core"],
  ["@levanify/harness-adapters", "levanify-harness-adapters"],
);
const dependencies = use(
  ["@agent-access/client", "agent-access-client"],
  ["@levanify/harness-server", "levanify-harness-server"],
  ["@levanify/harness-client", "levanify-harness-client"],
);
const app = { name: "app", private: true, type: "module", dependencies, pnpm: { overrides: inside } };
writeFileSync("package.json", JSON.stringify(app));
JS
pnpm install --prefer-offline
node --input-type=module -e '
  import { createHarnessServer, projectOf } from "@levanify/harness-server";
  import { createHarnessClient } from "@levanify/harness-client";
  import { readPeople } from "@agent-access/client";
  const origin = "http://localhost:4700";
  const people = readPeople({ OWNER_KEY: "x".repeat(32) }, projectOf(origin));
  const server = await createHarnessServer({ people, origin, masterKey: "m".repeat(32), dataDir: "data" });
  const { port, close } = await server.listen(0);
  const refusal = await createHarnessClient({ baseUrl: `http://127.0.0.1:${port}` }).me().catch((error) => error);
  if (refusal.status !== 401) throw refusal;
  await close();
  await server.close();
  console.log("The packages install and start.");
'
