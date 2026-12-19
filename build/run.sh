#!/usr/bin/env bash
# runs the server like a minecraft server: logs scroll by, type admin commands (type `help`).
# when a round ends the server exits with code 77 and we start it right back up for the next round.
# `stop` in the console (or ctrl+c) exits for real
set -uo pipefail
cd "$(dirname "$0")/.."
export NODE_ENV="${NODE_ENV:-production}"
export VMSTATION_CONSOLE=1
if [ ! -d client/dist ]; then
  echo "no client build found, building first..."
  bash build/build.sh || exit 1
fi
while true; do
  node --import tsx server/src/index.ts
  code=$?
  if [ "$code" -eq 77 ]; then
    echo "== round over, rebooting world =="
    sleep 1
    continue
  fi
  echo "server exited with code $code"
  exit "$code"
done
