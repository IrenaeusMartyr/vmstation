#!/usr/bin/env bash
# builds the wiki into wiki/dist (the server serves it at /wiki)
set -euo pipefail
cd "$(dirname "$0")"
node build.mjs
