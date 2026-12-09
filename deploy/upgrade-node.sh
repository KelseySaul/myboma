#!/usr/bin/env bash
# Upgrades the VPS to Node.js 24 LTS (Firebase packages require >= 24.12) and redeploys
# everything that runs on Node, since node_modules are rebuilt per Node version.
# The portfolio sites share this Node install, so they are redeployed too.
#
# Usage (as root): bash /opt/myboma/app/deploy/upgrade-node.sh
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
echo "Current: $(node -v)"

curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh
bash /tmp/nodesource_setup.sh
apt-get install -y nodejs
echo "Now: $(node -v)"

# The MyBoma cluster drop-in pins the node path; refresh it in case it moved.
if [ -f /etc/systemd/system/myboma.service.d/cluster.conf ]; then
  sed -i "s#^ExecStart=/.*node #ExecStart=$(command -v node) #" /etc/systemd/system/myboma.service.d/cluster.conf
  systemctl daemon-reload
fi

/opt/myboma/deploy.sh
# A reload only replaces workers; restart so the cluster primary also runs on Node 24.
systemctl restart myboma
if [ -f /opt/portfolio/app/deploy/deploy.sh ]; then
  bash /opt/portfolio/app/deploy/deploy.sh
fi
