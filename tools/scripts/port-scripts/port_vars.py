#!/usr/bin/env python3
"""Lists the type variables in server/data/types that no TypeScript reads.

A variable the original declares and a type sets, but whose name the port never mentions, is a feature the port may have
missed. Printed with how many types set it and an example. A listed variable is a lead, not a verdict: the port may keep
the value under another name.

usage: port_vars.py [--min N]
"""
import argparse
import collections
import glob
import json
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--min", type=int, default=1, help="only variables set by at least this many types")
    args = ap.parse_args()

    words = set()
    for tree in ("server/src", "client/src", "shared/src"):
        for path in glob.glob(os.path.join(ROOT, tree, "**", "*.ts"), recursive=True):
            with open(path, encoding="utf-8") as f:
                words.update(re.findall(r"[A-Za-z_]\w*", f.read()))
    setters = collections.defaultdict(list)
    for path in glob.glob(os.path.join(ROOT, "server/data/types/**/*.json"), recursive=True):
        if os.path.basename(path).startswith("_"):
            continue
        with open(path, encoding="utf-8") as f:
            for owner, entry in json.load(f).items():
                for var, value in entry["vars"].items():
                    if var not in words and value not in (None, False, 0, "", [], {}):
                        setters[var].append((owner, value))
    for var, uses in sorted(setters.items(), key=lambda kv: -len(kv[1])):
        if len(uses) >= args.min:
            owner, value = uses[0]
            print(f"{len(uses):4d} {var}: {owner} = {json.dumps(value)[:90]}")
    print("total", len(setters))


if __name__ == "__main__":
    main()
