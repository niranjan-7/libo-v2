# Security

## Reporting a problem

Please report it privately, not in an issue: on GitHub, open the repository's **Security** tab and choose
**Report a vulnerability**. Only the maintainers can see it.

Tell us what someone could do with it, how to repeat it, and which version (the commit) you looked at. Please test on an
installation of your own, never on one with other people's data.

This is a small project without a bounty or a promised response time. You will hear whether we can confirm it, and be
credited in the fix unless you'd rather not be. Please give us time to release a fix before you publish anything.

## Which versions get fixes

The newest one, on the `master` branch. Upgrading is described in [docs/deployment.md](docs/deployment.md).

## If you host it

- Put HTTPS in front of it, and keep two-step sign-in on for owners and admins.
- Keep backups somewhere else, and as safe as the database: they hold everyone's data.
- Set passwords and keys of your own. With `NODE_ENV=production` the API refuses to start with the ones from this repository.

[docs/security-and-tenant-isolation.md](docs/security-and-tenant-isolation.md) describes how the app protects data.
