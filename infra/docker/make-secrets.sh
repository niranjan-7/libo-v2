#!/bin/sh
# Makes the passwords and keys of a new installation, once. Later starts leave them alone.
set -eu
cd /run/libo
for name in postgres_password db_password jwt_secret two_factor_key; do
  if [ ! -s "$name" ]; then
    head -c 36 /dev/urandom | base64 | tr -d '\n' | tr '+/' '-_' > "$name.new"
    # Only the containers this volume is given to can see it, and they run as different users.
    chmod 444 "$name.new"
    mv "$name.new" "$name"
  fi
done
