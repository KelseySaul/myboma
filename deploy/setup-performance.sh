#!/usr/bin/env bash
# One-time VPS setup for Redis and multi-worker MyBoma. Safe to run again.
#
#   1. Installs Redis bound to localhost with a password, and adds REDIS_URL to the app env.
#   2. Runs the API as a cluster (backend/cluster.mjs) with WEB_CONCURRENCY workers, via a
#      systemd drop-in that keeps the rest of myboma.service as it is, and adds a reload
#      action for zero-downtime deploys.
#   3. Replaces /opt/myboma/deploy.sh with a wrapper that pulls master, then runs
#      deploy/deploy.sh from the repo. The old script is kept as deploy.sh.bak.
#
# Usage (as root, after the code containing this file has been deployed once):
#   bash /opt/myboma/app/deploy/setup-performance.sh
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
APP=/opt/myboma/app
ENV_FILE=/etc/myboma/myboma.env
WORKERS=${WORKERS:-3}   # 4 cores, shared with the portfolio sites: leave one free

[ -f "$APP/backend/cluster.mjs" ] || { echo "Deploy the latest master first (backend/cluster.mjs missing)."; exit 1; }
[ -f "$ENV_FILE" ] || { echo "$ENV_FILE not found."; exit 1; }

set_env() {
  local key=$1 value=$2
  sed -i "/^${key}=/d" "$ENV_FILE"
  echo "${key}=${value}" >> "$ENV_FILE"
}

echo "==> Redis"
if ! command -v redis-server >/dev/null; then
  apt-get update -y
  apt-get install -y redis-server
fi
REDIS_CONF=/etc/redis/redis.conf
if ! grep -q '^# myboma settings' "$REDIS_CONF"; then
  PASS=$(openssl rand -hex 24)
  cat >> "$REDIS_CONF" <<EOF

# myboma settings (later lines override the defaults above)
bind 127.0.0.1 -::1
protected-mode yes
requirepass $PASS
maxmemory 256mb
maxmemory-policy volatile-lru
EOF
  set_env REDIS_URL "redis://:${PASS}@127.0.0.1:6379"
fi
systemctl enable --now redis-server
systemctl restart redis-server
PASS=$(grep '^requirepass ' "$REDIS_CONF" | tail -1 | awk '{print $2}')
redis-cli -a "$PASS" --no-auth-warning ping

echo "==> Cluster workers ($WORKERS)"
set_env WEB_CONCURRENCY "$WORKERS"
NODE=$(command -v node)
mkdir -p /etc/systemd/system/myboma.service.d
cat > /etc/systemd/system/myboma.service.d/cluster.conf <<EOF
[Service]
ExecStart=
ExecStart=$NODE $APP/backend/cluster.mjs
ExecReload=/bin/kill -HUP \$MAINPID
KillMode=mixed
TimeoutStopSec=40
EOF
systemctl daemon-reload

echo "==> Deploy script"
if [ ! -f /opt/myboma/deploy.sh.bak ] && ! grep -q 'deploy/deploy.sh' /opt/myboma/deploy.sh 2>/dev/null; then
  cp /opt/myboma/deploy.sh /opt/myboma/deploy.sh.bak
fi
cat > /opt/myboma/deploy.sh <<'EOF'
#!/usr/bin/env bash
# Pulls master, then runs the versioned deploy script from the repo.
set -euo pipefail
cd /opt/myboma/app
sudo -u myboma git pull --ff-only origin master
exec bash /opt/myboma/app/deploy/deploy.sh
EOF
chmod +x /opt/myboma/deploy.sh

echo "==> Restarting MyBoma as a cluster (a few seconds of downtime, this time only)"
systemctl restart myboma
for _ in $(seq 1 30); do
  if curl -fsS localhost:3002/api/health >/dev/null; then break; fi
  sleep 2
done
curl -fsS localhost:3002/api/health && echo
sleep 3
journalctl -u myboma --since "-1min" --no-pager -o cat | grep -E '\[cluster\]|Port:|Redis' || true
echo
echo "Done. Workers: $(pgrep -fc 'server.bundle.mjs' || true). Future deploys: /opt/myboma/deploy.sh"
