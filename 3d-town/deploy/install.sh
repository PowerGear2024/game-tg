#!/usr/bin/env bash
# First installation on Ubuntu/Debian: sudo bash install.sh. May be started again, it never touches the settings or the database.
set -euo pipefail
ROOT=/opt/3d-town; ENVF=/etc/3d-town.env; URL=${1:-https://github.com/PowerGear2024/game-tg.git}
[ "$(id -u)" = 0 ] || { echo "sudo bash install.sh"; exit 1; }
# an older installation with its own database is never touched
if [ -e "$ROOT" ] && [ ! -d "$ROOT/repo" ]; then echo "$ROOT exists already and was not made by this script. Move it away first and keep its town.db: see DEPLOY.md"; exit 1; fi
u=/etc/systemd/system/3d-town.service; if [ -f "$u" ] && [ ! -d "$ROOT/repo" ]; then cp -n "$u" "$u.before"; fi
apt-get update -q && apt-get install -yq git curl python3 python3-venv nginx
id town >/dev/null 2>&1 || useradd --system --home "$ROOT" --shell /usr/sbin/nologin town
install -d "$ROOT" "$ROOT/releases"; install -d -o town -g town -m 750 /var/lib/3d-town /var/backups/3d-town
[ -d "$ROOT/repo" ] || git clone -q --bare "$URL" "$ROOT/repo"
git -C "$ROOT/repo" fetch -q origin main
[ -x "$ROOT/venv/bin/python" ] || python3 -m venv "$ROOT/venv"
chown -R town: "$ROOT/venv"
src() { git -C "$ROOT/repo" show "FETCH_HEAD:3d-town/$1"; }
if [ ! -f "$ENVF" ]; then
  ( umask 077; src .env.example | sed 's#^TOWN_DB_PATH=.*#TOWN_DB_PATH=/var/lib/3d-town/town.db#; s#^BACKUP_DIR=.*#BACKUP_DIR=/var/backups/3d-town#' >"$ENVF" )
fi
src deploy/update.sh >"$ROOT/update.sh"; chmod 755 "$ROOT/update.sh"
for u in 3d-town.service 3d-town-update.service 3d-town-update.timer; do src "deploy/$u" >"/etc/systemd/system/$u"; done
systemctl daemon-reload; systemctl enable 3d-town >/dev/null 2>&1
echo "Now: 1) nano $ENVF  (TELEGRAM_BOT_TOKEN, MAYOR_TG_ID; DEV_MODE=0)   2) $ROOT/update.sh   3) systemctl enable --now 3d-town-update.timer"
