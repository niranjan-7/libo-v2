# Libo

Software for running a library: the catalog, lending, reservations and fines, and a place for readers to discover books
and talk about them. One installation can serve many organizations, each with up to three branches and a database of its own.

- **At the desk:** check out and return with a scanner, holds, transfers, fines, member import, labels, receipts, a self-checkout kiosk.
- **For readers:** search, holds, renewals, a library card on the phone, reading goals, events, challenges, family cards.
- **For whoever runs it:** reports and trends, opening hours, custom roles, floor plans, email, backups.

The full list is in [docs/feature-coverage.md](docs/feature-coverage.md), and what it doesn't do is in
[docs/known-limitations.md](docs/known-limitations.md).

## Install it

You need [Docker](https://docs.docker.com/get-docker/) with Compose, and Git.

```bash
git clone https://github.com/niranjan-7/libo-v2.git
cd libo-v2
docker compose up -d
```

The first start builds the app, makes its passwords and keys, and sets up the databases, which takes a few minutes.
Then open **http://localhost:8080** and:

1. Choose **Create account**. The first person has no special rights; whoever creates an organization owns it.
2. Create your organization and its first library.
3. Set up two-step sign-in when asked. Owners and admins need an authenticator app on their phone.
4. Add books: one by one, by ISBN, or from a CSV file under **Copy Inventory**.

It only answers on this computer until you put HTTPS in front of it. That, email, upgrades and all settings are in
[docs/deployment.md](docs/deployment.md). Please set up [backups](docs/runbook.md) before you enter real data.

## Work on it

You need Node.js 22 and PostgreSQL 16 (the first command below starts it in Docker).

```bash
cp .env.example .env
npm install
npm run db:up                                       # PostgreSQL on port 5432
npm run build -w packages/contracts                 # types shared by the API and the web app
npm run migration:run -w apps/api                   # the central database
npm run build -w apps/api && npm run dev:api        # http://localhost:3000/api/v1
npm run dev:web                                     # http://localhost:5173, in another terminal
```

The API runs from its build: after changing it, build and start it again. The web app reloads by itself.
Tests, checks and pull requests are described in [CONTRIBUTING.md](CONTRIBUTING.md).

| Folder | What is in it |
| :--- | :--- |
| `apps/api` | The API: NestJS, TypeORM, PostgreSQL |
| `apps/web` | The web app: React, Vite, TanStack Query |
| `apps/e2e` | Browser tests (Playwright) |
| `apps/landing` | The public landing page |
| `packages/contracts` | Types shared by the API and the web app |
| `infra` | Docker images and database setup |
| `docs` | [Architecture](docs/architecture.md), [data model](docs/data-model.md), [API](docs/api-contract.md), [security](docs/security-and-tenant-isolation.md), [settings](docs/environment-variables.md), [operations](docs/runbook.md) |

## License

Copyright (C) 2026 Niranjan K

Licensed under the [GNU Affero General Public License v3.0](LICENSE). You may use, change and host this software. If you
run a changed version for other people over a network, you must offer them its source code under the same license.

Found a security problem? Please report it privately: see [SECURITY.md](SECURITY.md).
