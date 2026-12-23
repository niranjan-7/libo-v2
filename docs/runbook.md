# Running Libo

Commands for the Docker installation start with `docker compose exec api libo`. Without Docker, the same commands are
`npm run <command> -w apps/api -- <arguments>`; they need `pg_dump` and `pg_restore` of the server's major
version, such as 16, on the `PATH` or in `PG_BIN_DIR`. With another version they stop and say so.

## 1. Backups

There is a central database (accounts, organizations) and one for each organization. One command saves them all while
people keep working:

```bash
docker compose exec api libo backup
```

It writes a folder such as `libo-20261223-021500`, with a list of what is in it and a checksum for each file. A folder
whose name ends in `.unfinished` was interrupted and can be deleted.

**Copy it off the machine.** In Docker it is in a volume, which is lost with the machine:

```bash
docker compose cp api:/backups ./backups
```

**How often:** every night suits most libraries, since a restore loses what came after. Keep a week of them, and one a
month for a year. Delete older ones yourself. On Linux, for example, in `crontab -e`:

```
15 2 * * * cd /srv/libo-v2 && docker compose exec -T api libo backup && docker compose cp api:/backups/. /mnt/other-disk/libo
```

**Also keep the keys**, apart from the backups and only once. They aren't in a backup, and without `two_factor_key`
everyone has to set up two-step sign-in again:

```bash
docker compose cp api:/run/libo ./libo-keys
```

A backup holds everyone's personal data and is not encrypted. Keep it where only you can read it. Someone who deletes
their account is still in older backups until you delete those.

**Try a restore** now and then on another computer. A backup nobody has restored is only a hope.

## 2. Restoring

A restore first loads everything into new databases. If that fails, nothing has changed. Then it puts them in place and
brings them up to date. The databases from before are kept under names like `tenant_..._old_261223021500`.

**One organization**, for example after a mistake. Everyone else carries on; accounts stay as they are. Give its id or
short name:

```bash
docker compose exec api ls /backups
docker compose exec api libo restore /backups/libo-20261223-021500 --organization city-library --yes
```

**Everything**, for example on a new machine. The API has to be stopped:

```bash
docker compose cp ./backups/. api:/backups          # on a new machine, after docker compose up -d
docker compose stop api
docker compose run --rm --user root api restore /backups/libo-20261223-021500 --yes
docker compose up -d
```

On a new machine, put the keys you kept back before anyone signs in:

```bash
docker compose run --rm --no-deps -v "$PWD/libo-keys/two_factor_key:/key:ro" --entrypoint sh secrets -c 'rm -f /run/libo/two_factor_key && cp /key /run/libo/two_factor_key && chmod 444 /run/libo/two_factor_key'
docker compose restart api
```

Organizations that joined after the backup aren't in it. Their databases stay on the server, but nothing points to them.

When you are sure, drop the databases from before:

```bash
docker compose exec postgres psql -U postgres -l
docker compose exec postgres psql -U postgres -c 'DROP DATABASE "tenant_..._old_261223021500"'
```

## 3. Upgrading the databases

The Docker installation does this whenever the API starts (`MIGRATE_ON_START=true`). By hand, the central database goes first:

```bash
npm run migration:run -w apps/api
npm run migration:tenant:run -w apps/api                      # all organizations
npm run migration:tenant:run -w apps/api -- <organization id>  # or one
```

Only one of these runs at a time, however many are started. An organization whose upgrade fails is marked
`MIGRATION_FAILED` and answers 503 until a later run succeeds; the others carry on. To see where each one stands:

```sql
SELECT database_name, status, schema_version, migrated_at, last_error
FROM tenant_database_registry ORDER BY status, database_name;
```

## 4. People who can't sign in

- **Forgot the password, and email isn't set up:** `libo password:reset person@example.com` prints a link that works once,
  for an hour. First make sure, outside the app, that the request is really theirs.
- **Lost the phone and the recovery codes:** `libo two-factor:reset person@example.com`.
- **The owner of an organization is gone:** `libo owner:change city-library person@example.com` makes another member the
  owner and the old one an admin. First make sure, outside the app, that the library wants this. An owner who can still
  sign in does it in the Organization Hub.

## 5. How an organization gets its database

1. Someone creates an organization. It starts as `PROVISIONING`, and so does its entry in `tenant_database_registry`.
2. A database named `tenant_<short name>_<start of its id>` is created, gets every migration, and its first library.
3. The entry becomes `HEALTHY` and the organization `ACTIVE`. Until then nobody can use it.

If a step fails, all of it is removed and the short name is free again. What an interrupted attempt leaves behind is
removed by a job every 15 minutes. An organization marked `DISCARDING` couldn't be removed yet; the log says why.

## 6. Connections

Each API instance keeps connections open to the central database and to at most `TENANT_DB_MAX_POOLS` organizations. To
open another, it closes the one unused for longest, never one in use. If the log says `All 12 tenant pools are busy`,
raise that number, keeping the total under the server's `max_connections`. To see what is open:

```sql
SELECT datname, count(*) FROM pg_stat_activity GROUP BY datname ORDER BY 2 DESC;
```
