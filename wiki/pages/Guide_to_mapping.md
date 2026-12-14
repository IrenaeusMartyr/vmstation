# Guide to mapping

/vm/station maps aren't .dmm files anymore. They're json files in `server/data/maps/`, one atom per line so diffs stay readable.

## The map editor
[[File:Map_editor.png|500px|The map editor on BoxStation's bridge, with the communications console inspected and the search open.]]

`build/mapedit.sh` opens it, `build/mapedit.sh server/data/maps/map_files/BoxStation/BoxStation.json` opens a map straight away. It's a python program (python 3 with tkinter, nothing else) that draws the maps with the game's own sprites. You can have as many maps open as you like, each in its own tab.

### Tools
| Key | Tool | What it does |
|---|---|---|
| S | Select | Click a tile to inspect it, drag to select a rectangle. Ctrl+C copies it, Ctrl+X cuts the objects out of it, Ctrl+V pastes at the mouse (also into another map), Ctrl+Shift+V pastes only the objects, Del deletes the objects in it. |
| A | Add | Puts the brush on the tile you click. A turf replaces the turf, an area repaints the area, anything else stacks on top. Drag to paint turfs and areas. |
| F | Fill | Drag a rectangle and it's filled with the brush. |
| E | Erase | Removes the top object of a tile. |
| P | Pick | Takes an atom off the map as the brush, its vars and all. |

Right click inspects a tile whatever the tool. Middle drag pans, the wheel scrolls (shift scrolls sideways), ctrl+wheel zooms, PgUp and PgDn change the z level. Ctrl+Z and Ctrl+Y undo and redo, 200 steps per map.

### The side panel
* **Type tree** and **Search** (Ctrl+F): every type the server can place, by path or by name. Picking one makes it the brush. **Vars...** gives the brush its own vars (a direction, a name, pixel offsets).
* **Tile**: what's on the inspected tile. Pick an atom to see its vars, the ones set on the map in bold and the type's defaults in grey. Double click a var to edit it. Values are json: `"text"`, `5`, `true`, `null`, or `{"$type": "/obj/item/pen"}` for a type path. **Reset var** puts the default back, **Edit as json** edits them all at once, **Up** and **Down** move it in the stack.
* **Layers**: hide turfs, objects or mobs, tint each area its own colour, or draw a grid.

### The menus
* **Map > Find and replace** (Ctrl+H) finds a type (with or without subtypes, matching vars if you like) on the map, one level or the selection. Double click a result to go there. It replaces it with another type of the same kind, or deletes every one found.
* **Map > Resize map** grows or crops the map from any side. **Go to coordinates** (Ctrl+G), **Rename map**, and **Unknown types** lists types on the map the server doesn't know.
* **View > Minimap** (Ctrl+M) shows the whole level; click it to jump there.
* **File > New map** starts from a blank map of any size. Saves keep the same json layout, so diffs stay small.

The editor knows every type the server does, including the ones made in code (it asks the server for them the first time and whenever the code changes) and the coloured pipe types.

## Rules of thumb
* Every tile needs exactly one turf and one area.
* Use the existing area types so lights, power and atmos alarms work.
* Don't add rooms that need big map changes without talking to the maintainers first.

[[Category:Guides]]
