#!/usr/bin/env bash
# Takes new commits of the branch from GitHub and puts them on this server. Started by 3d-town-update.timer, by hand: sudo /opt/3d-town/update.sh
# A new version is tried on a side port with an empty database first. If it does not start there or after the switch, the old one stays.
set -euo pipefail
ROOT=${TOWN_ROOT:-/opt/3d-town}; BRANCH=${TOWN_BRANCH:-main}; ENVF=${TOWN_ENV:-/etc/3d-town.env}; RUN_AS=${TOWN_USER:-town}
TRIAL_PORT=${TOWN_TRIAL_PORT:-8099}; PATIENCE=${TOWN_PATIENCE:-1800}   # s: how long an update waits for the players to leave
REPO=$ROOT/repo; REL=$ROOT/releases; CUR=$ROOT/current; PY=$ROOT/venv/bin/python
say() { echo "[update] $*"; }
value() { sed -n "s/^$1=//p" "$ENVF" | tail -n 1 | tr -d '\r"'; }
health() { curl -fsS -m 5 "http://127.0.0.1:$1/api/health" 2>/dev/null || true; }
healthy() { for _ in $(seq "$2"); do health "$1" | grep -q '"status": *"ok"' && return 0; sleep 2; done; return 1; }
PORT=$(value PORT); PORT=${PORT:-8080}

exec 9>"$ROOT/update.lock"; flock -n 9 || exit 0
git -C "$REPO" fetch -q --prune origin "$BRANCH"
new=$(git -C "$REPO" rev-parse FETCH_HEAD); old=$(basename "$(readlink "$CUR" 2>/dev/null || echo none)")
[ "$new" = "$old" ] && exit 0
grep -qxF "$new" "$ROOT/bad" 2>/dev/null && exit 0                      # failed before: waits for the next commit

if [ ! -f "$REL/$new/.tried" ]; then
  say "new version ${new:0:7} (now ${old:0:7})"
  rm -rf "${REL:?}/$new"; mkdir -p "$REL/$new"
  git -C "$REPO" archive "$new:3d-town" | tar -x -C "$REL/$new"
  chown -R "$RUN_AS": "$REL/$new"
  ( cd "$REL/$new"; runuser -u "$RUN_AS" -- env HOME="$ROOT/venv" "$PY" -m pip install -q --disable-pip-version-check -r backend/requirements.txt )   # code from the repository never runs as root
  world=city; [ "$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)" -lt 1400 ] && world=quarter   # two big towns need about 2 GB
  tmp=$(mktemp -d); chown "$RUN_AS": "$tmp"
  ( cd "$REL/$new"; exec runuser -u "$RUN_AS" -- env -i PATH="$PATH" HOME="$tmp" LANG=C.UTF-8 DEV_MODE=0 REAL_WORLD_SYNC=0 TELEGRAM_BOT_TOKEN=1:trial HOST=127.0.0.1 \
      PORT="$TRIAL_PORT" TOWN_WORLD=$world TOWN_DB_PATH="$tmp/t.db" BACKUP_DIR="$tmp/b" "$PY" backend/server.py ) >"$ROOT/trial.log" 2>&1 9>&- &
  pid=$!; ok=0; healthy "$TRIAL_PORT" 150 && kill -0 "$pid" 2>/dev/null && ok=1
  kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; rm -rf "$tmp"
  if [ $ok = 0 ]; then say "${new:0:7} does not start, the old version stays. See $ROOT/trial.log"; echo "$new" >>"$ROOT/bad"; exit 1; fi
  touch "$REL/$new/.tried"; say "${new:0:7} started on the side ($world)"
fi

players=$(health "$PORT" | sed -n 's/.*"playersOnline": *\([0-9]*\).*/\1/p'); age=$(( $(date +%s) - $(stat -c %Y "$REL/$new/.tried") ))
if [ "${players:-0}" -gt 0 ] && [ "$age" -lt "$PATIENCE" ]; then say "$players players online, waiting"; exit 0; fi

db=$(value TOWN_DB_PATH); bk=$(value BACKUP_DIR)
if [ -n "$db" ] && [ -f "$db" ]; then
  ( cd "$REL/$new"; runuser -u "$RUN_AS" -- env TOWN_DB_PATH="$db" BACKUP_DIR="$bk" "$PY" backend/backup.py now ) || { say "no backup of the database, no update"; exit 1; }
fi
ln -sfn "$REL/$new" "$CUR.new"; mv -Tf "$CUR.new" "$CUR"
systemctl restart 3d-town
if healthy "$PORT" 150; then say "the town runs ${new:0:7}"
else
  echo "$new" >>"$ROOT/bad"
  if [ -d "$REL/$old" ]; then ln -sfn "$REL/$old" "$CUR.new"; mv -Tf "$CUR.new" "$CUR"; systemctl restart 3d-town; healthy "$PORT" 150 && say "${new:0:7} failed, back to ${old:0:7}" || say "${new:0:7} failed and ${old:0:7} does not answer: journalctl -u 3d-town"; else say "${new:0:7} failed: journalctl -u 3d-town"; fi
  exit 1
fi
{ ls -1t "$REL" | grep -vxF -e "$new" -e "$old" || true; } | tail -n +2 | while read -r d; do [ -n "$d" ] && rm -rf "${REL:?}/$d"; done   # three versions stay
cmp -s "$CUR/deploy/update.sh" "$ROOT/update.sh" || say "deploy/update.sh has changed in the repository: read it and run install.sh again"   # it runs as root, so it is never replaced by itself
