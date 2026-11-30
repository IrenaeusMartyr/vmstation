#!/usr/bin/env python3
"""
sfx2json.py - pulls the get_sfx() sound sets out of code/game/sound.dm into json.
so "gunshot" -> a random pick of the gunshot sounds, same as the original.
usage: sfx2json.py <original_repo_root> <out.json>
"""
import json
import re
import sys

src = open(sys.argv[1] + "/code/game/sound.dm", encoding="utf-8", errors="replace").read()
body = src[src.index("/proc/get_sfx"):]
body = body[: body.index("\n\treturn")] if "\n\treturn" in body else body
out = {}
current = None
for line in body.split("\n"):
    m = re.search(r'if\s*\(\s*"([\w ]+)"\s*\)', line)
    if m:
        current = m.group(1)
        out.setdefault(current, [])
    if current:
        for f in re.findall(r"'(sound/[^']+)'", line):
            out[current].append(f[:-4] if f.endswith(".ogg") else f)
out = {k: v for k, v in out.items() if v}
with open(sys.argv[2], "w") as f:
    json.dump(out, f, indent=1)
print(f"{len(out)} sound sets")
