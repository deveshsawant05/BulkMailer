#!/usr/bin/env bash
set -euo pipefail
umask 077

workload=${1:-}
case "$workload" in
  backend|images|attachments) ;;
  *) exit 2 ;;
esac

role=$(cat "/etc/bulkmailer/storage-roles/$workload")
[[ $role =~ ^arn:aws:iam::[0-9]{12}:role/[A-Za-z0-9+=,.@_/-]+$ ]]
directory="/run/bulkmailer/aws/$workload"
install -d -o root -g root -m 0700 /run/bulkmailer/aws
install -d -o root -g 1000 -m 0750 "$directory"
credentials=$(mktemp "$directory/.credentials.XXXXXX")
trap 'rm -f "$credentials"' EXIT

# Use the instance profile as the sole AWS credential source on the host.
env -i PATH="$PATH" AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null \
  AWS_REGION=ap-southeast-2 AWS_METADATA_SERVICE_TIMEOUT=2 AWS_METADATA_SERVICE_NUM_ATTEMPTS=2 \
  aws sts assume-role --role-arn "$role" --role-session-name "bulkmailer-$workload" \
  --duration-seconds 1800 --no-cli-pager --output json \
  --query 'Credentials.{Version:`1`,AccessKeyId:AccessKeyId,SecretAccessKey:SecretAccessKey,SessionToken:SessionToken,Expiration:Expiration}' \
  > "$credentials"

printf '[profile bulkmailer]\ncredential_process = /bin/cat /run/bulkmailer/aws/credentials.json\n' |
  install -o root -g 1000 -m 0440 /dev/stdin "$directory/config"
chgrp 1000 "$credentials"
chmod 0440 "$credentials"
mv -f "$credentials" "$directory/credentials.json"
