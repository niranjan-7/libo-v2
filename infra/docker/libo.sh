#!/bin/sh
# The commands of the API image, for example: docker compose exec api libo backup
set -eu

# Docker secrets: NAME_FILE names a file that holds NAME. A value given directly wins.
for name in CONTROL_PLANE_DB_PASSWORD TENANT_DB_PASSWORD JWT_SECRET TWO_FACTOR_KEY SMTP_PASSWORD; do
  eval "value=\${$name:-} file=\${${name}_FILE:-}"
  if [ -z "$value" ] && [ -n "$file" ]; then
    value=$(cat "$file")
    export "$name=$value"
  fi
done

app=/app/apps/api/dist/apps/api/src
command=${1:-start}
[ $# -eq 0 ] || shift
case "$command" in
  start) exec node "$app/main.js" ;;
  migrate) node "$app/database/cli/run-control-plane-migrations.js" && exec node "$app/database/cli/run-tenant-migrations.js" ;;
  backup) exec node "$app/database/cli/backup.js" "$@" ;;
  restore) exec node "$app/database/cli/restore.js" "$@" ;;
  password:reset) exec node "$app/database/cli/reset-password.js" "$@" ;;
  two-factor:reset) exec node "$app/database/cli/reset-two-factor.js" "$@" ;;
  owner:change) exec node "$app/database/cli/change-owner.js" "$@" ;;
  *)
    echo "Use: libo start | migrate | backup | restore <folder> [--organization <id or short name>] --yes | password:reset <email> | two-factor:reset <email> | owner:change <short name> <email>" >&2
    exit 64
    ;;
esac
