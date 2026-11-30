#!/usr/bin/env bash
# dev mode: one server on one port. the client is served live from source (vite hot reload),
# and the server restarts itself when server/shared/config files change or a round ends.
# uses config/appsettings.testing.json (dev login on, MiniStation). open the url it prints.
set -euo pipefail
cd "$(dirname "$0")/.."
export VMSTATION_ENV="${VMSTATION_ENV:-testing}"
export VMSTATION_DEV_CLIENT=1
# the testing config's 5 second lobby is for automated tests. give a human time to ready up
export VMSTATION_LOBBY_SECONDS="${VMSTATION_LOBBY_SECONDS:-60}"
export VMSTATION_CONSOLE=1
exec node build/dev-server.mjs
