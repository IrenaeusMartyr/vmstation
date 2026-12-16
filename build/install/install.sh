#!/usr/bin/env bash
# installs node packages. needs node 22+
set -euo pipefail
cd "$(dirname "$0")/../.."
node -v
npm install
echo "deps installed. next: build/build.sh then build/run.sh"
