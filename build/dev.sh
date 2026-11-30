#!/usr/bin/env bash
# dev mode: server with auto-restart on file changes + vite dev server with hot reload.
# open http://localhost:5173/signin (dev login works if VMSTATION_ENV=testing)
set -euo pipefail
cd "$(dirname "$0")/.."
export VMSTATION_ENV="${VMSTATION_ENV:-testing}"
export VMSTATION_PORT="${VMSTATION_PORT:-3000}"
npx tsx watch server/src/index.ts &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
VMSTATION_SERVER="http://localhost:$VMSTATION_PORT" npm run dev -w client
