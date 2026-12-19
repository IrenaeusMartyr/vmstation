#!/usr/bin/env python3
"""
/vm/station map editor. Edits the converted map json files (server/data/maps/**.json) with the real game
sprites. Standard library only (tkinter), no pip install needed.

usage:
  python3 tools/map-editor/mapedit.py [map.json ...]
  python3 tools/map-editor/mapedit.py --selftest     # headless checks of loading, editing, undo and saving

What it does: maps in tabs, every level, zoom from 25% to 200%; tools to select, add, fill, erase and pick;
copy, cut and paste (whole tiles, or just the objs); undo and redo; the type tree and a search; a brush with
its own vars; the tile's atoms with a var editor (each var against the type's default); find and replace
by type, subtype and vars, over the map, a level or the selection; new maps, renaming and resizing; layers
(turfs, objs, mobs, the area overlay, a grid); a minimap; unknown types listed. Help > Controls has the keys.
Saving keeps the json lossless and in the layout dmm2json.py writes.
"""
import copy
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from vmmap.render import parse_colour  # noqa: E402
from vmmap.model import MAPS_DIR, OBJ, TURF, Editor, MapData, Rect, TypeTree, erase_top, kind_of, place  # noqa: E402


def selftest():
    src = os.path.join(MAPS_DIR, "RandomRuins", "SpaceRuins", "DJstation.json")
    m = MapData.load(src)
    assert m.width == 18 and m.height == 23, "size"
    before = json.dumps(m.levels)
    fd, tmp = tempfile.mkstemp(suffix=".json")
    os.close(fd)
    try:
        m.save(tmp)
        again = MapData.load(tmp)
        assert json.dumps(again.levels) == before, "lossless roundtrip"
        with open(src) as a, open(tmp) as b:
            ra, rb = json.load(a), json.load(b)
            assert (ra["name"], ra["size"]) == (rb["name"], rb["size"]), "the same name and size back"

        # Tile rules: a turf or an area replaces, objs stack, erase takes the top obj
        t = again.tile(0, 5, 5)
        t = place(t, "/obj/item/toy/crayon/red")
        t = place(t, "/turf/open/floor/wood")
        t = place(t, "/area/space")
        assert sum(1 for a in t if kind_of(a["type"]) == TURF) == 1 and t[-1]["type"] == "/area/space"
        assert any(a["type"] == "/obj/item/toy/crayon/red" for a in t)
        assert not any(a["type"] == "/obj/item/toy/crayon/red" for a in erase_top(t))

        # The editor: every change undoable and redoable
        ed = Editor(again)
        changed = []
        ed.listeners.append(lambda keys: changed.append(keys))
        orig = copy.deepcopy(again.tile(0, 5, 5))
        ed.place(0, 5, 5, "/obj/item/toy/crayon/red")
        assert any(a["type"] == "/obj/item/toy/crayon/red" for a in again.tile(0, 5, 5))
        assert again.dirty and changed
        ed.undo()
        assert again.tile(0, 5, 5) == orig, "undo"
        ed.redo()
        assert any(a["type"] == "/obj/item/toy/crayon/red" for a in again.tile(0, 5, 5)), "redo"
        ed.undo()

        # Fill, copy and paste, clear
        orig_15 = copy.deepcopy(again.tile(0, 15, 15))
        r = Rect(0, 2, 2, 4, 3)
        ed.fill(r, "/turf/open/floor/wood")
        assert all(next(a for a in again.tile(0, x, y) if kind_of(a["type"]) == TURF)["type"] == "/turf/open/floor/wood" for x, y in r.tiles())
        assert len(ed.undo_stack[-1].tiles) <= r.width * r.height, "one undo for the fill"
        clip = ed.copy(r)
        ed.paste(clip, 0, 10, 10)
        assert again.tile(0, 10, 10) == clip[0][0] and again.tile(0, 12, 11) == clip[1][2], "paste"
        ed.place(0, 3, 2, "/obj/item/pen")
        ed.paste(ed.copy(Rect(0, 3, 2, 3, 2)), 0, 15, 15, objs_only=True)
        assert any(a["type"] == "/obj/item/pen" for a in again.tile(0, 15, 15)), "paste objs only"
        ed.clear(Rect(0, 15, 15, 15, 15))
        assert not any(kind_of(a["type"]) == OBJ for a in again.tile(0, 15, 15)), "clear"
        pasted = copy.deepcopy(again.tile(0, 10, 10))
        for _ in range(4):
            ed.undo()
        assert again.tile(0, 15, 15) == orig_15, "undone back past the paste"
        for _ in range(4):
            ed.redo()
        assert again.tile(0, 10, 10) == pasted and not any(kind_of(a["type"]) == OBJ for a in again.tile(0, 15, 15)), "and redone"

        # Find, replace, delete all
        ed.place(0, 1, 1, "/obj/item/pen", {"name": "fancy pen"})
        ed.place(0, 1, 2, "/obj/item/pen")
        assert len(ed.find("/obj/item/pen", subtypes=False)) >= 2
        assert [h[1:3] for h in ed.find("/obj/item/pen", vars_={"name": "fancy pen"})] == [(1, 1)], "find by vars"
        n = ed.replace("/obj/item/pen", "/obj/item/pen/blue", keep_vars=True)
        assert n >= 2 and any(a.get("vars", {}).get("name") == "fancy pen" and a["type"] == "/obj/item/pen/blue" for a in again.tile(0, 1, 1)), "replace keeps vars"
        try:
            ed.replace("/obj/item/pen/blue", "/turf/open/floor/wood")
            raise AssertionError("an obj can't become a turf")
        except ValueError:
            pass
        assert ed.delete_all("/obj/item/pen/blue") >= 2 and not ed.find("/obj/item/pen/blue")

        # Vars on an instance, and the stack order
        ed.place(0, 6, 6, "/obj/item/pen")
        ed.place(0, 6, 6, "/obj/item/paper")
        i = next(i for i, a in enumerate(again.tile(0, 6, 6)) if a["type"] == "/obj/item/pen")
        ed.set_vars(0, 6, 6, i, {"pixelX": 4})
        assert again.tile(0, 6, 6)[i]["vars"] == {"pixelX": 4}
        assert ed.move_in_stack(0, 6, 6, i, 1) and again.tile(0, 6, 6)[i + 1]["type"] == "/obj/item/pen"

        # Resize around the middle, undo it, a new map, rename
        w, h = again.width, again.height
        corner = copy.deepcopy(again.tile(0, 0, 0))
        ed.resize(w + 4, h + 2, 2, 0.5, 0.5)
        assert again.width == w + 4 and again.height == h + 2 and again.depth == 2
        assert again.tile(0, 2, 1) == corner, "the old map sits in the middle"
        assert again.tile(1, 0, 0) == [{"type": "/turf/open/space/basic"}, {"type": "/area/space"}]
        ed.undo()
        assert (again.width, again.height, again.depth) == (w, h, 1) and again.tile(0, 0, 0) == corner, "undo the resize"
        ed.rename("DJ station 2")
        again.save(tmp)
        third = MapData.load(tmp)
        assert third.name == "DJ station 2" and third.tile(0, 6, 6) == again.tile(0, 6, 6), "edits saved"
        fresh = MapData.new("blank", 5, 4, 1, "/turf/open/floor/plasteel", "/area/space")
        assert fresh.width == 5 and fresh.height == 4 and fresh.tile(0, 4, 3)[0]["type"] == "/turf/open/floor/plasteel"

        tree = TypeTree()
        assert tree.vars("/obj/item/paicard").get("name") == "personal AI device"
        assert "/obj/item/pen/blue" in tree.children("/obj/item/pen")
        assert not again.unknown_types(tree), "every type exists"
        # The server's pipe colour helpers (addTypeFallback in atmos/pipes.ts)
        hidden = tree.vars("/obj/machinery/atmospherics/pipe/simple/supply/hidden/layer1")
        assert tree.exists("/obj/machinery/atmospherics/pipe/manifold4w/general/visible")
        assert hidden["color"] == "#0000ff" and hidden["name"] == "air supply pipe" and hidden["level"] == 1, hidden
        assert hidden["pipingLayer"] == 1 and hidden["iconState"] == "pipe11-1"
        assert not tree.exists("/obj/machinery/atmospherics/pipe/simple/nosuchcolour")
        assert parse_colour("#0000ff") == (0, 0, 255) and parse_colour("#fff") is None and parse_colour([1, 0]) is None
    finally:
        os.unlink(tmp)
    print("selftest ok")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--selftest":
        selftest()
    else:
        from vmmap.app import run

        run(sys.argv[1:])
