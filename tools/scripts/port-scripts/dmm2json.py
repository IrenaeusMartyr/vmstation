#!/usr/bin/env python3
"""
dmm2json.py - converts TGM-format .dmm maps into readable json.

output looks like:
{
  "name": "BoxStation",
  "size": [255, 255, 1],
  "keys": { "aaa": [ {"type": "/turf/open/space/basic"}, {"type": "/area/space"} ], ... },
  "levels": [ [ "aaa aaa aab ...", ...one string per row, top row first... ] ]
}
rows go top (y=max) to bottom (y=1) just like looking at the map in strongdmm.
x goes left to right. so levels[z][row].split(" ")[x-1] gives you the key. simple.

usage: dmm2json.py <input.dmm> <output.json>
       dmm2json.py --all <original_repo_root> <out_dir>
times are written in milliseconds (timevars.py), so run dm2types.py first: it finds them by the typetree
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dmvalue import camel, parse_value, split_top, Unresolved  # noqa: E402
import timevars  # noqa: E402


def _fix_segment(seg):
    if " = " in seg and (seg.count('"') - seg.count('\\"')) % 2:
        fixed = seg[:-1] + '";' if seg.endswith(";") else seg + '"'
        print("    repaired busted string: %s -> %s" % (seg.strip(), fixed.strip()))
        return fixed
    return seg


def repair_quotes(body):
    """some maps have busted strings like name = "Genetics; req_access_txt = "45"
    (looking at u ministation). if a var has an odd number of quotes we close the string
    before the ; and move on with our lives. works for tgm (var per line) and old dmm (all on one line)"""
    if "\n" in body:
        return "\n".join(_fix_segment(l) if l.startswith("\t") else l for l in body.split("\n"))

    def fix_block(m):
        return "{" + "; ".join(_fix_segment(p) for p in m.group(1).split("; ")) + "}"
    # only bother with var blocks that look broken
    return re.sub(r"\{([^{}]*)\}", lambda m: fix_block(m) if m.group(1).count('"') % 2 else m.group(0), body)


def parse_atom(text):
    text = text.strip()
    m = re.match(r"^(/[\w/]+)\s*(\{(.*)\})?$", text, re.S)
    if not m:
        raise ValueError("bad atom: " + text[:80])
    atom = {"type": m.group(1)}
    if m.group(3):
        vars_ = {}
        for part in split_top(m.group(3), ";"):
            part = part.strip()
            if not part:
                continue
            k, _, v = part.partition("=")
            try:
                vars_[camel(k.strip())] = parse_value(v)
            except Unresolved:
                vars_[camel(k.strip())] = {"$raw": v.strip()}
        if vars_:
            atom["vars"] = vars_
    return atom


def convert(src, types=None):
    """types: the generated typetree, which the time vars (milliseconds in the port) are found by"""
    types = types if types is not None else timevars.load_typetree()
    rules = timevars.load_rules()
    with open(src, encoding="utf-8", errors="replace") as f:
        data = f.read()
    keys = {}
    # key definitions: "abc" = (\n ... \n)
    for m in re.finditer(r'^"(\w+)" = \((.*?)\)\n(?="|\n|\()', data, re.S | re.M):
        key, body = m.group(1), repair_quotes(m.group(2))
        atoms = [parse_atom(a) for a in split_top(body.replace("\n", ""), ",") if a.strip()]
        for a in atoms:
            timevars.convert_atom(a, types, rules)
        keys[key] = atoms

    # grid blocks: (x,y,z) = {"\n...\n"}
    columns = {}  # (x,z) -> list of keys top to bottom
    maxx = maxy = maxz = 0
    for m in re.finditer(r'^\((\d+),(\d+),(\d+)\) = \{"\n(.*?)\n"\}', data, re.S | re.M):
        x, y, z = int(m.group(1)), int(m.group(2)), int(m.group(3))
        rows = m.group(4).split("\n")
        keylen = len(next(iter(keys)))
        if len(rows[0]) > keylen:
            # old non-tgm style: one block holds whole rows. chop them into columns
            for r, row in enumerate(rows):
                for cx in range(len(row) // keylen):
                    columns.setdefault((x + cx, z), []).append(row[cx * keylen:(cx + 1) * keylen])
            maxx = max(maxx, x + len(rows[0]) // keylen - 1)
        else:
            columns[(x, z)] = rows
            maxx = max(maxx, x)
        maxy = max(maxy, y + len(rows) - 1)
        maxz = max(maxz, z)

    levels = []
    for z in range(1, maxz + 1):
        rows = []
        for r in range(maxy):
            row = []
            for x in range(1, maxx + 1):
                col = columns.get((x, z))
                row.append(col[r] if col and r < len(col) else "_")
            rows.append(" ".join(row))
        levels.append(rows)

    name = os.path.splitext(os.path.basename(src))[0]
    return {"name": name, "size": [maxx, maxy, maxz], "keys": keys, "levels": levels}


def dump(obj, dst):
    """pretty but not *too* pretty. each key on its own line, each atom on its own line"""
    os.makedirs(os.path.dirname(dst) or ".", exist_ok=True)
    with open(dst, "w") as f:
        f.write("{\n")
        f.write('  "name": %s,\n' % json.dumps(obj["name"]))
        f.write('  "size": %s,\n' % json.dumps(obj["size"]))
        f.write('  "keys": {\n')
        items = list(obj["keys"].items())
        for i, (k, atoms) in enumerate(items):
            f.write('    %s: [\n' % json.dumps(k))
            for j, a in enumerate(atoms):
                f.write('      %s%s\n' % (json.dumps(a, ensure_ascii=False), "," if j < len(atoms) - 1 else ""))
            f.write('    ]%s\n' % ("," if i < len(items) - 1 else ""))
        f.write("  },\n")
        f.write('  "levels": [\n')
        for zi, rows in enumerate(obj["levels"]):
            f.write("    [\n")
            for ri, row in enumerate(rows):
                f.write('      %s%s\n' % (json.dumps(row), "," if ri < len(rows) - 1 else ""))
            f.write("    ]%s\n" % ("," if zi < len(obj["levels"]) - 1 else ""))
        f.write("  ]\n}\n")


def main():
    if len(sys.argv) == 4 and sys.argv[1] == "--all":
        root, out = sys.argv[2], sys.argv[3]
        types = timevars.load_typetree()
        ok = bad = 0
        for dirpath, _, files in os.walk(os.path.join(root, "_maps")):
            for fn in files:
                if not fn.endswith(".dmm"):
                    continue
                src = os.path.join(dirpath, fn)
                rel = os.path.relpath(src, os.path.join(root, "_maps"))[:-4] + ".json"
                try:
                    dump(convert(src, types), os.path.join(out, rel))
                    ok += 1
                except Exception as e:
                    print("  error: %s: %s" % (src, e))
                    bad += 1
        print("converted %d maps, %d failed" % (ok, bad))
    elif len(sys.argv) == 3:
        dump(convert(sys.argv[1]), sys.argv[2])
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    main()
