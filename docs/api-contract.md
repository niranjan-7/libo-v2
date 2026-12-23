# API

The web app uses a JSON API under `/api/v1`. It has no promise of staying the same between versions.

- **Every address, with its fields:** open `/api/docs` on a running installation.
- **The types** requests and answers have: [`packages/contracts/src/index.ts`](../packages/contracts/src/index.ts).
- **Who may use what:** [`apps/api/test/helpers/route-access.ts`](../apps/api/test/helpers/route-access.ts) lists every
  address under a library with the roles it needs. A test keeps it complete.

## Signing in

`POST /auth/login` sets a cookie that scripts can't read. Programs can send the `token` from its answer instead, as
`Authorization: Bearer <token>`. With the cookie, anything but `GET` also needs the header `X-Requested-With`, which other
websites can't send. With two-step sign-in on, a code is asked for in a second step.

## Addresses

| Start | For |
| :--- | :--- |
| `/auth`, `/account` | Signing in, and one's own account, devices, data and settings |
| `/organizations`, `/invitations`, `/ownership-offers`, `/libraries` | Organizations, their members and owner, and finding and joining libraries |
| `/organizations/:orgId/libraries/:libraryId/...` | Everything inside a library: `catalog`, `inventory`, `circulation`, `events` and so on |
| `/health` | Whether it runs |

## Errors

`400` something in the request is wrong, `401` not signed in, `403` not allowed, `404` not there or not visible to you,
`409` doesn't fit the current state (such as a copy that is already lent), `429` too many tries, `503` a database is
unreachable, slow or being upgraded. The answer's `message` is written for the person using the app.
