# Installing Libo

## 1. With Docker

```bash
docker compose up -d
```

This starts PostgreSQL, the API and the web app from the `docker-compose.yml` in the repository's root. The passwords and
keys are made on the first start and kept in a volume. A small library needs about 2 GB of memory.

Settings go in a file named `.env` next to `docker-compose.yml`. All are optional; after a change, run
`docker compose up -d` again.

| Setting | Default | What it does |
| :--- | :--- | :--- |
| `LIBO_URL` | `http://localhost:8080` | Address people open. Has to be exact, with `https://` and without a slash at the end. |
| `LIBO_PORT` | `8080` | Port on this machine. |
| `LIBO_BIND` | `127.0.0.1` | Who can reach that port: this machine only, or `0.0.0.0` for everyone. |
| `LIBO_PROXIES` | `1` | Proxies in front of the API. `2` when you put one of your own in front. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | off | Email, through any provider. |
| `STAFF_TWO_FACTOR_REQUIRED` | `true` | Owners and admins must use two-step sign-in. |
| `BOOK_LOOKUP_ENABLED` | `true` | Looks up books and covers at openlibrary.org. |
| `DEMO_SEED_ENABLED` | `false` | Allows loading the demo catalog. |

### HTTPS

Browsers only keep people signed in over HTTPS, except on the same computer at `localhost`. The camera scanner and the
installable app need it too. Any proxy will do. With [Caddy](https://caddyserver.com), which gets the certificate itself:

```
library.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

and in `.env`:

```env
LIBO_URL=https://library.example.com
LIBO_PROXIES=2
```

The proxy has to add the visitor's address to `X-Forwarded-For`, as Caddy does. With nginx:
`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`.

### Upgrading

Make a [backup](runbook.md) first, and note the version you have. The databases are brought up to date when the API starts.
The site is away for some seconds, longer with many organizations; people stay signed in.

```bash
git rev-parse --short HEAD
docker compose exec api libo backup
git pull
docker compose up -d --build
docker compose logs api | grep -E "up to date|could not be upgraded"
```

The last line says how it went. An organization that could not be upgraded is closed until a later version succeeds; its
data is as it was, and the others carry on.

**Going back** means restoring that backup with the version that made it. What was entered since the upgrade is lost.

```bash
git checkout <the version you noted>
docker compose build
docker compose stop api
docker compose run --rm --user root api restore /backups/libo-20261223-021500 --yes
docker compose up -d
```

`docker compose run --rm --entrypoint ls api /backups` lists the backups, also when the API doesn't start. To upgrade again
later, `git checkout master` first.

### Removing

`docker compose down` stops it and keeps the data. `docker compose down --volumes` **deletes everything**, backups in the
volume included.

## 2. Without Docker

You need Node.js 22, PostgreSQL 16 or newer, and a web server.

1. Copy `.env.example` to `.env` and set `NODE_ENV=production`, `CORS_ORIGIN`, `TRUST_PROXY=1`, and passwords and keys of
   your own. All settings are in [environment-variables.md](environment-variables.md).
2. Build it and set up the database login and the databases:
   ```bash
   npm ci
   npm run build
   DB_ADMIN_PASSWORD=<password of postgres> npm run db:role -w apps/api
   npm run migration:run -w apps/api
   npm run migration:tenant:run -w apps/api
   ```
3. Keep `npm run start -w apps/api` running, for example with systemd. Several instances on one database are fine.
4. Serve `apps/web/dist` and pass `/api/` on to the API. [`infra/docker/web.nginx.conf`](../infra/docker/web.nginx.conf)
   is a working example for nginx.

`apps/web/dist` and the API have to share one address: the web app calls `/api/v1` where it is served.

## 3. An installation that uses `postgres`

Older versions signed in to PostgreSQL as its administrator. To change that, set `CONTROL_PLANE_DB_USER` and
`TENANT_DB_USER` to `libo`, with a new password, stop the API, and run:

```bash
DB_ADMIN_PASSWORD=<password of postgres> npm run db:role -w apps/api
```

It makes the login and gives it the databases that are there. Running it again does no harm.

In production the API no longer starts with the password `postgres` or another published one.

## 4. Is it well?

| Address | Answer |
| :--- | :--- |
| `/api/v1/health/live` | `{"live":true}` when the API runs |
| `/api/v1/health/ready` | `{"ready":true}` when it also reaches the central database |
| `/api/v1/health` | More detail, with how long the database takes to answer |

Owners and admins see server errors and browser crashes under **App errors** in the Organization Hub. With email set up, they
also get new ones by email, at most once a day; each of them can turn that off there. Slow requests are in the API's log.
