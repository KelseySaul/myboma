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

# The website's sign-in buttons open app.myboma.org: make sure Caddy serves it before any
# release (stops the deploy, with Caddy unchanged, if it can't).
echo "==> Web hosts"
bash "$APP/deploy/ensure-app-host.sh"

# Ensure stale legacy/marketing URLs in /etc/myboma/myboma.env do not remain for APP_BASE_URL
# or BETTER_AUTH_URL (e.g. myboma.kelseysaul.dev or bare myboma.org instead of app.myboma.org).
ENV_UPDATED=0
if [ -f "$ENV_FILE" ]; then
  if grep -Eq '^(APP_BASE_URL|BETTER_AUTH_URL)=https?://(www\.)?(myboma\.kelseysaul\.dev|myboma\.onrender\.com|myboma\.org)/?[[:space:]]*$' "$ENV_FILE"; then
    cp -p "$ENV_FILE" "${ENV_FILE}.bak-$(date +%Y%m%d%H%M%S)"
    sed -i -E 's#^(APP_BASE_URL|BETTER_AUTH_URL)=https?://(www\.)?(myboma\.kelseysaul\.dev|myboma\.onrender\.com|myboma\.org)/?[[:space:]]*$#\1=https://app.myboma.org#' "$ENV_FILE"
    ENV_UPDATED=1
    echo "==> Updated APP_BASE_URL / BETTER_AUTH_URL in $ENV_FILE to https://app.myboma.org"
  fi
fi

echo "==> Installing dependencies"
as_app "npm ci --include=dev --no-audit --no-fund"

echo "==> Building frontend"
rm -rf frontend/dist-next
BUILD_ID=$(git rev-parse --short HEAD 2>/dev/null || date +%Y%m%d%H%M%S)
as_app "VITE_APP_BUILD_ID='$BUILD_ID' npx vite build --config frontend/vite.config.ts --outDir '$APP/frontend/dist-next'"

# Android app live update: zip this build (before older assets are mixed in below) so the
# app can download it and match the website without a new APK. See frontend/src/lib/liveUpdate.ts.
echo "==> Packaging app update $BUILD_ID"
if python3 - "$APP/frontend/dist-next" "$BUILD_ID" <<'PY'
import json, os, sys, zipfile
root, build = sys.argv[1], sys.argv[2]
out_dir = os.path.join(root, 'app-bundle')
os.makedirs(out_dir, exist_ok=True)
zip_path = os.path.join(out_dir, f'{build}.zip')
with zipfile.ZipFile(zip_path + '.tmp', 'w', zipfile.ZIP_DEFLATED) as z:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if os.path.join(dirpath, d) != out_dir]
        for name in filenames:
            full = os.path.join(dirpath, name)
            z.write(full, os.path.relpath(full, root))
os.replace(zip_path + '.tmp', zip_path)
with open(os.path.join(out_dir, 'latest.json'), 'w') as f:
    json.dump({'version': build, 'url': f'/app-bundle/{build}.zip'}, f)
PY
then
  chown -R myboma: frontend/dist-next/app-bundle 2>/dev/null || true
else
  echo "!! Could not package the app update; the app keeps its current version."
fi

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
if [ "$ENV_UPDATED" = "1" ]; then
  echo "==> Restarting service to apply updated $ENV_FILE"
  systemctl restart myboma
elif systemctl show myboma -p ExecReload | grep -q kill; then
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
