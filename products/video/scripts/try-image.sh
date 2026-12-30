#!/bin/sh
# Starts a built image, waits until it answers, and renders a film in it: scripts/try-image.sh <image>
set -eu
port=${PORT:-4800}
server=$(docker run --detach --publish "127.0.0.1:$port:4800" --env OWNER_KEY="$(openssl rand -hex 32)" "$1")
trap 'docker rm --force "$server" >/dev/null' EXIT
curl --fail --silent --show-error --retry 20 --retry-delay 1 --retry-all-errors "http://127.0.0.1:$port/healthz" ||
  { docker logs "$server"; exit 1; }
# Without `--input-type`, which the workers of the renderer would inherit and refuse.
docker exec "$server" node --eval '
  (async () => {
    const { video } = await import("./src/engine.ts");
    const { renderVideo } = await import("./src/render.ts");
    const scenes = [{ text: "One", seconds: 0.5 }, { shape: "knot", seconds: 0.5 }];
    const cut = { id: crypto.randomUUID(), title: "Film", revision: 1, updated: new Date().toISOString(), scenes };
    const film = await renderVideo(video.parse(cut));
    console.log("\nRendered", film.length, "bytes");
  })();
'
