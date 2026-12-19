#!/usr/bin/env python3
"""
dmi_new_states.py - pulls the icon states a newer or forked .dmi adds on top of ours into a sheet of their own.

Used for content ported from pull requests that edited big shared .dmi files (tgstation PR #27761, the lava
dwarfs, added its sprites to icons/mob/uniform.dmi and friends). Instead of replacing our sheets with the PR's
older copies, only the states we don't have are cut out into <out>/<same relative path>.png/.json.

usage: dmi_new_states.py <pr_icons_root> <our_assets_root> <out_root> [state,state,prefix*,...]

The optional last argument keeps only the named states (a trailing * matches a prefix), for big sheets where only a
few of the new states are being ported.
"""
import json
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from dmi2sheet import parse_dmi_description  # noqa: E402


def frames_of(img, w, h, start, count):
    cols = max(1, img.width // w)
    out = []
    for i in range(start, start + count):
        x, y = (i % cols) * w, (i // cols) * h
        out.append(img.crop((x, y, x + w, y + h)))
    return out


def main():
    pr_root, ours_root, out_root = sys.argv[1:4]
    wanted = sys.argv[4].split(",") if len(sys.argv) > 4 else None

    def is_wanted(name):
        if wanted is None:
            return True
        return any(name.startswith(w[:-1]) if w.endswith("*") else name == w for w in wanted)
    for dirpath, _, files in os.walk(pr_root):
        for fn in files:
            if not fn.endswith(".dmi"):
                continue
            src = os.path.join(dirpath, fn)
            rel = os.path.relpath(src, pr_root)[:-4]
            img = Image.open(src)
            w, h, states = parse_dmi_description(img.info.get("Description", ""))
            img = img.convert("RGBA")
            ours_json = os.path.join(ours_root, rel + ".json")
            have = set(json.load(open(ours_json))["states"].keys()) if os.path.exists(ours_json) else set()
            keep = []
            offset = 0
            for st in states:
                count = st["dirs"] * st["frames"]
                key = st["name"] + (":move" if st.get("movement") else "")
                if is_wanted(st["name"]) and key not in have and key not in [k for k, _, _ in keep]:
                    keep.append((key, st, frames_of(img, w, h, offset, count)))
                offset += count
            if not keep:
                continue
            total = sum(len(f) for _, _, f in keep)
            cols = min(total, 16)
            rows = (total + cols - 1) // cols
            sheet = Image.new("RGBA", (cols * w, rows * h), (0, 0, 0, 0))
            meta = {"width": w, "height": h, "columns": cols, "states": {}}
            i = 0
            for key, st, frames in keep:
                entry = {"offset": i, "dirs": st["dirs"], "frames": st["frames"]}
                if "delay" in st and st["frames"] > 1:
                    entry["delay"] = st["delay"]
                if st.get("loop"):
                    entry["loop"] = st["loop"]
                meta["states"][key] = entry
                for f in frames:
                    sheet.paste(f, ((i % cols) * w, (i // cols) * h))
                    i += 1
            dst = os.path.join(out_root, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            sheet.save(dst + ".png")
            with open(dst + ".json", "w") as fh:
                json.dump(meta, fh, indent=1)
            print(f"{rel}: {len(keep)} new states: {', '.join(k for k, _, _ in keep)}")


if __name__ == "__main__":
    main()
