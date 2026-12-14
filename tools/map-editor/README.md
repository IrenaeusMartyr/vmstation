# map editor

A full editor for the converted maps in `server/data/maps`. Python 3 + tkinter only (comes with python on most systems, on debian/ubuntu it's `apt install python3-tk`).

```
build/mapedit.sh                                                   # empty, File > Open or New
build/mapedit.sh server/data/maps/map_files/BoxStation/BoxStation.json   # one or more maps, each in a tab
```

## The window

* **Tabs**: any number of maps open at once; a `*` marks unsaved changes. Copy and paste work between tabs.
* **Map view**: the real game sprites from `client/public/assets`, with each atom's `color` tint, `dir` and pixel offsets. Middle-drag or the scrollbars pan; the wheel scrolls (shift for sideways); ctrl+wheel, Ctrl+= or Ctrl+- zooms (25% to 200%). Only the visible part is drawn, so the big stations stay fast.
* **Levels**: PageUp/PageDown or the z box on the right change the z level of multi-z maps.
* **Layers**: show or hide turfs, objs and mobs, an area overlay (each area its own colour) and a tile grid.
* **Minimap** (View > Minimap, Ctrl+M): the whole level at a pixel per tile; click it to jump there.
* **Status bar**: the tile under the mouse (coordinates as the game counts them, the area and what's on it).

## Tools

| Key | Tool | |
| --- | --- | --- |
| S | Select | Click inspects a tile, drag selects a rectangle. Ctrl+C copy, Ctrl+X cut (the objs; turfs and areas stay), Ctrl+V paste at the mouse, Ctrl+Shift+V paste only the objs, Del deletes the objs in it, Edit > Fill selection fills it with the brush, Esc deselects. |
| A | Add | Places the brush. Turfs replace the turf, areas repaint the area, anything else stacks on top. Dragging paints turfs and areas. |
| F | Fill | Drag a rectangle; releasing fills it with the brush. |
| E | Erase | Removes the top object of a tile. |
| P | Pick | Takes an atom off the map as the brush, vars and all. |

Right-click a tile to inspect it whatever the tool.

## The side panel

* **Type tree**: every placeable type the server knows, folded by path. **Search** (Ctrl+F) matches paths and names.
* **Brush**: the type to place with a sprite preview. **Vars...** sets the brush's own vars (dir, name, pixel offsets...) as JSON.
* **Tile inspector**: what's on the selected tile. Pick an atom to see its vars: the ones set on the map in bold, the type's defaults in grey. Double-click a var (or **Edit var**) to edit it (JSON values: `"text"`, `5`, `true`, `null`, `{"$type": "/obj/item"}`), **Reset var** puts the type's default back, **Edit as json** edits them all at once. **Up** and **Down** reorder the stack, **Delete** removes the atom and **Use as brush** takes it as the brush.

## Menus

* **File**: New map (name, size, levels, turf and area), Open, Open recent, Save, Save as, Save all, Close map, Quit. Saves in the same pretty json layout `port-scripts/dmm2json.py` writes, through a temporary file, so diffs stay readable and a crash never leaves half a map.
* **Edit**: Undo and Redo (Ctrl+Z, Ctrl+Y, 200 steps per map; every operation, paste and replace is one step), cut, copy, paste, delete, fill, select all (Ctrl+A), deselect.
* **Map**: **Find and replace** (Ctrl+H: a type, with or without its subtypes and matching vars; the whole map, this level or the selection; double-click a result to go there; replace with another type of the same kind, keeping or dropping the vars; delete the objs found), **Go to coordinates** (Ctrl+G), **Rename map**, **Resize map** (anchors say where the old map sits, so it grows or crops from any side; new tiles are space), **Unknown types** (types on the map the server doesn't have), **Reload server types**.
* **View**: zoom, levels (PgUp/PgDn), minimap.
* **Help**: the controls.

## The types

The editor reads the server's type tree, `server/data/types`, and adds what the server makes up in code:

* Types made with `defineType`/`patchType` (the dwarves' smithing, the powersuit modules...) come from `code_types.json`, which `dump_types.ts` writes by loading the server's code (`cd server && npx tsx ../tools/map-editor/dump_types.ts`). The editor runs it in the background whenever the file is missing or older than `server/src` or the type tree (or from Map > Reload server types). It isn't tracked.
* The pipe colour, visibility and layer helpers (`/obj/machinery/atmospherics/pipe/simple/supply/hidden/layer1` and the rest) are made the way `atmos/pipes.ts` makes them.

## Tests

`python3 tools/map-editor/mapedit.py --selftest` runs headless: loading, every edit and its undo and redo, copy and paste, find and replace, resizing, the type tree with the pipe helpers, and a save roundtrip.
