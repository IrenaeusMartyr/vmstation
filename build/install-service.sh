#!/usr/bin/env bash
# Installs /vm/station as a systemd service on Linux. Run it from a checkout, as root:
#
#   sudo build/install-service.sh
#
# It copies the checkout to /opt/vmstation (with .env, and .env.local if there is one), installs the npm
# packages and builds there, creates the vmstation user, writes /etc/systemd/system/vmstation.service, puts the
# `vmstation` console command in /usr/local/bin, and starts the service. Run it again to update: the database,
# logs and runtime data under /opt/vmstation are kept.
set -euo pipefail

PREFIX="${VMSTATION_PREFIX:-/opt/vmstation}"
USER_NAME="vmstation"
UNIT="/etc/systemd/system/vmstation.service"
SRC="$(cd "$(dirname "$0")/.." && pwd)"

if [ "$(id -u)" -ne 0 ]; then
  echo "run this as root: sudo $0" >&2
  exit 1
fi
command -v node >/dev/null || { echo "node isn't installed (node 20 or newer)" >&2; exit 1; }
command -v rsync >/dev/null || { echo "rsync isn't installed" >&2; exit 1; }

# The service's own user, with no login
if ! id "$USER_NAME" >/dev/null 2>&1; then
  useradd --system --home-dir "$PREFIX" --shell /usr/sbin/nologin "$USER_NAME"
fi

echo "== copying $SRC to $PREFIX =="
mkdir -p "$PREFIX"
# Runtime state stays put across updates
rsync -a --delete \
  --exclude .git --exclude node_modules --exclude 'client/dist' --exclude 'wiki/dist' \
  --exclude logs --exclude 'server/data/runtime' --exclude '__pycache__' \
  --exclude .env --exclude .env.local \
  "$SRC/" "$PREFIX/"
# The settings: .env always, .env.local (the secrets) when the checkout has one. Readable by the service only
install -m 0640 -g "$USER_NAME" "$SRC/.env" "$PREFIX/.env"
if [ -f "$SRC/.env.local" ]; then
  install -m 0640 -g "$USER_NAME" "$SRC/.env.local" "$PREFIX/.env.local"
fi
mkdir -p "$PREFIX/logs" "$PREFIX/server/data/runtime"
chown -R "$USER_NAME:$USER_NAME" "$PREFIX"

echo "== installing packages and building =="
sudo -u "$USER_NAME" -H bash -c "cd '$PREFIX' && npm ci --no-audit --no-fund && bash build/build.sh"

echo "== writing $UNIT =="
cat > "$UNIT" <<EOF
[Unit]
Description=/vm/station game server
After=network-online.target mariadb.service
Wants=network-online.target

[Service]
Type=simple
User=$USER_NAME
Group=$USER_NAME
WorkingDirectory=$PREFIX
ExecStart=/usr/bin/env bash $PREFIX/build/run.sh
Environment=NODE_ENV=production
# The console: \`vmstation\` attaches here (root and the vmstation group only)
RuntimeDirectory=vmstation
RuntimeDirectoryMode=0750
Environment=VMSTATION_CONSOLE_SOCKET=/run/vmstation/console.sock
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

ln -sf "$PREFIX/build/vmstation.mjs" /usr/local/bin/vmstation
chmod 0755 "$PREFIX/build/vmstation.mjs"

systemctl daemon-reload
systemctl enable vmstation >/dev/null
systemctl restart vmstation

cat <<EOF

/vm/station is installed in $PREFIX and running as the vmstation service.

  sudo vmstation            the server console (type help)
  sudo vmstation logs       follow the server's output
  sudo vmstation restart    restart the service

Add yourself to the vmstation group to use the console without sudo: sudo usermod -aG vmstation \$USER
Settings are in $PREFIX/.env and $PREFIX/.env.local; restart the service after changing them.
EOF
