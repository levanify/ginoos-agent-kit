#!/bin/sh
# Packs the last commit into a folder, installs the package as people do and starts it: scripts/pack.sh <folder>
set -eu
mkdir -p "$1"
out=$(cd "$1" && pwd)
work=$(mktemp -d)
trap 'kill "${server:-}" 2>/dev/null || true; rm -rf "$work"' EXIT
mkdir "$work/source" "$work/user" "$work/run"
git -C "$(git rev-parse --show-toplevel)" archive HEAD | tar -x -C "$work/source"
cd "$work/source"
pnpm install --frozen-lockfile --prefer-offline --ignore-scripts --filter "agent-kanban-sdk..."
pnpm --filter "agent-kanban-sdk^..." run build
pnpm -C products/kanban pack --pack-destination "$out"

cd "$work/user"
echo '{ "private": true, "type": "module" }' > package.json
npm install --prefer-offline --no-audit --no-fund "$out"/agent-kanban-sdk-*.tgz typescript@7 @types/node@26
node --input-type=module --eval 'for (const part of ["", "/effect"]) await import("agent-kanban-sdk" + part)'
# The types, without `skipLibCheck`: an error in those of a package that ours lead to is an error for every user.
cat > use.ts <<'END'
import { type Edit, Kanban, KanbanError, type Project } from "agent-kanban-sdk";
import { Boards, boardsIn } from "agent-kanban-sdk/effect";

const edits: Edit[] = [{ type: "createProject", name: "Web" }];
export async function use(db: Kanban): Promise<Project> {
  const me = { id: "me", name: "Me" };
  const session = { organization: "home", actor: me, members: [me], write: true, admin: true };
  const own = db.for(session);
  await own.commit({ project: "WEB", edits });
  return own.get("WEB");
}
export const parts = [KanbanError, Boards, boardsIn("memory:")];
// @ts-expect-error The types are there. This would be no error if they were `any`.
export const wrong: number = Boards;
END
node_modules/.bin/tsc --noEmit --strict --target esnext --module nodenext --types node use.ts

# npm installs a program differently, so it is started from there.
npm install --global --prefix "$work/global" --prefer-offline --no-audit --no-fund "$out"/agent-kanban-sdk-*.tgz
export PORT="${PORT:-4811}" OWNER_KEY="$(openssl rand -hex 32)"
cd "$work/run"
"$work/global/bin/agent-kanban" &
server=$!
curl --fail --silent --show-error --retry 20 --retry-delay 1 --retry-all-errors "http://localhost:$PORT/healthz"
# The page is sent from files of the package.
curl --fail --silent --show-error --output /dev/null "http://localhost:$PORT/app.js"
kill "$server"
wait "$server"
