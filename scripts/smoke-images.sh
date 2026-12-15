#!/usr/bin/env bash
set -euo pipefail

runtime_image=$1
migration_image=$2
revision=$3
script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
network="multition-ci-$$"
database="$network-db"
api="$network-api"
migration="$network-migrate"

cleanup() {
  docker rm -f "$api" "$migration" "$database" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
docker network create "$network" >/dev/null
trap cleanup EXIT

docker run -d --name "$database" --network "$network" \
  -e POSTGRES_USER=multition -e POSTGRES_PASSWORD=multition -e POSTGRES_DB=multition \
  postgres:18-bookworm >/dev/null

for ((attempt = 1; attempt <= 30; attempt++)); do
  if docker exec "$database" pg_isready -q -h 127.0.0.1 -U multition -d multition; then
    break
  fi
  if (( attempt == 30 )); then
    docker logs "$database" >&2
    exit 1
  fi
  sleep 2
done

database_url="postgresql://multition:multition@$database:5432/multition"
docker run --rm --name "$migration" --network "$network" \
  -e NODE_ENV=production -e "DATABASE_URL=$database_url" "$migration_image"
docker run -d --name "$api" --network "$network" -p 127.0.0.1::4000 \
  -e "DATABASE_URL=$database_url" "$runtime_image" >/dev/null

api_address=$(docker port "$api" 4000/tcp)
if ! bash "$script_dir/check-api.sh" "http://$api_address" "$revision"; then
  docker logs "$api" >&2
  exit 1
fi
