#!/usr/bin/env python3
"""
dmi2sheet.py - turns BYOND .dmi icon files into plain PNG spritesheets + a JSON index.

A .dmi is secretly just a PNG with a zTXt chunk called "Description" that says
which icon_state lives where. browsers can read the png just fine, they just dont
know where the states are. so we write that down for them in a json. ez.

usage: dmi2sheet.py <original_repo_root> <output_assets_dir>

frame layout (same as BYOND): states are laid out one after another, left to right,
top to bottom. inside a state its frame-major then dir-major, so
  index = state.offset + frame * dirs + dirIndex
dir order is BYOND's: S, N, E, W, SE, SW, NE, NW
"""
import json
import os
import shutil
import sys

from PIL import Image


def parse_dmi_description(text):
    """parses the '# BEGIN DMI' block. returns (width, height, [states])"""
    width = height = 32
    states = []
    current = None
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if key == "width":
            width = int(value)
        elif key == "height":
            height = int(value)
        elif key == "state":
            current = {"name": json.loads(value) if value.startswith('"') else value,
                       "dirs": 1, "frames": 1}
            states.append(current)
        elif current is not None:
            if key == "dirs":
                current["dirs"] = int(value)
            elif key == "frames":
                current["frames"] = int(value)
            elif key == "delay":
                # The dmi's delays are in deciseconds; the sheet keeps milliseconds
                current["delay"] = [round(float(x) * 100, 3) for x in value.split(",")]
            elif key == "loop":
                current["loop"] = int(value)
            elif key == "rewind":
                current["rewind"] = int(value)
            elif key == "movement":
                current["movement"] = int(value)
            elif key == "hotspot":
                pass  # mouse cursor stuff, we don't care
    return width, height, states


def convert(src, dst_png, dst_json):
    img = Image.open(src)
    desc = img.info.get("Description")
    if desc is None:
        # some "dmi" files are just regular pngs pretending. treat as a single state blob
        width, height, states = img.width, img.height, [{"name": "", "dirs": 1, "frames": 1}]
    else:
        width, height, states = parse_dmi_description(desc)

    cols = max(1, img.width // width)
    out_states = {}
    offset = 0
    for st in states:
        count = st["dirs"] * st["frames"]
        name = st["name"]
        entry = {"offset": offset, "dirs": st["dirs"], "frames": st["frames"]}
        if "delay" in st and st["frames"] > 1:
            entry["delay"] = st["delay"]
        if st.get("loop"):
            entry["loop"] = st["loop"]
        if st.get("rewind"):
            entry["rewind"] = 1
        key = name
        if st.get("movement"):
            key = name + ":move"  # movement-only state, used while gliding
        # dupes happen in dmi land. first one wins, like byond does
        if key not in out_states:
            out_states[key] = entry
        offset += count

    meta = {"width": width, "height": height, "columns": cols, "states": out_states}
    os.makedirs(os.path.dirname(dst_png), exist_ok=True)
    shutil.copyfile(src, dst_png)
    with open(dst_json, "w") as f:
        json.dump(meta, f, indent=1, sort_keys=False)
    return len(out_states)


# plain pictures that types use as their icon. the rest of the .pngs are for windows (copy-assets.sh)
PLAIN_ICONS = ("icons/blank_title.png",)


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    root, out = sys.argv[1], sys.argv[2]
    total = 0
    states = 0
    failed = []
    for top in ("icons", "goon"):
        for dirpath, _, files in os.walk(os.path.join(root, top)):
            for fn in files:
                if not fn.endswith(".dmi") and os.path.join(top, fn) not in PLAIN_ICONS:
                    continue
                src = os.path.join(dirpath, fn)
                rel = os.path.relpath(src, root)[:-4]  # strip .dmi or .png
                try:
                    states += convert(src, os.path.join(out, rel + ".png"), os.path.join(out, rel + ".json"))
                    total += 1
                except Exception as e:  # noqa - we just want to know which ones are borked
                    failed.append((src, str(e)))
    # index of every icon path. byond paths are case insensitive (thanks windows) so the server
    # uses this to fix up stuff like 'icons/obj/doors/Doorfireglass.dmi' -> doorfireglass
    index = []
    for dirpath, _, files in os.walk(os.path.join(out, "icons")):
        for fn in files:
            if fn.endswith(".json") and fn != "_index.json":
                index.append(os.path.relpath(os.path.join(dirpath, fn), out)[:-5])
    for dirpath, _, files in os.walk(os.path.join(out, "goon")):
        for fn in files:
            if fn.endswith(".json"):
                index.append(os.path.relpath(os.path.join(dirpath, fn), out)[:-5])
    with open(os.path.join(out, "icons", "_index.json"), "w") as f:
        json.dump(sorted(index), f, indent=0)
    print(f"converted {total} dmi files ({states} icon states)")
    for src, err in failed:
        print(f"  error: failed {src}: {err}")


if __name__ == "__main__":
    main()
