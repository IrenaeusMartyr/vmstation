#!/usr/bin/env bash
# re-runs the port scripts against the original /vm/station DM repo.
# usage: build/port-assets.sh /path/to/vmstation-original
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="${1:?path to the original dm repo please}"
python3 -I tools/scripts/port-scripts/dmi2sheet.py "$SRC" client/public/assets
python3 -I tools/scripts/port-scripts/dmm2json.py --all "$SRC" server/data/maps
python3 -I tools/scripts/port-scripts/dm2types.py "$SRC" server/data/types
bash tools/scripts/port-scripts/copy-assets.sh "$SRC"
python3 -I tools/scripts/port-scripts/sfx2json.py "$SRC" server/data/sfx.json
