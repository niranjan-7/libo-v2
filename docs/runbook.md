# Operations & Database Runbook

This runbook establishes standard operating procedures (SOPs) for database backups, disaster recovery, tenant database provisioning, tenant migrations, and connection management.

---

## 1. Database Backup Procedures

Because the platform uses a hybrid multi-tenant model (one central control-plane database and separate isolated databases per tenant organization), backup procedures handle both the central metadata catalog and individual tenant databases.

### 1.1 Central Control-Plane Backup

The control plane stores user accounts, organization registries, memberships, invitations, and routing secrets.

```bash
# 1. Automated logical dump of control plane
pg_dump \
  -h "${CONTROL_PLANE_DB_HOST:-localhost}" \
  -p "${CONTROL_PLANE_DB_PORT:-5432}" \
  -U "${CONTROL_PLANE_DB_USER:-postgres}" \
  -F c -b -v \
  -f "/backups/control_plane_$(date +%Y%m%d_%H%M%S).dump" \
  "${CONTROL_PLANE_DB_NAME:-control_plane_db}"
```

### 1.2 Tenant Fleet Backup Automation

To snapshot all tenant databases, query the `tenant_database_registry` table in the control plane and execute individual dumps:

```bash
#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="/backups/tenants/$(date +%Y%m%d)"
mkdir -p "$BACKUP_DIR"

# Query active tenant database names from control-plane
TENANTS=$(psql -h "$CONTROL_PLANE_DB_HOST" -U "$CONTROL_PLANE_DB_USER" -d "$CONTROL_PLANE_DB_NAME" -t -A -c \
  "SELECT database_name FROM tenant_database_registry WHERE status IN ('HEALTHY', 'MIGRATION_FAILED')")

for T_DB in $TENANTS; do
  echo "Backing up tenant database: $T_DB..."
  pg_dump \
    -h "$TENANT_DB_HOST" \
    -p "$TENANT_DB_PORT" \
    -U "$TENANT_DB_USER" \
    -F c -b \
    -f "$BACKUP_DIR/${T_DB}.dump" \
    "$T_DB"
done

echo "Tenant fleet backup complete. Dumps stored in $BACKUP_DIR."
```

---

## 2. Disaster Recovery & Restore Procedures

### 2.1 Restoring the Control Plane

```bash
# 1. Drop and recreate clean database target
dropdb -h "$CONTROL_PLANE_DB_HOST" -U "$CONTROL_PLANE_DB_USER" "$CONTROL_PLANE_DB_NAME"
createdb -h "$CONTROL_PLANE_DB_HOST" -U "$CONTROL_PLANE_DB_USER" "$CONTROL_PLANE_DB_NAME"

# 2. Restore from custom-format backup
pg_restore \
  -h "$CONTROL_PLANE_DB_HOST" \
  -U "$CONTROL_PLANE_DB_USER" \
  -d "$CONTROL_PLANE_DB_NAME" \
  -v "/backups/control_plane_YYYYMMDD_HHMMSS.dump"

# 3. Verify control-plane migrations
npm run migration:run --workspace=@library/api
```

### 2.2 Restoring a Specific Tenant Database

If a single tenant database experiences corruption or accidental table modification:

```bash
TENANT_DB="tenant_acme_library_a1b2c3d4"

# 1. Terminate all active backend connections from NestJS connection pool
psql -h "$TENANT_DB_HOST" -U "$TENANT_DB_USER" -d postgres -c "
  SELECT pg_terminate_backend(pid)
  FROM pg_stat_activity
  WHERE datname = '$TENANT_DB' AND pid <> pg_backend_pid();
"

# 2. Re-create the target database
dropdb -h "$TENANT_DB_HOST" -U "$TENANT_DB_USER" "$TENANT_DB"
createdb -h "$TENANT_DB_HOST" -U "$TENANT_DB_USER" "$TENANT_DB"

# 3. Restore dump
pg_restore \
  -h "$TENANT_DB_HOST" \
  -U "$TENANT_DB_USER" \
  -d "$TENANT_DB" \
  -v "/backups/tenants/YYYYMMDD/${TENANT_DB}.dump"

# 4. Verify tenant migrations
npm run migration:tenant:run --workspace=@library/api
```

