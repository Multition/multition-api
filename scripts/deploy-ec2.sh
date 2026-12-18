#!/usr/bin/env bash
set -euo pipefail

revision=$1
repository_uri=$2
region=$3
public_url=$4
script_dir=$(cd -- "$(dirname -- "$0")" && pwd)

[[ "$revision" =~ ^[a-f0-9]{40}$ && "$public_url" =~ ^https://[a-zA-Z0-9.-]+/?$ ]]
runtime_image="$repository_uri:$revision"
migration_image="$repository_uri:migrate-$revision"
current=multition-api
previous=multition-api-previous

exec 9>/run/lock/multition-api-release.lock
flock -w 30 9
test -r /etc/multition/api.env
test -r /etc/multition/migrate.env

database_ca=/etc/multition/supabase-ca.crt
database_mount=()
if [[ -r "$database_ca" ]]; then
  database_mount=(--mount "type=bind,source=$database_ca,target=$database_ca,readonly")
fi

current_image=$(docker container inspect --format '{{.Config.Image}}' "$current" 2>/dev/null || true)
if [[ "$current_image" == "$runtime_image" ]]; then
  bash "$script_dir/check-api.sh" 'http://127.0.0.1:4000' "$revision"
  bash "$script_dir/check-api.sh" "$public_url" "$revision"
  echo "Release $revision is already running and passed checks."
  exit 0
fi

docker_config=$(mktemp -d)
export DOCKER_CONFIG="$docker_config"
swapping=false
had_previous=false
finish() {
  local status=$?
  if (( status != 0 )) && [[ "$swapping" == true ]]; then
    docker rm -f "$current" > /dev/null 2>&1 || true
    if [[ "$had_previous" == true ]]; then
      if docker rename "$previous" "$current" && docker start "$current" >/dev/null; then
        echo 'Previous API container restored. Database migrations remain applied.' >&2
      else
        echo 'Automatic rollback failed. Inspect the instance via Systems Manager.' >&2
      fi
    fi
  fi
  rm -rf -- "$docker_config"
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

aws ecr get-login-password --region "$region" |
  docker login --username AWS --password-stdin "${repository_uri%%/*}" >/dev/null
docker pull "$runtime_image"
docker pull "$migration_image"
image_revision=$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$runtime_image")
[[ "$image_revision" == "$revision" ]]
docker run --rm --env-file /etc/multition/migrate.env --env NODE_ENV=production \
  "${database_mount[@]}" "$migration_image"

if docker container inspect "$current" >/dev/null 2>&1; then
  if docker container inspect "$previous" >/dev/null 2>&1; then
    docker rm "$previous" >/dev/null
  fi
  docker rename "$current" "$previous"
  had_previous=true
  swapping=true
  docker stop "$previous" >/dev/null
fi
swapping=true
docker run -d --name "$current" --init --restart unless-stopped \
  --publish 127.0.0.1:4000:4000 --env-file /etc/multition/api.env \
  "${database_mount[@]}" \
  --env NODE_ENV=production --env PORT=4000 \
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  "$runtime_image" >/dev/null

bash "$script_dir/check-api.sh" 'http://127.0.0.1:4000' "$revision"
bash "$script_dir/check-api.sh" "$public_url" "$revision"
swapping=false
echo "Release $revision passed local and public checks."
