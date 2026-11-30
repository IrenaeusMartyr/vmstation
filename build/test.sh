#!/usr/bin/env bash
# runs the server tests with appsettings.testing.json (dev login on, small map)
set -euo pipefail
cd "$(dirname "$0")/.."
export VMSTATION_ENV=testing
export VMSTATION_NO_AWAY=1
cd server && npx tsx --test --test-force-exit test/*.test.ts
