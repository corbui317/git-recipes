#!/bin/bash
# Auto-deploy: if the `main` image changed, back up data/, pull, restart, check health.
# Unhealthy -> restore previous image + data, skip that version for good, notify.
# Run by launchd every 5 minutes (see com.corbui317.git-recipes.plist).
# Usage: poll.sh [deploy-dir]   (default: folder this script lives in)
DIR="${1:-$(cd "$(dirname "$0")" && pwd)}"
IMG=ghcr.io/corbui317/git-recipes:main
STATE="$DIR/.deploy"
LOG="$STATE/deploy.log"
mkdir -p "$STATE" "$DIR/backups"
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
cd "$DIR" || exit 1

log() { echo "$(date '+%F %T') $*" >> "$LOG"; }
notify() { osascript -e "display notification \"$1\" with title \"Git Recipes deploy\"" >/dev/null 2>&1; }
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
backup="$DIR/backups/data-$(date +%Y%m%d-%H%M%S)"
if [ -d data ]; then
  cp -a data "$backup" || { rm -rf "$backup"; fail "backup failed, deploy aborted"; exit 1; }
fi

# Keep the running image so we can roll back to it.
docker tag "$IMG" git-recipes:previous 2>/dev/null && had_prev=1

docker pull -q "$IMG" >/dev/null || { fail "pull failed"; exit 1; }
docker compose up -d >/dev/null 2>&1

healthy=
for _ in $(seq 24); do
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
