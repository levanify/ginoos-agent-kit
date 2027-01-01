# What every scripts/image.sh needs: source it, then start containers by the names "$run-<something>" on the network "$run".
# All of them are removed at the end, also after a failure. Each product says itself what it looks at.
run="image-$$"
docker network create "$run" > /dev/null
clean_up() {
  docker ps --all --quiet --filter "name=^$run" | xargs --no-run-if-empty docker rm --force --volumes > /dev/null
  docker volume ls --quiet --filter "name=^$run" | xargs --no-run-if-empty docker volume rm > /dev/null
  docker network rm "$run" > /dev/null
}
trap clean_up EXIT

# Waits until an address answers. Shows what the containers say when it does not.
answers() {
  curl --fail --silent --show-error --output /dev/null --retry "${TRIES:-30}" --retry-delay 1 --retry-all-errors "$1" && return
  docker ps --all --quiet --filter "name=^$run" | xargs --no-run-if-empty --max-args 1 docker logs
  return 1
}
# The address of a port. Docker chooses it, so that runs side by side do not meet: at <container> <port>
at() { docker port "$1" "$2" | head -1 | sed "s/0.0.0.0/localhost/"; }
# A database for the other containers, at $DATABASE.
start_postgres() {
  docker run --detach --name "$run-db" --network "$run" --env POSTGRES_PASSWORD=test "${POSTGRES:-pgvector/pgvector:pg18}" > /dev/null
  # While it is set up it listens only inside its container.
  until docker exec "$run-db" pg_isready --quiet --host "$run-db" --username postgres; do sleep 1; done
  DATABASE="postgres://postgres:test@$run-db:5432/postgres"
}
# They stop in time, and by themselves.
stops() {
  docker stop --time 10 "$@" > /dev/null
  test "$(docker inspect --format '{{.State.ExitCode}}' "$@" | sort -u)" = 0
}
