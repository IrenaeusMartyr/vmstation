#!/usr/bin/env bash
# Installs /vm/station as a systemd service on Linux. Run it from a checkout, as root:
#
#   sudo build/install/install-service.sh
#
# It copies the checkout to /opt/vmstation (with .env, and .env.local if there is one), installs the npm
# packages and builds there, creates the vmstation user, writes /etc/systemd/system/vmstation.service, puts the
# `vmstation` console command in /usr/local/bin, and starts the service. Run it again to update: the database,
# logs and runtime data under /opt/vmstation are kept.
#
# The installed code belongs to root and the service can only read it. The service writes to logs/ and
# server/data/runtime/ and nowhere else, so a server that is broken into cannot change what root runs later
# (`sudo vmstation` is a root-owned copy outside the install tree, for the same reason).
set -euo pipefail

PREFIX="${VMSTATION_PREFIX:-/opt/vmstation}"
USER_NAME="vmstation"
UNIT="/etc/systemd/system/vmstation.service"
SRC="$(cd "$(dirname "$0")/../.." && pwd)"

if [ "$(id -u)" -ne 0 ]; then
  echo "run this as root: sudo $0" >&2
  exit 1
fi
command -v node >/dev/null || { echo "node isn't installed (node 22 or newer)" >&2; exit 1; }
command -v rsync >/dev/null || { echo "rsync isn't installed" >&2; exit 1; }

# The service's own user, with no login
if ! id "$USER_NAME" >/dev/null 2>&1; then
  useradd --system --home-dir "$PREFIX" --shell /usr/sbin/nologin "$USER_NAME"
fi

# An update: the running server stops first, so nothing of it is alive while the tree is being built
if systemctl is-active --quiet vmstation 2>/dev/null; then
  echo "== stopping the running service =="
  systemctl stop vmstation
fi

echo "== copying $SRC to $PREFIX =="
mkdir -p "$PREFIX"
# Runtime state stays put across updates
rsync -a --delete \
  --exclude .git --exclude node_modules --exclude 'client/dist' --exclude 'wiki/dist' \
  --exclude logs --exclude 'server/data/runtime' --exclude '__pycache__' \
  --exclude .env --exclude .env.local --exclude .env.local.bak \
  "$SRC/" "$PREFIX/"
mkdir -p "$PREFIX/logs" "$PREFIX/server/data/runtime"

echo "== installing packages and building =="
# npm's scripts run as the service user, never as root: the tree is its for the length of the build only
chown -R "$USER_NAME:$USER_NAME" "$PREFIX"
BUILD_HOME="$(mktemp -d)"
chown "$USER_NAME:$USER_NAME" "$BUILD_HOME"
sudo -u "$USER_NAME" env HOME="$BUILD_HOME" bash -c 'cd "$1" && npm ci --no-audit --no-fund && bash build/build.sh' _ "$PREFIX"
rm -rf "$BUILD_HOME"

echo "== handing the code to root =="
# Everything but the logs and the runtime data: root's, and read-only to everyone else
chown -R root:root "$PREFIX"
chmod -R go-w "$PREFIX"
chown -R "$USER_NAME:$USER_NAME" "$PREFIX/logs" "$PREFIX/server/data/runtime"
chmod 0750 "$PREFIX/logs" "$PREFIX/server/data/runtime"
# The settings: .env always, .env.local (the secrets) when the checkout has one. Root writes them, the service reads them
install -m 0640 -o root -g "$USER_NAME" "$SRC/.env" "$PREFIX/.env"
if [ -f "$SRC/.env.local" ]; then
  install -m 0640 -o root -g "$USER_NAME" "$SRC/.env.local" "$PREFIX/.env.local"
fi

# Which commit this is, for build/install/update-server.sh. The checkout may belong to somebody else than root
if VERSION="$(git -c safe.directory="$SRC" -C "$SRC" rev-parse HEAD 2>/dev/null)"; then echo "$VERSION" > "$PREFIX/VERSION"; fi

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
# The whole filesystem is read-only to the service but for its logs and its runtime data
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$PREFIX/logs $PREFIX/server/data/runtime
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
EOF

# The console command is run with sudo, so it is root's own copy, outside the tree the service lives in
install -d -o root -g root -m 0755 /usr/local/lib/vmstation
install -o root -g root -m 0755 "$SRC/build/vmstation.mjs" /usr/local/lib/vmstation/vmstation.mjs
ln -sfn /usr/local/lib/vmstation/vmstation.mjs /usr/local/bin/vmstation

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
