#!/usr/bin/env bash
set -euo pipefail
umask 077

exec 9>/run/lock/bulkmailer-deploy.lock
flock -w 120 9

domain=api.bulkmailer.tech
destination=/etc/bulkmailer/tls
caddy_data=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' relay-caddy-1)
[[ $caddy_data = /* ]]

# Take the newest complete certificate pair from the existing ACME store.
certificate=$(find "$caddy_data/caddy/certificates" -type f -path "*/$domain/$domain.crt" -printf '%T@ %p\n' |
  sort -nr | sed -n '1s/^[^ ]* //p')
[[ -n $certificate ]]
key=${certificate%.crt}.key
openssl x509 -in "$certificate" -noout -checkend 86400 >/dev/null
openssl verify -CApath /etc/ssl/certs -untrusted "$certificate" -verify_hostname "$domain" "$certificate" >/dev/null
[[ $(openssl x509 -in "$certificate" -pubkey -noout) == "$(openssl pkey -in "$key" -pubout)" ]]
if cmp -s "$certificate" "$destination/fullchain.pem" && cmp -s "$key" "$destination/privkey.pem"; then
  exit 0
fi

staging=$(mktemp -d "$destination/.sync.XXXXXX")
trap 'rm -f -- "$staging/"{old.crt,old.key,new.crt,new.key}; rmdir -- "$staging"' EXIT
cp -p -- "$destination/fullchain.pem" "$staging/old.crt"
cp -p -- "$destination/privkey.pem" "$staging/old.key"
install -m 0644 "$certificate" "$staging/new.crt"
install -m 0600 "$key" "$staging/new.key"
if mv -f -- "$staging/new.crt" "$destination/fullchain.pem" &&
  mv -f -- "$staging/new.key" "$destination/privkey.pem" &&
  docker exec bulkmailer-nginx-1 nginx -t &&
  docker exec bulkmailer-nginx-1 nginx -s reload; then
  exit 0
fi
mv -f -- "$staging/old.crt" "$destination/fullchain.pem"
mv -f -- "$staging/old.key" "$destination/privkey.pem"
docker exec bulkmailer-nginx-1 nginx -s reload
exit 1
