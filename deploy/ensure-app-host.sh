#!/usr/bin/env bash
# Makes Caddy serve the app host (app.myboma.org) exactly like the website (myboma.org).
# Run by deploy.sh before anything is released: the website's sign-in buttons open the app
# host, so a deploy must never go live while that host would get Caddy's empty page.
#
# Idempotent and safe: does nothing when Caddy already lists the app host; otherwise backs up
# the Caddyfile, adds the app host to the website's site block, validates, reloads, checks
# the app host reaches MyBoma, and restores the backup (failing the deploy) if anything fails.
set -euo pipefail

SITE_HOST="${SITE_HOST:-myboma.org}"
APP_HOST="${APP_HOST:-app.myboma.org}"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"

if ! command -v caddy >/dev/null 2>&1 || [ ! -f "$CADDYFILE" ]; then
  echo "!! Caddy or $CADDYFILE not found: add $APP_HOST next to $SITE_HOST in the web server by hand."
  exit 1
fi

# Every address on non-comment site lines ("a, b {"), one per line.
addresses() {
  awk '!/^[[:space:]]*#/ && /\{[[:space:]]*$/ { sub(/\{[[:space:]]*$/, ""); gsub(/,/, " "); for (i = 1; i <= NF; i++) print $i }' "$CADDYFILE" \
    | sed -E 's#^https?://##; s#:[0-9]+$##'
}

check_app_host() {
  for _ in $(seq 1 15); do
    if curl -fsSk --max-time 5 --resolve "$APP_HOST:443:127.0.0.1" "https://$APP_HOST/api/health" | grep -q '"status":"ok"'; then
      return 0
    fi
    sleep 2
  done
  return 1
}

if addresses | grep -qx "$APP_HOST"; then
  echo "==> Caddy already serves $APP_HOST"
  exit 0
fi

if ! addresses | grep -qx "$SITE_HOST"; then
  echo "!! No Caddy site block for $SITE_HOST in $CADDYFILE: add $APP_HOST by hand."
  exit 1
fi

backup="$CADDYFILE.bak-$(date +%Y%m%d%H%M%S)"
cp -p "$CADDYFILE" "$backup"
echo "==> Adding $APP_HOST to Caddy (backup: $backup)"

# Append the app host to the first site line that lists the website host.
awk -v site="$SITE_HOST" -v app="$APP_HOST" '
  !done && !/^[[:space:]]*#/ && /\{[[:space:]]*$/ {
    head = $0; sub(/\{[[:space:]]*$/, "", head)
    list = head; gsub(/,/, " ", list); n = split(list, parts, " ")
    for (i = 1; i <= n; i++) {
      p = parts[i]; sub(/^https?:\/\//, "", p); sub(/:[0-9]+$/, "", p)
      if (p == site) { sub(/[[:space:]]*$/, "", head); print head ", " app " {"; done = 1; next }
    }
  }
  { print }
' "$backup" > "$CADDYFILE.new"

restore() {
  echo "!! $1; restoring the previous Caddy config"
  cp -p "$backup" "$CADDYFILE"
  systemctl reload caddy || true
  exit 1
}

mv "$CADDYFILE.new" "$CADDYFILE"
caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1 || restore "The new Caddy config did not validate"
systemctl reload caddy || restore "Caddy did not reload"
check_app_host || restore "$APP_HOST did not reach MyBoma after the reload"
echo "==> Caddy now serves $APP_HOST"
