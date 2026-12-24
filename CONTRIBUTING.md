# Contributing

Thank you for helping. Bug reports, ideas, tests, docs and code are all welcome.

- **A bug or an idea:** open an issue. For a bigger change, please do that before writing code, so nobody works in vain.
- **A security problem:** don't open an issue. See [SECURITY.md](SECURITY.md).

## Set up

Follow [Work on the code](README.md#work-on-the-code) in the README. `npm run db:up` makes a database login that isn't an administrator, as in
production. With a PostgreSQL server of your own, let the project make it:

```bash
DB_ADMIN_PASSWORD=<password of postgres> npm run db:role -w apps/api
```

## Before you open a pull request

```bash
npm run lint
npm run typecheck
npm test                      # unit and component tests
npm run test:integration      # the API against PostgreSQL; needs pg_dump, or PG_BIN_DIR set to where it is
npm run build
npm run size -w apps/web      # what a first visit downloads has a limit
npm run test:e2e              # in a browser; needs the build, and once:
                              #   npm exec -w apps/e2e -- playwright install chromium
```

GitHub runs the same checks, and installs the Docker images from scratch.

## What we look for

- **Tests** for what changed. The integration tests make organizations of their own and remove them.
- **Permissions:** a new route under a library goes in `apps/api/test/helpers/route-access.ts`, which says who may use it.
- **Personal data:** a new column that points to a person goes in `apps/api/src/modules/account/personal-data.ts`, so that
  their download and deletion include it.
- **Database changes** are new migrations, added to the list in `database/tenant/migrations/index.ts` or
  `database/control-plane/index.ts`. Never change one that has been released.
- **Accessibility:** screens work with a keyboard and in light and dark. The browser tests check the main ones.
- **Text in the app** is short, plain English.

Keep a pull request to one subject, and say in it what changed and why. By contributing you agree that your work is
licensed under the project's [license](LICENSE), AGPL-3.0.
