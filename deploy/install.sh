#!/bin/bash
# One-time setup on the Ubuntu server. Run from this folder: sudo ./install.sh
# Needs Docker Engine + compose plugin already installed. Optional: NOTIFY_URL=<discord webhook> sudo -E ./install.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
USER_=${SUDO_USER:?run with sudo from a normal user}
DIR=/opt/git-recipes
here=$(cd "$(dirname "$0")" && pwd)
id -nG "$USER_" | grep -qw docker || usermod -aG docker "$USER_"
docker buildx version >/dev/null 2>&1 || { echo "install docker-buildx-plugin first (poll.sh needs it)"; exit 1; }
mkdir -p "$DIR/data" # owned by $USER_ (chown below), or poll.sh could not restore a backup into it
cp "$here/docker-compose.yml" "$here/poll.sh" "$DIR/"
[ -n "${NOTIFY_URL:-}" ] && echo "NOTIFY_URL='$NOTIFY_URL'" > "$DIR/.env" && chmod 600 "$DIR/.env"
chown -R "$USER_" "$DIR"
for f in git-recipes.service git-recipes.timer; do
  sed -e "s#__DIR__#$DIR#g" -e "s#__USER__#$USER_#g" "$here/$f" > "/etc/systemd/system/$f"
done
sudo -u "$USER_" -g docker bash -c "cd $DIR && docker compose up -d"
systemctl daemon-reload
systemctl enable --now git-recipes.timer
echo "Done. App on port 3001. Log: $DIR/.deploy/deploy.log"
