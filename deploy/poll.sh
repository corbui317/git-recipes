#!/bin/bash
# Auto-deploy: if the `main` api or web image changed, back up data/, pull both, restart, check health of both.
# Unhealthy -> restore both previous images + data, skip that version for good, notify.
# Run by a systemd timer every 5 minutes (see install.sh). Optional NOTIFY_URL (Discord webhook) in .env.
# Usage: poll.sh [deploy-dir]   (default: folder this script lives in)
DIR="${1:-$(cd "$(dirname "$0")" && pwd)}"
API=ghcr.io/corbui317/git-recipes-api:main
WEB=ghcr.io/corbui317/git-recipes-web:main
STATE="$DIR/.deploy"
LOG="$STATE/deploy.log"
mkdir -p "$STATE" "$DIR/backups"
cd "$DIR" || exit 1
# .env is read as data, never run: poll.sh only needs NOTIFY_URL from it (surrounding single quotes are dropped).
if [ -f .env ]; then
  url=$(sed -n "s/^NOTIFY_URL=//p" .env | tail -n 1 | sed "s/^'\(.*\)'\$/\1/")
  [ -n "$url" ] && NOTIFY_URL=$url
fi

log() { echo "$(date '+%F %T') $*" >> "$LOG"; }
notify() { [ -n "$NOTIFY_URL" ] && curl -fsS -m 10 -H 'Content-Type: application/json' -d "{\"content\":\"Git Recipes deploy: $1\"}" "$NOTIFY_URL" >/dev/null 2>&1; }
fail() { log "FAILED: $1"; notify "$1"; }

# One run at a time (mkdir is atomic); a lock older than 30 min is stale.
LOCK="$STATE/lock"
[ -d "$LOCK" ] && [ -n "$(find "$LOCK" -mmin +30 2>/dev/null)" ] && rmdir "$LOCK"
mkdir "$LOCK" 2>/dev/null || exit 0
trap 'rmdir "$LOCK"' EXIT

# Docker not running: log one line, no notification.
docker info >/dev/null 2>&1 || { log "docker not running, skipping"; exit 0; }

# The version is the pair of digests: a change to either image is a new version.
digest() { docker buildx imagetools inspect "$1" --format '{{.Manifest.Digest}}' 2>/dev/null; }
api_d=$(digest "$API"); web_d=$(digest "$WEB")
[ -n "$api_d" ] && [ -n "$web_d" ] || { log "could not read the image digests, skipping"; exit 0; }
remote="$api_d $web_d"
[ "$remote" = "$(cat "$STATE/deployed" 2>/dev/null)" ] && exit 0
grep -qx "$remote" "$STATE/skipped" 2>/dev/null && exit 0

log "new image $remote, deploying"
# What "previous" points at now is removed once the new version is healthy.
old=$(docker image inspect -f '{{.Id}}' git-recipes-api:previous git-recipes-web:previous 2>/dev/null)
# Keep the running images so we can roll back to them.
docker tag "$API" git-recipes-api:previous 2>/dev/null && docker tag "$WEB" git-recipes-web:previous 2>/dev/null && had_prev=1
# Point the tags back at the running images, or the next run would save the new ones as "previous".
restore_tags() { [ -n "$had_prev" ] && docker tag git-recipes-api:previous "$API" && docker tag git-recipes-web:previous "$WEB"; }
{ docker pull -q "$API" && docker pull -q "$WEB"; } >/dev/null || { restore_tags; fail "pull failed"; exit 1; }
# The opt-in MCP container (COMPOSE_PROFILES=mcp in .env) holds no data, so it only needs the newest image, with no rollback.
grep -qs '^COMPOSE_PROFILES=.*mcp' .env && docker pull -q ghcr.io/corbui317/git-recipes-mcp:main >/dev/null

# Stop the app so the SQLite copy is consistent, then back up data/.
docker compose stop >/dev/null 2>&1
backup="$DIR/backups/data-$(date +%Y%m%d-%H%M%S)"
if [ -d data ] && ! cp -a data "$backup"; then
  rm -rf "$backup"
  restore_tags
  docker compose start >/dev/null 2>&1
  fail "backup failed, deploy aborted"; exit 1
fi

# A failed `up` leaves the old container running and healthy, so it must count as unhealthy.
healthy=
docker compose up -d --remove-orphans >/dev/null 2>&1 && for _ in $(seq 24); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' git-recipes-api 2>/dev/null)" = healthy ] && [ "$(docker inspect -f '{{.State.Health.Status}}' git-recipes-web 2>/dev/null)" = healthy ] && healthy=1 && break
  sleep 5
done

if [ -n "$healthy" ]; then
  echo "$remote" > "$STATE/deployed"
  log "deployed $remote, healthy"
  # One image at a time, by id, never a prune: other apps may share this host. One that is still current or previous stays.
  # shortcut: an image that stopped being "previous" during a failed run stays on disk; remove it by hand if that adds up.
  kept=$(docker image inspect -f '{{.Id}}' "$API" "$WEB" git-recipes-api:previous git-recipes-web:previous 2>/dev/null)
  for id in $old; do grep -qx "$id" <<<"$kept" || docker rmi "$id" >/dev/null 2>&1; done
else
  docker compose down >/dev/null 2>&1
  if [ -d "$backup" ]; then rm -rf data && cp -a "$backup" data; fi
  echo "$remote" >> "$STATE/skipped"
  restore_tags && docker compose up -d --pull never >/dev/null 2>&1
  fail "new version unhealthy, rolled back and skipped ${api_d:7:12}/${web_d:7:12}"
fi

# Keep the 10 newest backups.
ls -dt "$DIR"/backups/data-* 2>/dev/null | tail -n +11 | while read -r old; do rm -rf "$old"; done
