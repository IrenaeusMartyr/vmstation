#!/usr/bin/env bash
# opens the map editor (python 3 + tkinter, nothing to install). pass a map json to open it straight away
cd "$(dirname "$0")/.."
exec python3 tools/map-editor/mapedit.py "$@"
