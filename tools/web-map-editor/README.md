# Map editor

Edits the game's maps (`server/data/maps`, the json ones) in the browser.

```sh
build/map-editor.sh                                # opens it at http://localhost:8420
build/map-editor.sh server/data/maps/map_files/BoxStation/BoxStation.json
build/map-editor.sh --port 9000 --no-open
build/map-editor.sh --in-place                     # saves over the game's maps
build/map-editor.sh --test                         # its type check and tests
build/map-editor.sh --site                         # makes the one the website has at /map-editor
```

It needs `npm install` to have been run, and nothing else. It listens on this machine only.

Maps are saved to `saved-maps/`, and from then on it's your copy that opens. The game's maps stay as they were until you
copy yours over them, unless the editor is started with `--in-place`.

## What you see is what the game shows

The game's own code runs beside the editor and says what each thing looks like, so airlocks have their frames and APCs
their lights. Walls, tables, carpets and cables join up as you draw. That code takes some ten seconds to start, and plain
icons are drawn until then. If the server's code doesn't compile at the moment, the editor says so and carries on with
the plain icons.

After changing the game's types or sprites, use Map > *Read the game's types and sprites again*.

## On the website

`--site` makes `dist/`: the page, every map and type, and what each thing looks like, made out ahead of time by the game's
code. `build/build.sh` makes it too, and leaves it alone when nothing it's made of has changed. The website hands those
files over at `/map-editor`; the editor itself runs in the visitor's browser.

The browser keeps everything in its storage (`web/site.ts`), the page included. The editor opens as soon as the types are
there and fetches the rest behind your back, with how far it is at the top right. Once all of it is there,
`web/worker.ts` opens the editor from the storage, with or without the website. On later visits the website is only asked
whether it has a newer editor, and you're offered it. Each file's address has its content's hash in it, so that fetches
only what has changed.

Saving keeps the map in the browser as well. Nothing is sent to the website, and the game isn't changed. File > *Download to this computer* gives you its file, File > *Open a file
from this computer* takes one from elsewhere, and Map > *Back to the original* puts a map back as it came. Something whose
look wasn't made out, as its variables were changed in the editor, has its type's look with the new direction, colour and
place on top.

## The tools

| Key | Tool | |
|---|---|---|
| V | Select | Click a sprite to pick it, click again for what's beneath. Drag it to another tile, or drag a box around tiles |
| B | Brush | Puts the brush down. A turf or an area takes the old one's place. `[` and `]` change its size |
| U | Rectangle | Filled, or only its outline |
| G | Fill | By turf, by area, or a room up to its walls |
| E | Erase | Takes what's under the pointer |
| I | Pick | Takes what's under the pointer as the brush. Alt+click does it with any tool |
| P | Lay | Drag a run of cable, pipe or disposal pipe. Bends, tees and crossings are made for you |

Scroll to zoom. Drag with the middle button, or with Space held, to move around. R turns the brush, what's picked, the
selection or what's being pasted, and F mirrors it. **Ctrl+K** lists everything the editor can do, and **?** every key.

**Layers**, on the right, show, dim or hide kinds of things. The tools only touch what's fully shown: with *Under the
floor* on, erasing a pipe can't take the table above it.

**Find** looks for a type, a variable or both, and replaces, deletes or sets a variable on all it found. **Check** looks
for unknown types, loose cables and pipes, areas without an APC, things placed twice and more. **Stamps** are pieces of
map kept to be used again, as files in `tools/web-map-editor/stamps`.

## Saving

Only the tiles you changed change in the file, so a diff shows your work and nothing else. If the file was changed by
something else since it was opened, the editor asks before writing over it. Unsaved work is kept in the browser and comes
back if the tab or the machine dies.

Coordinates are the game's: 1, 1 is the bottom left.

## How it's put together

| | |
|---|---|
| `core/` | the map itself and everything done to it. No browser and no server, which is what the tests run on |
| `server/` | `index.ts` serves the page and the files; `looks.ts` is the game's code, in a process of its own |
| `server/package.ts` | makes the download, and `web/offline.ts` stands in for the server in it |
| `web/` | the page. It's built when it's asked for, so a reload shows a change. A change to `server/` needs a restart |
| `.cache/` | what the game's code answered, until the game changes. Safe to delete |
