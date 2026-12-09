#!/usr/bin/env bash
# Builds and releases the code already pulled into /opt/myboma/app with no downtime.
# Called by /opt/myboma/deploy.sh (installed by setup-performance.sh), which pulls first
# so this file is never rewritten by git while bash is reading it.
#
# - The frontend is built beside the live one and swapped in, so visitors never load a
#   half-built site; the previous build's assets are kept for 14 days so open tabs can
#   still lazy-load the chunks they were built against.
# - The API gets a rolling restart (one cluster worker at a time) and the deploy only
#   reports success once every worker is running the new build.
set -euo pipefail

APP=/opt/myboma/app
ENV_FILE=/etc/myboma/myboma.env
cd "$APP"

as_app() { sudo -u myboma bash -c "set -a; . '$ENV_FILE'; set +a; cd '$APP'; $1"; }

echo "==> Installing dependencies"
as_app "npm ci --include=dev --no-audit --no-fund"

echo "==> Building frontend"
rm -rf frontend/dist-next
as_app "npx vite build --config frontend/vite.config.ts --outDir '$APP/frontend/dist-next'"
if [ -d frontend/dist/assets ]; then
  # -n: never overwrite the new build; -p: keep old timestamps so they age out.
  cp -rnp frontend/dist/assets/. frontend/dist-next/assets/
  find frontend/dist-next/assets -type f -mtime +14 -delete
fi

echo "==> Building API"
as_app "npm run build:server"

echo "==> Releasing"
rm -rf frontend/dist-prev
[ -d frontend/dist ] && mv frontend/dist frontend/dist-prev
mv frontend/dist-next frontend/dist
rm -rf frontend/dist-prev

since=$(date '+%Y-%m-%d %H:%M:%S')
if systemctl show myboma -p ExecReload | grep -q kill; then
  systemctl reload myboma
  echo "==> Rolling restart"
  for _ in $(seq 1 90); do
    log=$(journalctl -u myboma --since "$since" --no-pager -o cat 2>/dev/null || true)
    if grep -q 'rolling restart finished' <<<"$log"; then break; fi
    if grep -q 'aborting rolling restart' <<<"$log"; then
      echo "!! New build failed to start; the previous build is still serving."
      journalctl -u myboma --since "$since" --no-pager -n 60
      exit 1
    fi
    sleep 2
  done
else
  systemctl restart myboma
fi

echo "==> Health check"
for _ in $(seq 1 30); do
  if curl -fsS localhost:3002/api/health; then
    echo " deployed"
    exit 0
  fi
  sleep 2
done
echo "!! API did not become healthy"
journalctl -u myboma --since "$since" --no-pager -n 60
exit 1
