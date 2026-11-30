# Guide to mapping

/vm/station maps aren't .dmm files anymore. They're json files in `server/data/maps/`, one atom per line so diffs stay readable.

## The map editor
`build/mapedit.sh server/data/maps/map_files/BoxStation/BoxStation.json`

It's a little python program (just needs python 3 with tkinter) that draws the map with the real sprites:
* **Inspect**: click a tile to see what's on it. Delete things, edit their vars (json, camelCase names like `iconState`, `dir`, `pixelX`) or reorder them.
* **Place**: pick a type in the search box, click the map. Turfs replace the turf, areas repaint the area, everything else stacks. Drag to paint turfs and areas.
* **Erase** the top object, **Pick** a type off the map.
* Ctrl+Z undo, Ctrl+S save.

## Rules of thumb
* Every tile needs exactly one turf and one area.
* Use the existing area types so lights, power and atmos alarms work.
* Don't add rooms that need big map changes without talking to the maintainers first.

[[Category:Guides]]
