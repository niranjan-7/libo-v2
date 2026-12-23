#!/bin/bash
# Runs once, when the database server is new. The app's login can create databases (every organization
# gets its own) but isn't an administrator of the server.
set -e
libo_password="${LIBO_DB_PASSWORD:-$(cat "${LIBO_DB_PASSWORD_FILE:-/dev/null}")}"
if [ -z "$libo_password" ]; then
  echo "Set LIBO_DB_PASSWORD or LIBO_DB_PASSWORD_FILE" >&2
  exit 1
fi
psql -v ON_ERROR_STOP=1 -v role="${LIBO_DB_USER:-libo}" -v password="$libo_password" -v db="$POSTGRES_DB" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE :"role" LOGIN CREATEDB NOSUPERUSER NOCREATEROLE NOREPLICATION PASSWORD :'password';
ALTER DATABASE :"db" OWNER TO :"role";
SQL
