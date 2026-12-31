#!/bin/sh
# Starts a built image with the built-in database and with a server, and renders a film in it: scripts/try-image.sh <image>
set -eu
port=${PORT:-4800}
network=$(docker network create "try-video-$$")
trap 'docker rm --force "try-video-$$" "try-video-db-$$" >/dev/null 2>&1; docker network rm "$network" >/dev/null' EXIT
# The rest are more settings.
start() {
  docker rm --force "try-video-$$" >/dev/null 2>&1 || true
  docker run --detach --name "try-video-$$" --network "$network" --publish "127.0.0.1:$port:4800" \
    --env OWNER_KEY="$(openssl rand -hex 32)" "$@" >/dev/null
  curl --fail --silent --show-error --retry 30 --retry-delay 1 --retry-all-errors "http://127.0.0.1:$port/healthz" ||
    { docker logs "try-video-$$"; exit 1; }
}
docker run --detach --name "try-video-db-$$" --network "$network" --env POSTGRES_PASSWORD=test "${POSTGRES:-postgres:18}" >/dev/null
# While it is set up it listens only inside its container.
until docker exec "try-video-db-$$" pg_isready --quiet --host "try-video-db-$$" --username postgres; do sleep 1; done
start --env DATABASE_URL="postgres://postgres:test@try-video-db-$$:5432/postgres" "$1"
tables=$(docker exec "try-video-db-$$" psql --username postgres --tuples-only --no-align --command "SELECT count(*) FROM projects")
test "$tables" = 0
echo " with a server"
start "$1"
docker exec "try-video-$$" test -d data/video
echo " with the built-in database"
# Without `--input-type`, which the workers of the renderer would inherit and refuse.
docker exec "try-video-$$" node --eval '
  (async () => {
    const { video } = await import("./src/engine.ts");
    const { renderVideo } = await import("./src/film.ts");
    const { Effect, Schema } = await import("effect");
    const scenes = [{ text: "One", seconds: 0.5 }, { shape: "knot", seconds: 0.5 }];
    const cut = { id: crypto.randomUUID(), title: "Film", revision: 1, updated: new Date().toISOString(), scenes };
    const film = await Effect.runPromise(
      renderVideo(Schema.decodeUnknownSync(video)(cut), [], () => Effect.die("It has no media")),
    );
    console.log("\nRendered", film.length, "bytes");
  })();
'
