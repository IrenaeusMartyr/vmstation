#!/usr/bin/env bash
# dev mode: one server on one port. the client is served live from source (vite: styles change at once, code on a refresh),
# and the server restarts itself when a round ends. server/shared/config changes need a restart by hand.
# uses .env.testing (dev login on, MiniStation). open the url it prints.
set -euo pipefail
cd "$(dirname "$0")/.."
export VMSTATION_ENV="${VMSTATION_ENV:-testing}"
export VMSTATION_DEV_CLIENT=1
export VMSTATION_CONSOLE=1
# the Lantern Reach (docs/2026-12-21-frontier.md); VMSTATION_GAME=station build/dev.sh for the space station
export VMSTATION_GAME="${VMSTATION_GAME:-frontier}"
# the sight and lighting grids are checked against the objects every five seconds (docs/MULTICORE-PLAN.md)
export VMSTATION_GRID_VERIFY="${VMSTATION_GRID_VERIFY:-1}"
exec node build/dev-server.mjs
