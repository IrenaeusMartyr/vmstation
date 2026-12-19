#!/usr/bin/env python3
"""Premade chem grenades: which beakers they come with and what's in them, from each type's Initialize() in
code/game/objects/items/grenades/chem_grenade.dm (and the clown ops' moustache grenade). Writes
server/data/chem_grenades.json: { type: [ { beaker: path, reagents: { reagent: amount | "var:name" } } ] }"""
import json, re, sys, os
orig = sys.argv[1] if len(sys.argv) > 1 else "../../../../vmstation-original"
files = ["code/game/objects/items/grenades/chem_grenade.dm", "code/game/gamemodes/clown_ops/clown_weapons.dm"]
out = {}
for f in files:
    src = open(os.path.join(orig, f), encoding="utf-8", errors="replace").read().replace("\r", "").split("\n")
    i = 0
    while i < len(src):
        m = re.match(r"^(/obj/item/grenade/chem_grenade[\w/]*)/Initialize\(", src[i])
        if not m:
            i += 1
            continue
        t = m.group(1)
        beakers, order = {}, []
        i += 1
        while i < len(src) and (src[i].startswith("\t") or not src[i].strip()):
            line = src[i].strip()
            b = re.match(r"var(/obj/item/reagent_containers/[\w/]+)/(\w+)\s*=\s*new\(src\)", line)
            if b:
                beakers[b.group(2)] = {"beaker": b.group(1), "reagents": {}}
                order.append(b.group(2))
            r = re.match(r"(\w+)\.reagents\.add_reagent\(([\w/]+),\s*(\d+)\)", line)
            if r and r.group(1) in beakers:
                key = r.group(2) if r.group(2).startswith("/") else "var:" + r.group(2)
                beakers[r.group(1)]["reagents"][key] = int(r.group(3))
            i += 1
        if order:
            out[t] = [beakers[k] for k in order]
dest = os.path.join(os.path.dirname(__file__), "../../../server/data/chem_grenades.json")
json.dump(out, open(dest, "w"), indent=1, sort_keys=True)
print(len(out), "grenades")
