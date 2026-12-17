#!/usr/bin/env python3
"""Lists what each proc of the original assigns that the port of its type never does.

For every proc whose type the port names, the variables of the shared bases (atoms, items, mobs, machines, clothing...)
its body sets are looked up in the files that define the type. Printed are those never mentioned there, and those set to a
text that isn't there (marked <text>). Finds what port_tokens.py can't: a word used elsewhere in the port, but not by this
type. A listed line is a lead, not a verdict.

usage: port_assignments.py <original repo root> [path prefix ...]
"""
import argparse
import collections
import os
import re

import port_tokens

ROOT = port_tokens.ROOT
BASES = """code/game/atoms.dm code/game/atoms_movable.dm code/game/objects/objs.dm code/game/objects/items.dm
code/game/objects/structures.dm code/game/machinery/_machinery.dm code/game/turfs/turf.dm code/modules/mob/mob_defines.dm
code/modules/mob/living/living_defines.dm code/modules/mob/living/carbon/carbon_defines.dm
code/modules/mob/living/carbon/human/human_defines.dm code/modules/mob/living/silicon/silicon.dm
code/modules/mob/living/simple_animal/simple_animal.dm code/modules/mob/living/simple_animal/hostile/hostile.dm
code/modules/clothing/clothing.dm code/modules/projectiles/gun.dm code/modules/projectiles/projectile.dm""".split()
BUILTIN = set("name desc icon icon_state layer density opacity alpha color dir pixel_x pixel_y invisibility see_invisible sight see_in_dark glide_size maptext overlays underlays".split())
SKIP = set("obj_flags master appearance_flags plane lastattackerckey last_special mouse_opacity component_parts gender tag x y z loc vars contents".split())
TYPE = re.compile(r"/(?:obj|mob|turf|area|datum)(?:/\w+)+")
HEAD = re.compile(r"(/(?:obj|mob|turf|area|datum)(?:/\w+)*?)(?:/proc|/verb)?/(\w+)\(\)$")
ASSIGN = re.compile(r"^\s*(?:(?:else\s+)?if\s*\(.*?\)\s*|else\s+)?(?:(?:src|user|[A-Z]\w?)\.)?([a-z_]\w*)\s*(?:\+=|-=|\|=|&=|\*=|=)\s*([^=].*)$")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("original", help="root of the original repository")
    ap.add_argument("prefix", nargs="*", default=["code"], help="only files under these paths")
    args = ap.parse_args()

    files, mentions = {}, collections.defaultdict(set)
    for tree in ("server/src", "client/src"):
        for base, _, names in os.walk(os.path.join(ROOT, tree)):
            for name in names:
                if name.endswith(".ts"):
                    path = os.path.join(base, name)
                    with open(path, encoding="utf-8") as f:
                        files[path] = f.read()
                    for t in TYPE.findall(files[path]):
                        mentions[t].add(path)
    words = {path: port_tokens.norm(text) for path, text in files.items()}

    shared = set(BUILTIN)
    for path in BASES:
        with open(os.path.join(args.original, path), errors="replace") as f:
            shared.update(m.group(1) for m in (re.match(r"^\tvar/(?:\w+/)*(\w+)", line) for line in f) if m)

    with open(os.path.join(args.original, "tgstation.dme"), errors="replace") as f:
        compiled = [line.split('"')[1].replace("\\", "/") for line in f if line.startswith("#include")]
    total = 0
    for path in compiled:
        if not path.endswith(".dm") or not any(path.startswith(p) for p in args.prefix):
            continue
        for line, head, body in port_tokens.procs(os.path.join(args.original, path)):
            m = HEAD.match(head)
            if not m:
                continue
            known = m.group(1)
            while known.count("/") > 1 and known not in mentions:
                known = known.rsplit("/", 1)[0]
            if known not in mentions:
                continue
            defines = re.compile(r'type = "%s"|registerType\(\s*"%s"' % (re.escape(known), re.escape(known)))
            own = [p for p in mentions[known] if defines.search(files[p])] or sorted(mentions[known])
            theirs, raw = " ".join(words[p] for p in own), " ".join(files[p] for p in own)
            local = set(re.findall(r"\bvar(?:/[\w/]+)?/(\w+)", body))
            missing = []
            for statement in body.split("\n"):
                a = ASSIGN.match(statement)
                if not a or a.group(1) in local or a.group(1) in SKIP or a.group(1) not in shared:
                    continue
                if port_tokens.norm(a.group(1)) not in theirs:
                    missing.append(statement.strip())
                elif any(text[:40] not in raw for text in re.findall(r'"([^"\[\]]{3,})"', a.group(2))):
                    missing.append(f"{statement.strip()}  <text>")
            if missing:
                total += len(missing)
                print(f"{path}:{line} {head[:-2]} [{os.path.relpath(own[0], ROOT)}]")
                for statement in missing:
                    print("    ", statement[:140])
    print("total", total)


if __name__ == "__main__":
    main()
