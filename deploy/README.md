# Deploying Git Recipes

CI (`.github/workflows/ci.yml`) runs `npm test` and a docker build on every PR and push to `main`.
After a push to `main` passes, it publishes a multi-arch image to
`ghcr.io/corbui317/git-recipes` (tags `main` and `sha-<short>`). The package must be public.

## On the Mac

Put `docker-compose.yml` and `poll.sh` in one folder (for example `~/Documents/ai/git-recipes-local`), then:

```sh
cd ~/Documents/ai/git-recipes-local
docker compose up -d
sed "s#__DIR__#$PWD#g" com.corbui317.git-recipes.plist > ~/Library/LaunchAgents/com.corbui317.git-recipes.plist
launchctl load ~/Library/LaunchAgents/com.corbui317.git-recipes.plist
```

Every 5 minutes (and after wake) `poll.sh` checks whether the `main` image changed. If so it:

1. copies `data/` to `backups/data-<timestamp>` (aborts if that fails; keeps the 10 newest),
2. pulls the image and restarts compose, then waits up to 2 minutes for the healthcheck,
3. if unhealthy: restores the previous image and the backup, never retries that version, and shows a macOS notification.

Log: `.deploy/deploy.log`. If Docker Desktop is not running it logs one line and tries again later.
To retry a skipped version, delete its line from `.deploy/skipped`.
