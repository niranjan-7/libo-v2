# Settings

The API reads these from the environment, or from a `.env` file in the repository's root. The Docker installation sets
most of them itself; what you can change there is in [deployment.md](deployment.md).

## The app

| Setting | Default | What it does |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | `production` turns on secure cookies and two-step sign-in for owners and admins, and refuses published passwords and keys. |
| `PORT` | `3000` | Port of the API. |
| `API_PREFIX` | `/api/v1` | Start of every API address. |
| `CORS_ORIGIN` | `http://localhost:5173` | Address people open the web app at. Links in emails use it too. |
| `TRUST_PROXY` | none | How many proxies are in front of the API, so that limits per address see the real one. |
| `SLOW_REQUEST_MS` | `500` | Slower requests are logged. `0` turns it off. |
| `APP_RELEASE`, `VITE_APP_RELEASE` | none | Version shown in error monitoring, for the API and (when building) the web app. |

## Databases

`CONTROL_PLANE_DB_*` is for the central database with accounts and organizations, `TENANT_DB_*` for the server where each
organization gets its own.

| Setting | Default | What it does |
| :--- | :--- | :--- |
| `CONTROL_PLANE_DB_HOST`, `TENANT_DB_HOST` | `localhost` | Server. |
| `CONTROL_PLANE_DB_PORT`, `TENANT_DB_PORT` | `5432` | Port. |
| `CONTROL_PLANE_DB_USER`, `TENANT_DB_USER` | `postgres` | Login. Use one that can create databases but isn't an administrator, such as `libo` in `.env.example`; `npm run db:role -w apps/api` makes it. |
| `CONTROL_PLANE_DB_PASSWORD`, `TENANT_DB_PASSWORD` | `postgres` | Its password. The published ones are refused in production. |
| `CONTROL_PLANE_DB_NAME` | `control_plane_db` | Name of the central database. |
| `TENANT_DB_ADMIN_DATABASE` | `postgres` | Existing database to connect to for creating and dropping others. Some hosted services call it something else, such as `defaultdb`. |
| `MIGRATE_ON_START` | `false` | `true` brings all databases up to date before the API starts. Several instances starting together do it once. |
| `CONTROL_PLANE_DB_POOL_MAX`, `TENANT_DB_POOL_MAX`, `TENANT_DB_MAX_POOLS` | `15`, `5`, `12` | Connections to the central database, to each organization's, and how many of those are open at once. Keep the first plus the product of the others below the server's `max_connections`. |
| `TENANT_DB_POOL_IDLE_CLOSE_MS` | `600000` | Closes an organization's connections when unused for this long. |
| `DB_STATEMENT_TIMEOUT_MS` | `15000` | Stops queries that take longer. |
| `DB_CONNECT_TIMEOUT_MS` | `5000` | Gives up waiting for a connection. |
| `DB_POOL_IDLE_TIMEOUT_MS`, `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` | `30000` | Closes idle connections, and transactions left open. |
| `HEALTH_DB_SLOW_MS`, `HEALTH_DB_TIMEOUT_MS` | `250`, `3000` | When the health check says "degraded" and "down". |

## Security

| Setting | Default | What it does |
| :--- | :--- | :--- |
| `JWT_SECRET` | none, required | Signs sessions; at least 32 characters. A new value signs everyone out. |
| `TWO_FACTOR_KEY` | `JWT_SECRET` | Encrypts the secrets of authenticator apps; at least 32 characters. Set it before anyone turns two-step sign-in on: with another value, everyone has to set it up again. |
| `STAFF_TWO_FACTOR_REQUIRED` | `true` in production | Owners and admins must use two-step sign-in. |
| `REGISTRATION_LIMIT` | `30` | Registrations allowed from one address in 15 minutes. |

## Email, jobs and lookups

| Setting | Default | What it does |
| :--- | :--- | :--- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | off, `587` | Any provider's mail server. Port 465 uses TLS from the start, others switch to it. |
| `EMAIL_FROM` | off | Sender, such as `"My Library <library@example.com>"`. Email is off until this and `SMTP_HOST` are set. |
| `SCHEDULED_JOBS_ENABLED` | `true` | Overdue fines, reminders, expired holds and so on. Safe on several instances. |
| `BOOK_LOOKUP_ENABLED` | `true` | Looks up books and covers at openlibrary.org by ISBN, title and author. |
| `DEMO_SEED_ENABLED` | `false` in production | Allows loading the demo catalog. |

## Commands only

| Setting | What it does |
| :--- | :--- |
| `BACKUP_DIR` | Where `backup` writes when no folder is given; `backups` otherwise. |
| `PG_BIN_DIR` | Folder with `pg_dump` and `pg_restore` of the server's major version, when those on the `PATH` are missing or of another version. |
| `DB_ADMIN_USER`, `DB_ADMIN_PASSWORD` | A database administrator, for `db:role`. Don't keep these in `.env`. |
| `API_PROXY_TARGET` | Where the web app's development server sends API calls; `http://localhost:3000` otherwise. |
