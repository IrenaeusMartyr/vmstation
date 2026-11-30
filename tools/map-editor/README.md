# map editor

A small interactive editor for the converted maps in `server/data/maps`. Python 3 + tkinter only (comes with python on most systems, on debian/ubuntu it's `apt install python3-tk`).

```
build/mapedit.sh server/data/maps/map_files/BoxStation/BoxStation.json
```

* Draws the maps with the real game sprites from `client/public/assets`.
* **Inspect** a tile to see and edit what's on it (delete, edit vars as json, reorder).
* **Place** the type picked in the search list. Turfs replace the turf, areas repaint the area, anything else stacks on top. Drag to paint turfs/areas.
* **Erase** removes the top object. **Pick** grabs a type off the map.
* Ctrl+Z undo, Ctrl+S save. Saves in the same pretty json layout `port-scripts/dmm2json.py` writes, so diffs stay readable.
* `--selftest` runs a headless load/edit/save roundtrip.
