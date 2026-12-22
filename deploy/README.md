# Deploying Git Recipes

CI (`.github/workflows/ci.yml`) runs the api tests, the web checks, the Playwright smoke test and a docker build of both containers on every PR and push to `main`.
After a push to `main` passes, it publishes three multi-arch images, `ghcr.io/corbui317/git-recipes-api`, `-web` and `-mcp` (tags `main` and `sha-<short>`; `main` only moves for the newest commit). All three packages must be public.
The `web` container (nginx) serves the app on port 3000 and proxies `/api` to the `api` container, which has no published port.

## On the Ubuntu server

Install Docker Engine with the compose and buildx plugins (Docker's apt repo installs both), copy this `deploy/` folder to the server, then:

```sh
NOTIFY_URL='https://discord.com/api/webhooks/...' sudo -E ./install.sh   # NOTIFY_URL is optional
```

It sets up `/opt/git-recipes` and a systemd timer. The app is on port 3000, bound to the server itself (`127.0.0.1`): reach it from other devices with `sudo tailscale serve --bg 3000` (see Passkeys below). The first sign-up becomes admin.

Every 5 minutes `poll.sh` checks whether the `main` api or web image changed. If so it:

1. pulls both images, stops the app and copies `data/` to `backups/data-<timestamp>` (aborts if that fails; keeps the 10 newest),
2. restarts compose on the new images, then waits up to 2 minutes for both healthchecks,
3. if unhealthy: restores the previous images and the backup, never retries that version, and posts to Discord (if `NOTIFY_URL` is set).

After a healthy deploy it removes the images that used to be "previous", one by one. It never prunes, so other apps' images are left alone.

Log: `/opt/git-recipes/.deploy/deploy.log`. If Docker is not running it logs one line and tries again later.
To retry a skipped version, delete its line from `.deploy/skipped`. Check the timer with `systemctl list-timers git-recipes.timer`.

## Updating poll.sh

`poll.sh` does not update itself. When it changes on `main`, run this on the server:

```sh
cd "$(mktemp -d)" && curl -fsSLO https://raw.githubusercontent.com/corbui317/git-recipes/main/deploy/poll.sh &&
  sudo install -m 755 -o "$(stat -c %U /opt/git-recipes)" poll.sh /opt/git-recipes/poll.sh
```

The next timer run uses it. Nothing needs restarting.

## Upgrading from the single-container version

The app is now two containers (`git-recipes-api`, `git-recipes-web`) and the old `git-recipes` image is no longer published. Once, on the server:

```sh
cd /opt/git-recipes && docker compose down          # stops the old git-recipes container
# copy the new deploy/ folder over, then re-run the installer from it:
sudo -E ./install.sh                                # installs the new compose file and poll.sh, starts both containers
```

Until `install.sh` is re-run, the old `poll.sh` keeps watching the old image and the server stays on the old version. The first deploy has no previous images to roll back to; a failed one still restores `data/`.

## Upgrading to the hardened server (v3)

- **Everyone signs in again once.** Sessions are now signed cookies, so the old session table is dropped. Deleting `data/secret` later signs everyone out the same way.
- Unused invite links from before stop working (invites are stored hashed now and last 7 days): make new ones in Settings › Server.
- The api runs as the unprivileged `node` user. On start the container hands `/data` to that user (files are `0600`, folders `0700`), so the deploy user needs to be uid 1000 to back up `data/`.
- Names must be unique ignoring capitals and spaces. If two existing Cooks clash, the app refuses to start and names the pair: rename one, then start it again.
- New optional settings (saved by `install.sh` in `.env`): `TRUST_PROXY=1` behind a reverse proxy or Tailscale Serve, so the sign-in throttle sees real addresses (it reads the last `X-Forwarded-For` entry, and only from a proxy on the same machine; leave it off when the app is reached directly), `SESSION_DAYS` (default 90), `AUDIT_LOG=0` to turn the activity log off, `AUDIT_DAYS` (default 90).
- Settings › Server now shows the activity log; every Cook has **Sign out everywhere** on Settings.

## Passkeys (HTTPS with Tailscale Serve)

Passkeys (Face ID, Touch ID, fingerprint) only work on an https address, so the plain `http://<server-ip>` address can't use them. Passwords and OIDC work on either.
The app is only bound to `127.0.0.1:3000`; to also reach it on the LAN address, change the web port in `docker-compose.yml` to `"3000:3000"`.

1. On the server, run `sudo tailscale serve --bg 3000` (the port the app listens on; see `docker-compose.yml`) and `tailscale serve status` to read the address, such as `https://worth-server.tail1234.ts.net`.
2. Put that address in `/opt/git-recipes/.env` as `PUBLIC_URL=https://worth-server.tail1234.ts.net` (also set `TRUST_PROXY=1` so the sign-in throttle sees real addresses), then `docker compose up -d` in `/opt/git-recipes`.
3. From then on open the app at that https address. The session cookie is Secure, so it will not stick on the plain http one, and everyone signs in again once. A passkey belongs to that exact host name: change the address later and old passkeys stop working (`RP_ID` and `ORIGIN` can override what the app derives from `PUBLIC_URL`).
4. Each Cook adds passkeys in Settings › Passkeys (up to 20), proving it is them with a passkey or their current password. Cooks who only use a provider (OIDC) have neither yet: an Admin makes them a reset link in Settings › Server so they can set a password, then they can add a passkey.
5. A new phone: make a device code in Settings on a signed-in device (12 characters, good for 10 minutes and one passkey), then enter it under "Use a device code" on the new phone's sign-in page. It adds a passkey and never signs anyone in by itself.

## MCP for Claude (optional)

Set `COMPOSE_PROFILES=mcp` in `/opt/git-recipes/.env` and run `docker compose up -d` to start the `mcp` container behind `/mcp`. `poll.sh` then keeps its image current too. Setup and tools: `docs/MCP.md`.

## Account recovery

Shell access to the server proves you own it. Run these on the server; the tool never takes a password.
`reset` prints a one-use link, valid for 1 hour, that lets the Cook pick a new password (a newer link replaces an older one). Set `PUBLIC_URL` to get a full link; otherwise it prints the path and you put the server address in front.

```sh
CLI='sudo docker exec -u node git-recipes-api node --disable-warning=ExperimentalWarning src/cli.ts'
$CLI list                # id, name, role, removed, sign-in (password / oidc / both)
$CLI reset <name>        # one-time reset link (refuses removed Cooks: restore first)
$CLI make-admin <name>   # for an OIDC Cook the provider groups set the role again on next sign-in
$CLI restore <name>      # undo a removal
```

Admins can also make a link per Cook in Settings › Server.

## Sign-in

Passwords work with no extra setup. To add HTTPS (Tailscale Serve) and sign-in through Authentik, Authelia or Pocket ID, see `docs/sign-in.md`. The OIDC and `PUBLIC_URL` variables are passed through by `docker-compose.yml` and saved by `install.sh` in `/opt/git-recipes/.env`.
