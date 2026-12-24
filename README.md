<div align="center">

# Libo

**Open source software for running a library, from the front desk to the reader's phone.**

[![CI](https://github.com/niranjan-7/libo-v2/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/niranjan-7/libo-v2/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-235c43)](LICENSE)

[Website](https://libo-library.vercel.app) · [Install](#install-it) · [Features](#what-it-does) · [Development](#work-on-the-code) · [Documentation](#documentation)

<img src="apps/landing/public/og.jpg" alt="A model library with shelves A to H and a yellow line leading from the door to one shelf. Text: Know where every book is." width="800">

</div>

Libo handles the catalog, lending, holds and fines, and gives readers a place to find books and talk about them. You host
it yourself. One installation can serve many organizations; each has up to three branches and a database of its own.

> [!NOTE]
> **Is it ready?** It is complete enough for a library to try for real, and has not been proven in long daily use yet.
> Online payments are simulated. Read [what it doesn't do](#what-it-doesnt-do) before you rely on it.

## Contents

- [What it looks like](#what-it-looks-like)
- [What it does](#what-it-does)
- [Who can do what](#who-can-do-what)
- [Install it](#install-it)
- [Look after it](#look-after-it)
- [How it works](#how-it-works)
- [Work on the code](#work-on-the-code)
- [When something doesn't work](#when-something-doesnt-work)
- [What it doesn't do](#what-it-doesnt-do)
- [Documentation](#documentation)
- [Contributing, security and license](#contributing-security-and-license)

## What it looks like

**The catalog**, with search, filters and what is on the shelf right now:

<img src="docs/images/catalog.webp" alt="The catalog: a search box, genres, a row of new books, and books marked Available or On loan" width="900">

**The desk**, where staff lend and take back books with a scanner:

<img src="docs/images/circulation.webp" alt="The circulation desk: loan counts, barcode scanning and looking up a library card" width="900">

**The floor map**, which shows the rack and shelf a book is on:

<img src="docs/images/map.webp" alt="The floor map: a plan with six racks, and the books on the chosen shelf" width="900">

**On a phone**, a reader's home page and library card:

<p>
<img src="docs/images/phone-home.webp" alt="A reader's home page with loans due and new arrivals" width="280">
&nbsp;&nbsp;
<img src="docs/images/phone-card.webp" alt="A library card with a QR code and a barcode" width="280">
</p>

## What it does

### For staff at the desk

- **Lending:** check out and return with a barcode scanner or the camera, renew, undo a mistake, print receipts.
- **Holds:** a waiting list for each book, a shelf for books to collect, and a pickup deadline.
- **Fines:** rates, a grace period and a cap, fine-free periods, waivers and requests for one.
- **Copies:** barcode and shelf labels, condition with photos, repairs and replacements, stocktakes, magazines.
- **Getting books in:** by hand, by ISBN with details from [Open Library](https://openlibrary.org), or from a CSV file.
- **Members:** requests to join, import from a CSV file, membership plans, a history of each reader with staff notes.
- **Self-checkout:** a kiosk mode for a tablet that can only lend books.
- **Between branches:** ask another branch for a copy, send it and receive it.

### For readers

- **Finding books:** search that copes with typos, new arrivals, saved searches with alerts, "Readers also borrowed".
- **Borrowing:** place holds and see your place in the queue, renew, get reminders before a book is due.
- **On the phone:** the site can be installed like an app, and carries the library card.
- **Reading:** a want-to-read list, history, yearly goals, private quotes and notes, a year in books.
- **Together:** reviews, lists, events and book clubs, challenges, public profiles for those who want one.
- **Families:** children's cards under a parent's account, with limits.
- **Taking part:** suggest or donate books, volunteer for shifts, write to the library.

### For whoever runs the library

- **Reports and trends** on screen, as CSV files, or by email on a schedule.
- **Opening hours and holidays**, which due dates and fines take into account.
- **Floor plans** drawn in the browser, which readers use to find a shelf.
- **Roles of your own**, such as a volunteer who only takes returns.
- **Your name, colour and logo** on the app, cards, labels and receipts.
- **Privacy:** people can download their data and delete their account; old loans forget who borrowed them.
- **Two-step sign-in, a log of staff actions, and a page with app errors.**

The full list, with the code and tests behind each part, is in [docs/feature-coverage.md](docs/feature-coverage.md).

## Who can do what

| Role | Belongs to | Can |
| :--- | :--- | :--- |
| **Owner** | An organization | Everything an admin can, appoint admins, and hand the organization over to someone else |
| **Admin** | An organization | Set up its libraries, people, roles, fines and floor plans |
| **Librarian** | One library | Run the desk, the catalog and the copies |
| **Custom role** | One library | What a reader can, plus permissions you choose: returns, checkouts, catalog, fines, reports, members |
| **Reader** | One library | Search, borrow, place holds and join in |

Whoever creates an organization owns it. Someone can be a reader in one library and a librarian in another.

## Install it

You need [Git](https://git-scm.com) and [Docker](https://docs.docker.com/get-docker/) with Compose. Allow about 2 GB of memory.

```bash
git clone https://github.com/niranjan-7/libo-v2.git
cd libo-v2
docker compose up -d
```

The first start takes a few minutes: it builds the app, makes its own passwords and keys, and sets up the databases.
You don't need a settings file. Then open **http://localhost:8080** and:

1. **Choose Create account.** The first person gets no special rights.
2. **Create your organization and its first library.** You are now its owner.
3. **Set up two-step sign-in** when asked. Owners and admins need an authenticator app on their phone.
4. **Add books** in the library, one by one, by ISBN or from a CSV file.
5. **Let people in:** approve their requests to join, or import your members from a CSV file.

**Just trying it?** Put `DEMO_SEED_ENABLED=true` in a file named `.env` next to `docker-compose.yml` and run
`docker compose up -d` again. An empty catalog then offers a **Load Demo Catalog** button.

### Before real people use it

It only answers on the computer it runs on until you change that. Before you open it to others:

- [ ] **Put HTTPS in front of it** and set `LIBO_URL`. Without HTTPS, people on other devices can't stay signed in.
- [ ] **Set up email** with any provider (`SMTP_HOST`, `EMAIL_FROM` and so on), for password links, reminders and reports.
- [ ] **Plan a backup every night**, copied to another machine, and try restoring one.
- [ ] **Keep a copy of the keys**, apart from the backups.
- [ ] **Read the privacy page** in the app and check it against the law where you are.

[docs/deployment.md](docs/deployment.md) explains HTTPS, email and all Docker settings, and installing without Docker.
[docs/runbook.md](docs/runbook.md) explains backups and keys.

## Look after it

Run these in the project's folder:

| To | Run |
| :--- | :--- |
| See whether it is well | `docker compose ps` |
| Read the API's log | `docker compose logs -f api` |
| Save all databases | `docker compose exec api libo backup` |
| Copy the backups out of Docker | `docker compose cp api:/backups ./backups` |
| Make a new password link for someone | `docker compose exec api libo password:reset person@example.com` |
| Help someone who lost their authenticator | `docker compose exec api libo two-factor:reset person@example.com` |
| Stop it and keep the data | `docker compose down` |

> [!CAUTION]
> `docker compose down --volumes` deletes everything, including the backups that are still inside Docker.

**To upgrade**, make a backup, then get the new version. The databases are brought up to date when it starts:

```bash
docker compose exec api libo backup
git pull
docker compose up -d --build
```

How to check an upgrade, go back to the old version, or restore a backup is in
[deployment.md](docs/deployment.md#upgrading) and the [runbook](docs/runbook.md#2-restoring).

## How it works

```mermaid
flowchart LR
    Browser["Web app<br/>React"] -->|"/api/v1"| API["API<br/>NestJS"]
    API --> Central[("Central database<br/>accounts, organizations")]
    API --> A[("Organization A<br/>books, loans, fines")]
    API --> B[("Organization B<br/>books, loans, fines")]
```

- **Every organization has its own PostgreSQL database.** The central one only knows people, organizations and where each
  database is. A query in one organization can't reach another's data.
- **For each request**, the API checks who is asking, whether they belong to the organization, and what their role allows.
  Only then does it open that organization's database.
- **Branches share the catalog, not the copies.** A book is described once for the organization. Copies, loans, holds and
  fines belong to one branch.
- **Two people can't borrow the same copy.** It is locked while it is lent, returned or set aside.
- **The record of payments is never rewritten.** A correction is a new entry; old ones stay as they were.
- **Regular work runs inside the API:** overdue fines, reminders, expired holds, scheduled reports. Several API instances
  can run side by side.

**Built with** TypeScript throughout, NestJS 11, TypeORM and PostgreSQL 16 for the API; React 18, Vite 6, React Router 7
and TanStack Query for the web app; Jest, Vitest and Playwright for tests.

The reasons behind this design are in [docs/architecture.md](docs/architecture.md), and how data is protected in
[docs/security-and-tenant-isolation.md](docs/security-and-tenant-isolation.md).

## Work on the code

### Set it up

You need Node.js 22, Git, and Docker for the database. With a PostgreSQL 16 server of your own instead, see
[CONTRIBUTING.md](CONTRIBUTING.md#set-up).

```bash
git clone https://github.com/niranjan-7/libo-v2.git
cd libo-v2
cp .env.example .env                      # settings that work for development
npm install
npm run db:up                             # starts PostgreSQL on port 5432
npm run build -w packages/contracts       # types shared by the API and the web app
npm run migration:run -w apps/api         # sets up the central database
```

Then start the two parts, each in its own terminal:

```bash
npm run build -w apps/api && npm run dev:api
```

```bash
npm run dev:web
```

| Address | What is there |
| :--- | :--- |
| http://localhost:5173 | The web app |
| http://localhost:3000/api/docs | Every API address, to read and try |
| http://localhost:3000/api/v1/health | Whether the API and its database are well |

Create an account and an organization, then choose **Load Demo Catalog** in the empty catalog to have some books.

### While you work

- **The web app** reloads by itself.
- **The API** runs from its build: stop it, then build and start it again after a change.
- **The shared types** have to be built again after a change in `packages/contracts`.
- **After pulling changes**, run `npm install`, build the shared types, and update the databases:
  ```bash
  npm run migration:run -w apps/api           # the central database
  npm run migration:tenant:run -w apps/api    # every organization's database
  ```

### Where things are

| Folder | What is in it |
| :--- | :--- |
| `apps/api` | The API. Each subject has a folder in `src/modules`; the databases are in `src/database` |
| `apps/web` | The web app. Screens are in `src/components`, by subject |
| `apps/e2e` | Tests in a real browser |
| `apps/landing` | The [website](https://libo-library.vercel.app) |
| `packages/contracts` | Types shared by the API and the web app |
| `infra` | Docker images and database setup |
| `docs` | The documentation listed [below](#documentation) |

### Commands

| Command | What it does |
| :--- | :--- |
| `npm run lint` | Checks the code's style |
| `npm run typecheck` | Checks the types |
| `npm test` | Unit and component tests; needs no database |
| `npm run test:integration` | Tests the API against PostgreSQL |
| `npm run build` | Builds everything |
| `npm run test:e2e` | Tests in a browser; needs the build and the database |
| `npm run db:up`, `npm run db:down` | Starts and stops the development database |
| `npm run db:reset` | **Deletes** the development database and starts an empty one |

The integration and browser tests need a little setup, described in
[CONTRIBUTING.md](CONTRIBUTING.md#before-you-open-a-pull-request). GitHub runs all checks on every pull request.

## When something doesn't work

| What you see | What to do |
| :--- | :--- |
| Port 8080 is already in use | Put `LIBO_PORT=8081` in `.env`, run `docker compose up -d` and open that port |
| Signing in works, but the next page asks again | Outside `localhost` this needs HTTPS, and `LIBO_URL` has to be exactly the address people open |
| No emails arrive | Email is off until `SMTP_HOST` and `EMAIL_FROM` are set. After that, the API's log says why one failed |
| An organization answers "being set up or repaired" | Its database could not be upgraded. See the [runbook](docs/runbook.md#3-upgrading-the-databases) |
| In development, the API doesn't start | Its message names the setting or database that is wrong. Check that `.env` exists and `npm run db:up` has run |
| In development, `@library/contracts` can't be found | Run `npm run build -w packages/contracts` |

Still stuck? [Open an issue](https://github.com/niranjan-7/libo-v2/issues) with what you did and what you saw.

## What it doesn't do

- **Take real payments.** Topping up a wallet is simulated; there is no payment provider behind it.
- **More than three branches** in one organization.
- **Text messages.** Messages are shown in the app and sent by email.
- **Other languages.** The app is in English only.
- **Schedule backups or encrypt them.** The runbook shows how to do it around the app.
- **Check a parent's consent.** The app records it; how to verify it is up to the library.

The complete list is in [docs/known-limitations.md](docs/known-limitations.md).

## Documentation

| I want to | Read |
| :--- | :--- |
| Install, secure or upgrade it | [deployment.md](docs/deployment.md) |
| Back up, restore, or help someone who can't sign in | [runbook.md](docs/runbook.md) |
| Look up a setting | [environment-variables.md](docs/environment-variables.md) |
| See every feature | [feature-coverage.md](docs/feature-coverage.md) |
| Know its limits | [known-limitations.md](docs/known-limitations.md) |
| Understand the design | [architecture.md](docs/architecture.md) |
| Know how data is kept apart and safe | [security-and-tenant-isolation.md](docs/security-and-tenant-isolation.md) |
| Find a table | [data-model.md](docs/data-model.md) |
| Use the API | [api-contract.md](docs/api-contract.md) |
| Change the code | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Contributing, security and license

**Contributing:** bug reports, ideas, tests, docs and code are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md);
everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

**Security:** please report a problem privately, not in an issue. [SECURITY.md](SECURITY.md) says how.

**License:** Copyright (C) 2026 Niranjan K. Licensed under the [GNU Affero General Public License v3.0](LICENSE). You may
use, change, host and sell this software. If you run a changed version for other people over a network, you must offer them
its source code under the same license.
