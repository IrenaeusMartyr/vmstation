#!/usr/bin/env bash
# runs the server tests with .env.testing (dev login on, small map)
set -euo pipefail
cd "$(dirname "$0")/.."
export VMSTATION_ENV=testing
export VMSTATION_MIMIC_PRODUCTION=false
export VMSTATION_NO_AWAY=1
# the station game; test/frontier.test.ts sets its own
export VMSTATION_GAME=station
# the ghost role budget as a normal round has it (.env.testing turns it off for dev.sh)
export VMSTATION_ALL_GHOST_ROLES=false
cd server && npx tsx --test --test-force-exit test/*.test.ts
