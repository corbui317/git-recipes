#!/bin/bash
# Auto-deploy: if the `main` image changed, back up data/, pull, restart, check health.
# Unhealthy -> restore previous image + data, skip that version for good, notify.
# Run by a systemd timer every 5 minutes (see install.sh). Optional NOTIFY_URL (Discord webhook) in .env.
# Usage: poll.sh [deploy-dir]   (default: folder this script lives in)
DIR="${1:-$(cd "$(dirname "$0")" && pwd)}"
IMG=ghcr.io/corbui317/git-recipes:main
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

remote=$(docker buildx imagetools inspect "$IMG" --format '{{.Manifest.Digest}}' 2>/dev/null)
[ -n "$remote" ] || { log "could not read $IMG digest, skipping"; exit 0; }
[ "$remote" = "$(cat "$STATE/deployed" 2>/dev/null)" ] && exit 0
grep -qx "$remote" "$STATE/skipped" 2>/dev/null && exit 0

log "new image $remote, deploying"
# Keep the running image so we can roll back to it.
docker tag "$IMG" git-recipes:previous 2>/dev/null && had_prev=1
docker pull -q "$IMG" >/dev/null || { fail "pull failed"; exit 1; }

# Stop the app so the SQLite copy is consistent, then back up data/.
docker compose stop >/dev/null 2>&1
backup="$DIR/backups/data-$(date +%Y%m%d-%H%M%S)"
if [ -d data ] && ! cp -a data "$backup"; then
  rm -rf "$backup"
  # Point the tag back at the running image, or the next run would save the new one as "previous".
  [ -n "$had_prev" ] && docker tag git-recipes:previous "$IMG"
  docker compose start >/dev/null 2>&1
  fail "backup failed, deploy aborted"; exit 1
fi

# A failed `up` leaves the old container running and healthy, so it must count as unhealthy.
healthy=
docker compose up -d >/dev/null 2>&1 && for _ in $(seq 24); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' git-recipes 2>/dev/null)" = healthy ] && healthy=1 && break
  sleep 5
done

if [ -n "$healthy" ]; then
  echo "$remote" > "$STATE/deployed"
  log "deployed $remote, healthy"
else
  docker compose down >/dev/null 2>&1
  if [ -d "$backup" ]; then rm -rf data && cp -a "$backup" data; fi
  echo "$remote" >> "$STATE/skipped"
  if [ -n "$had_prev" ]; then
    docker tag git-recipes:previous "$IMG"
    docker compose up -d --pull never >/dev/null 2>&1
  fi
  fail "new version unhealthy, rolled back and skipped ${remote:7:12}"
fi

# Keep the 10 newest backups.
ls -dt "$DIR"/backups/data-* 2>/dev/null | tail -n +11 | while read -r old; do rm -rf "$old"; done
