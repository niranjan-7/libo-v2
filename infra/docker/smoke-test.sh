#!/bin/bash
# Installs the app as the README says, then signs up, backs up and restores. Used by CI.
# It runs as a project of its own, which is removed at the end, so an installation on the same machine is safe.
set -euo pipefail
cd "$(dirname "$0")/../.."
export LIBO_PORT="${LIBO_PORT:-8089}" COMPOSE_PROJECT_NAME=libo-smoke-test STAFF_TWO_FACTOR_REQUIRED=false MSYS_NO_PATHCONV=1
site="http://localhost:$LIBO_PORT"
found=$(mktemp)
finish() {
  code=$?
  [ $code -eq 0 ] || docker compose logs --tail 60 || true
  rm -f "$found"
  docker compose down --volumes --remove-orphans || true
  exit $code
}
trap finish EXIT

call() { # method path token body
  curl --silent --show-error --fail-with-body -X "$1" "$site/api/v1$2" -H 'Content-Type: application/json' ${3:+-H "Authorization: Bearer $3"} ${4:+-d "$4"}
}
field() { grep -o "\"$1\":\"[^\"]*\"" | head -1 | cut -d'"' -f4; }

docker compose up -d --build --wait --wait-timeout 420
echo "== The web app answers, on its own pages too"
curl -fsS "$site/" | grep -q '<div id="root">'
curl -fsS "$site/account" | grep -q '<div id="root">'

echo "== Signing up and starting a library"
token=$(call POST /auth/register "" '{"email":"owner@library.test","password":"Password123!","displayName":"Owner"}' | field token)
org=$(call POST /organizations "$token" '{"name":"Smoke","slug":"smoke","initialLibraryName":"First"}' | field organizationId)

echo "== The app's database login is no administrator"
[ "$(docker compose exec -T postgres psql -U postgres -tAc "SELECT rolsuper FROM pg_roles WHERE rolname = 'libo'")" = f ]

echo "== Backup, then a restore of one organization and of everything"
docker compose exec -T api libo backup
folder=$(docker compose exec -T api sh -c 'ls -d /backups/libo-*' | tr -d '\r')
call POST "/organizations/$org/libraries" "$token" '{"name":"Added later","slug":"later"}' > /dev/null
docker compose exec -T api libo restore "$folder" --organization smoke --yes
if docker compose exec -T api libo restore "$folder" --yes; then echo "It restored everything while the API was running" >&2; exit 1; fi
docker compose stop api
docker compose run --rm -T --user root api restore "$folder" --yes
docker compose up -d --wait
call GET /libraries/me "$token" | tee "$found" | grep -q '"First"'
if grep -q "Added later" "$found"; then echo "The restore kept a library from after the backup" >&2; exit 1; fi
echo "== All good"
