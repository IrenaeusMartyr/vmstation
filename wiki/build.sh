#!/usr/bin/env bash
# builds the wiki into wiki/dist (the server serves it at /wiki)
set -euo pipefail
cd "$(dirname "$0")"
# run through tsx so the build can share the server's JSON-with-comments reader
npx tsx build.mjs
