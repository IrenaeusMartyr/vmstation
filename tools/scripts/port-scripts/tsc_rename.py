#!/usr/bin/env python3
"""Rename properties at exactly the places tsc reports them missing on a given type.

Feed it `tsc --noEmit` output on stdin. Each rule is PROP:TYPE=NEW, and every "Property 'PROP' does not exist on type
'TYPE'" error has the `.PROP` at its line and column replaced with `.NEW`. Run from the tsc project directory.

Usage: npx tsc --noEmit -p . | python3 tsc_rename.py path:Reagent=type cycle:Reagent=currentCycle
"""
import re
import sys
from collections import defaultdict

ERR = re.compile(r"^(.+?)\((\d+),(\d+)\): error TS2339: Property '([^']+)' does not exist on type '([^']+)'")


def main() -> None:
    rules = {}
    for arg in sys.argv[1:]:
        lhs, new = arg.split("=")
        prop, typ = lhs.split(":")
        rules[(prop, typ)] = new
    edits = defaultdict(list)
    for line in sys.stdin:
        m = ERR.match(line.strip())
        if not m:
            continue
        file, row, col, prop, typ = m.group(1), int(m.group(2)), int(m.group(3)), m.group(4), m.group(5)
        if (prop, typ) in rules:
            edits[file].append((row, col, prop, rules[(prop, typ)]))
    total = 0
    for file, items in edits.items():
        lines = open(file).read().split("\n")
        # Right to left on each line so earlier columns stay valid
        for row, col, prop, new in sorted(items, key=lambda e: (e[0], -e[1])):
            text = lines[row - 1]
            i = col - 1
            if text[i : i + len(prop)] != prop:
                print(f"skip {file}:{row}:{col} ({text[i:i + len(prop)]!r} is not {prop!r})")
                continue
            lines[row - 1] = text[:i] + new + text[i + len(prop) :]
            total += 1
        open(file, "w").write("\n".join(lines))
    print(f"{total} renames in {len(edits)} files")


if __name__ == "__main__":
    main()
