#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if [[ $EUID != 0 || $# != 1 || ! $1 =~ ^[a-f0-9]{40}$ ]]; then
  echo "Run as root with an approved 40-character commit SHA." >&2
  exit 2
fi
version=$1
state=/etc/bulkmailer/releases
candidate="$state/$version.env"
[[ -f $candidate ]] || { echo "Approved release manifest is missing." >&2; exit 2; }

exec 9>/run/lock/bulkmailer-deploy.lock
flock -n 9 || { echo "Another deployment is running." >&2; exit 1; }

for key in BACKEND_IMAGE WORKER_IMAGE NGINX_IMAGE; do
  if [[ $(grep -cE "^${key}=[a-z0-9./:_-]+@sha256:[a-f0-9]{64}$" "$candidate") != 1 ]]; then
    echo "Release manifest must contain one digest reference for each image." >&2
    exit 2
  fi
done
if [[ $(wc -l < "$candidate") != 3 ]]; then
  echo "Release manifest must contain only the three image references." >&2
  exit 2
fi

compose() {
  env -u BACKEND_IMAGE -u WORKER_IMAGE -u NGINX_IMAGE -u COMPOSE_PROFILES \
    docker compose --env-file /etc/bulkmailer/ingress.env --env-file "$candidate" "$@"
}

# Launch only the web services. Keep delivery disabled until hosted isolation and synthetic acceptance are approved.
compose config --quiet
nft list table inet bulkmailer_metadata >/dev/null
systemctl start bulkmailer-storage-credentials@backend.service
systemctl is-active --quiet bulkmailer-storage-credentials@backend.timer
compose pull backend nginx
compose up -d --wait --wait-timeout 90 backend nginx
https_port=$(compose port nginx 443)
https_port=${https_port##*:}
[[ $https_port =~ ^[0-9]{1,5}$ ]]
probe() {
  curl --silent --show-error --connect-timeout 3 --max-time 10 \
    --resolve "api.bulkmailer.tech:$https_port:127.0.0.1" \
    --output /dev/null --write-out '%{http_code}' \
    "https://api.bulkmailer.tech:$https_port$1"
}
[[ $(probe /health) == 200 ]]
[[ $(probe /api/v1/internal/delivery/status) == 404 ]]
temporary=$(mktemp "$state/current.XXXXXX")
trap 'rm -f -- "$temporary"' EXIT
printf '%s\n' "$version" > "$temporary"
mv -f -- "$temporary" "$state/current"
printf 'Verified deployment %s\n' "$version"