---

## 3. Tenant Provisioning Lifecycle

Tenant database provisioning is fully automated and triggered on organization registration:

1. **Organization Creation:**
   - The user submits an organization creation request (`POST /api/v1/organizations`).
   - One control-plane transaction inserts the organization, as `PROVISIONING`, and its creator's `OWNER` membership.
2. **Database Naming & Sanitization:**
   - Database name is generated deterministically: `tenant_${slug}_${orgIdPrefix}`.
   - Slugs are restricted to `[a-z0-9_]` with length ceilings. No client-supplied connection parameters are ever accepted.
3. **Registry Entry:**
   - A row is written to `tenant_database_registry` with `status = 'PROVISIONING'`, before the database exists, so it can be found if the process dies.
4. **Physical Creation, Schema and First Library:**
   - `CREATE DATABASE` runs on the server at `TENANT_DB_HOST`, as `TENANT_DB_USER`, connected to `TENANT_DB_ADMIN_DATABASE`.
   - All tenant migrations are applied, then the first library and the creator's reader profile are added.
5. **Opening:**
   - The registry entry becomes `HEALTHY` and the organization `ACTIVE`. Until then nobody can use it.

**When a step fails**, the database, the registry entry and the organization are removed, the person is asked to try again, and the slug is free. If the process dies halfway, a job (every 15 minutes) removes organizations still `PROVISIONING` after 15 minutes; so does the next attempt to use that slug. An organization marked `DISCARDING` is one whose removal hasn't succeeded yet; the server log says why.

---

## 4. Database Migration Management

The platform separates schema evolutions into two independent execution paths. Auto-sync (`synchronize: false`) is strictly disabled in all environments.

### 4.1 Running Control Plane Migrations
Applies central migrations to `control_plane_db`:
```bash
npm run migration:run --workspace=@library/api
```

### 4.2 Running Fleet-Wide Tenant Migrations
Applies new tenant schema versions across all tenant databases, including those where it failed before:
```bash
npm run migration:tenant:run --workspace=@library/api
```
Run the control-plane migrations first. The command exits with 1 if any database failed. An organization left on an old schema is marked `MIGRATION_FAILED` and answers 503 (within 30 seconds, for an API that is already running). Fix the cause and run it again: that puts it back.

To see where each database stands:
```sql
SELECT database_name, status, schema_version, migrated_at, last_error
FROM tenant_database_registry ORDER BY status, database_name;
```
`schema_version` is the number of the newest migration applied. It says `1.0.0` until the first run after upgrading to the version that records it.

To migrate a single specific organization tenant database:
```bash
npx ts-node -r tsconfig-paths/register ./src/database/cli/run-tenant-migrations.ts "<organization_id>"
```

---

## 5. Connection Pool Management & Monitoring

The NestJS API employs an LRU-managed `TenantConnectionService`:

- **Pool Size:** At most 5 connections per tenant database (`TENANT_DB_POOL_MAX`) and 12 tenant databases open at once (`TENANT_DB_MAX_POOLS`), per API instance.
- **Making Room:** Opening one more closes the pool unused for longest, never one that a request or job is still using. If the log says `All 12 tenant pools are busy`, raise `TENANT_DB_MAX_POOLS`, keeping the total under the server's `max_connections`.
- **Idle Eviction Policy:** Any tenant pool idle for >10 minutes is automatically destroyed and removed from the active map.
- **Graceful Shutdown:** On `SIGTERM` / `SIGINT`, `TenantConnectionService.onApplicationShutdown()` awaits active queries and cleanly destroys all open pools.

To inspect active PostgreSQL server connection counts:
```sql
SELECT datname, count(*) as active_connections
FROM pg_stat_activity
GROUP BY datname
ORDER BY active_connections DESC;
```
