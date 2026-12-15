# Deploying Git Recipes

CI (`.github/workflows/ci.yml`) runs `npm test` and a docker build on every PR and push to `main`.
After a push to `main` passes, it publishes a multi-arch image to
`ghcr.io/corbui317/git-recipes` (tags `main` and `sha-<short>`). The package must be public.

## On the Ubuntu server

Install Docker Engine with the compose and buildx plugins (Docker's apt repo installs both), copy this `deploy/` folder to the server, then:

```sh
NOTIFY_URL='https://discord.com/api/webhooks/...' sudo -E ./install.sh   # NOTIFY_URL is optional
```

It sets up `/opt/git-recipes` and a systemd timer. The app is on http://<server>:3001 (the first sign-up becomes admin).

Every 5 minutes `poll.sh` checks whether the `main` image changed. If so it:

1. pulls the image, stops the app and copies `data/` to `backups/data-<timestamp>` (aborts if that fails; keeps the 10 newest),
2. restarts compose on the new image, then waits up to 2 minutes for the healthcheck,
3. if unhealthy: restores the previous image and the backup, never retries that version, and posts to Discord (if `NOTIFY_URL` is set).

Log: `/opt/git-recipes/.deploy/deploy.log`. If Docker is not running it logs one line and tries again later.
To retry a skipped version, delete its line from `.deploy/skipped`. Check the timer with `systemctl list-timers git-recipes.timer`.

## Sign-in

Passwords work with no extra setup. To add HTTPS (Tailscale Serve) and sign-in through Authentik, Authelia or Pocket ID, see `docs/sign-in.md`. The OIDC and `PUBLIC_URL` variables are passed through by `docker-compose.yml` and saved by `install.sh` in `/opt/git-recipes/.env`.
