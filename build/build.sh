#!/usr/bin/env bash
# builds the client (vite) and typechecks the server. run this before run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d node_modules ] || npm install
echo "== typechecking server =="
npm run typecheck -w server
echo "== building client =="
npm run build -w client
if [ -d wiki ] && [ -f wiki/build.sh ]; then
  echo "== building wiki =="
  bash wiki/build.sh
fi
echo "== making the map editor's download =="
# The game runs without it: /map-editor says when there is none
bash build/map-editor.sh --package || echo "the map editor's download couldn't be made; everything else is built" >&2
echo "build done."
