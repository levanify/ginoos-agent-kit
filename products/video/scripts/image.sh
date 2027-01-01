#!/usr/bin/env bash
# Starts an image with a server and with the built-in database, and renders a film in it: scripts/image.sh <image>
set -euo pipefail
source "$(dirname "$0")/../../../scripts/image-lib.sh"
# The name of the container, then more settings and the image.
start() {
  local name=$1
  shift
  docker run --detach --name "$run-$name" --network "$run" --publish 4800 --env OWNER_KEY="$(openssl rand -hex 32)" "$@" > /dev/null
  answers "http://$(at "$run-$name" 4800)/healthz"
}
start_postgres
start server --env DATABASE_URL="$DATABASE" "$1"
test "$(docker exec "$run-db" psql --username postgres --tuples-only --no-align --command "SELECT count(*) FROM projects")" = 0
start folder "$1"
docker exec "$run-folder" test -d data/video
# Without `--input-type`, which the workers of the renderer would inherit and refuse.
docker exec "$run-folder" node --eval '
  (async () => {
    const { video } = await import("./src/engine.ts");
    const { renderVideo } = await import("./src/film.ts");
    const { Effect } = await import("effect");
    const scenes = [{ text: "One", seconds: 0.5 }, { shape: "knot", seconds: 0.5 }];
    const cut = { id: crypto.randomUUID(), title: "Film", revision: 1, updated: new Date().toISOString(), scenes };
    const film = await Effect.runPromise(
      renderVideo(video.parse(cut), [], () => Effect.die("It has no media")),
    );
    console.log("\nRendered", film.length, "bytes");
  })();
'
