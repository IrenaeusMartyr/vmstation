#!/usr/bin/env bash
# opens the map editor in the browser. pass a map json to open it straight away, --port and --no-open if you need them,
# or --test to run its tests. --package makes the download the website has at /map-editor, which runs without any of this
set -euo pipefail
cd "$(dirname "$0")/.."
[ -x node_modules/.bin/tsx ] || { echo "Run npm install first"; exit 1; }
E=tools/web-map-editor
if [ "${1:-}" = "--test" ]; then
  node_modules/.bin/tsc -p $E
  exec node_modules/.bin/tsx --tsconfig $E/tsconfig.json --test $E/test/editor.test.ts
fi
if [ "${1:-}" = "--package" ]; then
  shift
  exec node_modules/.bin/tsx --tsconfig $E/tsconfig.json $E/server/package.ts "$@"
fi
# the path given is from where the script was called
export INIT_CWD="${OLDPWD:-$PWD}"
exec node_modules/.bin/tsx --tsconfig $E/tsconfig.json $E/server/index.ts "$@"
