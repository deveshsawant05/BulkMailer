#!/usr/bin/env bash
set -euo pipefail
umask 077

case "${1:-}" in
  images|attachments) cleanup=$1 ;;
  *) echo "Specify images or attachments." >&2; exit 2 ;;
esac
state=/etc/bulkmailer/releases
exec 9>/run/lock/bulkmailer-deploy.lock
flock -w 120 9
version=$(cat "$state/current")
[[ $version =~ ^[a-f0-9]{40}$ ]]
image=$(sed -n 's/^BACKEND_IMAGE=//p' "$state/$version.env")
[[ $image =~ ^[a-z0-9./:_-]+@sha256:[a-f0-9]{64}$ ]]
nft list table inet bulkmailer_metadata >/dev/null
exec docker run --rm --init --pull never --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 192m --pids-limit 64 \
  --network bulkmailer_egress --env-file "/etc/bulkmailer/$cleanup-maintenance.env" \
  --env AWS_EC2_METADATA_DISABLED=true \
  --env AWS_CONFIG_FILE=/run/bulkmailer/aws/config --env AWS_PROFILE=bulkmailer \
  --env BULKMAILER_ATTACHMENT_AWS_PROFILE=bulkmailer \
  --mount "type=bind,src=/run/bulkmailer/aws/$cleanup,dst=/run/bulkmailer/aws,readonly" \
  --env NODE_EXTRA_CA_CERTS=/run/bulkmailer/supabase-ca.pem \
  --mount type=bind,src=/etc/bulkmailer/supabase-ca.pem,dst=/run/bulkmailer/supabase-ca.pem,readonly \
  "$image" node "dist/cleanup-$cleanup.js"
