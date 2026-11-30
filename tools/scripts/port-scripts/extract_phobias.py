#!/usr/bin/env python3
"""Extracts the phobia trigger tables from the original controllers/subsystem/traumas.dm.

Writes server/data/vm/phobias.json:
  { "types": [...], "words": {phobia: [words]}, "mobs": {phobia: [paths]}, "objs": {...}, "turfs": {...}, "species": {...} }
Words come from strings/phobia.json in the original, exactly as SStraumas loads them.

usage: extract_phobias.py <original repo root> [out.json]
"""
import json
import os
import re
import sys


def table(src, var):
    m = re.search(var + r"\s*=\s*list\(", src)
    if not m:
        return {}
    # the list runs to its matching close bracket (the tables contain blank lines)
    depth, i = 1, m.end()
    while depth and i < len(src):
        depth += {"(": 1, ")": -1}.get(src[i], 0)
        i += 1
    body = src[m.end():i - 1]
    out = {}
    for entry in re.finditer(r'"([^"]+)"\s*=\s*typecacheof\(list\((.*?)\)\)', body, re.S):
        out[entry.group(1)] = re.findall(r"(/[a-z0-9_/]+?)/?(?=[\s,)])", entry.group(2) + ")")
    return out


def main():
    root = sys.argv[1]
    here = os.path.dirname(os.path.abspath(__file__))
    out_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(here, "..", "..", "..", "server", "data", "vm", "phobias.json")
    src = open(os.path.join(root, "code/controllers/subsystem/traumas.dm"), encoding="utf-8", errors="replace").read()
    types = re.findall(r'"([^"]+)"', re.search(r"phobia_types\s*=\s*list\((.*?)\)", src, re.S).group(1))
    words = json.load(open(os.path.join(root, "strings/phobia.json")))
    data = {
        "types": types,
        "words": {k: words.get(k, []) for k in types},
        "mobs": table(src, "phobia_mobs"),
        "objs": table(src, "phobia_objs"),
        "turfs": table(src, "phobia_turfs"),
        "species": table(src, "phobia_species"),
    }
    json.dump(data, open(out_path, "w"), indent=1)
    print("wrote", out_path, {k: len(v) for k, v in data.items()})


if __name__ == "__main__":
    main()
