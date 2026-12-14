#!/usr/bin/env bash
set -euo pipefail

base_url=${1%/}
revision=$2

for endpoint in /health /ready /api-docs; do
  for ((attempt = 1; attempt <= 20; attempt++)); do
    if headers=$(curl --silent --fail --connect-timeout 3 --max-time 6 \
      --dump-header - --output /dev/null "$base_url$endpoint") &&
      awk -v revision="$revision" -v endpoint="$endpoint" '
        /^HTTP\// { ok = ($2 == 200); matches = 0 }
        tolower($1) == "x-multition-revision:" {
          sub(/\r$/, "", $2); matches = ($2 == revision)
        }
        END { exit !(ok && (endpoint == "/api-docs" || matches)) }
      ' <<< "$headers"; then
      echo "$endpoint: 200"
      break
    fi
    if (( attempt == 20 )); then
      echo "$endpoint did not return HTTP 200 for revision $revision" >&2
      exit 1
    fi
    sleep 2
  done
done
