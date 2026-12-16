#!/bin/bash
# One-time setup on the Ubuntu server. Run from this folder: sudo ./install.sh
# Needs Docker Engine + compose plugin already installed. Optional env vars to pass through with sudo -E: NOTIFY_URL (Discord webhook),
# PUBLIC_URL and OIDC_* (see docs/sign-in.md). They are saved in $DIR/.env, which compose and poll.sh both read.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
USER_=${SUDO_USER:?run with sudo from a normal user}
DIR=/opt/git-recipes
here=$(cd "$(dirname "$0")" && pwd)
id -nG "$USER_" | grep -qw docker || usermod -aG docker "$USER_"
docker buildx version >/dev/null 2>&1 || { echo "install docker-buildx-plugin first (poll.sh needs it)"; exit 1; }
mkdir -p "$DIR/data" # owned by $USER_ (chown below), or poll.sh could not restore a backup into it
cp "$here/docker-compose.yml" "$here/poll.sh" "$DIR/"
VARS="NOTIFY_URL PUBLIC_URL RP_ID ORIGIN OIDC_ISSUER OIDC_CLIENT_ID OIDC_CLIENT_SECRET OIDC_LABEL OIDC_ADMIN_GROUP OIDC_USER_GROUP OIDC_GROUPS_CLAIM OIDC_MATCH_CLAIM TRUST_PROXY SESSION_DAYS AUDIT_LOG AUDIT_DAYS"
# Keep what an earlier run saved: only the variables set on this run are replaced.
touch "$DIR/.env"
for v in $VARS; do
  if [ -n "${!v:-}" ]; then
    grep -v "^$v=" "$DIR/.env" > "$DIR/.env.new" || true
    printf "%s='%s'\n" "$v" "${!v}" >> "$DIR/.env.new"
    mv "$DIR/.env.new" "$DIR/.env"
  fi
done
chmod 600 "$DIR/.env"
chown -R "$USER_" "$DIR"
for f in git-recipes.service git-recipes.timer; do
  sed -e "s#__DIR__#$DIR#g" -e "s#__USER__#$USER_#g" "$here/$f" > "/etc/systemd/system/$f"
done
sudo -u "$USER_" -g docker bash -c "cd $DIR && docker compose up -d --remove-orphans"
systemctl daemon-reload
systemctl enable --now git-recipes.timer
echo "Done. App on port 3000 (this machine; see README for Tailscale Serve). Log: $DIR/.deploy/deploy.log"
