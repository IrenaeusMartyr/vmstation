#!/usr/bin/env python3
"""Generates docs/PORT-FILES.md: every .dm file in the original /vm/station code and where it went.

Evidence, per original file:
  - implemented: one of our TypeScript files gives a type defined in that .dm file its own class
    (registerType("/path"), `override type = "/path"`, reagent effects E("path"), defineType)
  - cited: one of our files names the .dm file or its folder path in a comment
  - typetree: the file defines types, so they exist in data/types with their vars (spawnable,
    examinable, mappable), but no code of ours gives them behaviour
  - not ported: none of the above

usage: port_files.py <original repo root> [out.md]
"""
import os
import re
import sys
from collections import defaultdict

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SRC_DIRS = ["server/src", "client/src", "shared/src"]

TYPE_DEF = re.compile(r"^(/(?:obj|mob|turf|area|datum|atom)[a-zA-Z0-9_/]*)\s*(?://.*)?$")


def og_types(og_code):
    """original .dm file (relative path) -> set of type paths it defines at column 0"""
    out = {}
    for d, _, files in os.walk(og_code):
        for f in files:
            if not f.endswith(".dm"):
                continue
            p = os.path.join(d, f)
            rel = os.path.relpath(p, os.path.dirname(og_code))
            types = set()
            with open(p, encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    m = TYPE_DEF.match(line.rstrip("\n"))
                    if m and "/proc" not in m.group(1) and "/verb" not in m.group(1):
                        types.add(m.group(1).rstrip("/"))
            out[rel] = types
    return out


IMPL = [
    re.compile(r'registerType\(\s*"(/[^"]+)"'),
    re.compile(r'override type = "(/[^"]+)"'),
    re.compile(r'defineType\(\s*"(/[^"]+)"'),
]
REAGENT = re.compile(r'\bE\(\s*"([a-z_][a-z_/0-9]*)"')
CITE = re.compile(r"((?:code/)?(?:modules|game|datums|controllers|_onclick|__DEFINES|__HELPERS|_globalvars)/[A-Za-z0-9_/]+(?:\{[A-Za-z0-9_,]+\}(?:\.dm)?|\.dm)?)|\b([A-Za-z0-9_]+\.dm)\b")
# a bare folder citation ("ported from modules/library") counts for the files in it only when the folder is small
SMALL_FOLDER = 6


def our_files():
    for d in SRC_DIRS:
        for base, _, files in os.walk(os.path.join(ROOT, d)):
            for f in files:
                if f.endswith(".ts"):
                    p = os.path.join(base, f)
                    yield os.path.relpath(p, ROOT), open(p, encoding="utf-8").read()


def main():
    og_root = sys.argv[1]
    out_md = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "docs", "PORT-FILES.md")
    og_code = os.path.join(og_root, "code")
    types = og_types(og_code)
    type_to_file = {}
    for f, ts in types.items():
        for t in ts:
            type_to_file.setdefault(t, f)
    basename = defaultdict(list)
    for f in types:
        basename[os.path.basename(f)].append(f)

    implemented = defaultdict(set)
    cited = defaultdict(set)
    for path, text in our_files():
        paths = set()
        for pat in IMPL:
            paths.update(pat.findall(text))
        paths.update("/datum/reagent/" + r for r in REAGENT.findall(text))
        for t in paths:
            # an implemented type counts for the file that defines it, or failing that its nearest defined parent
            p = t
            while p and p not in type_to_file:
                p = p.rsplit("/", 1)[0]
            if p:
                implemented[type_to_file[p]].add(path)
        words = set(re.split(r"[/_.]", path.lower())) | set(re.findall(r"[a-z]{4,}", text.lower()))
        for full, base in CITE.findall(text):
            if base:
                cands = basename.get(base, [])
                if len(cands) > 1:
                    # several original files share the name: take the one whose folders best match our file
                    scored = sorted(((len(set(re.split(r"[/_.]", c.lower())[:-1]) & words), c) for c in cands), reverse=True)
                    cands = [scored[0][1]] if scored[0][0] > scored[1][0] else []
                for f in cands:
                    cited[f].add(path)
            elif full:
                key = full if full.startswith("code/") else "code/" + full
                brace = re.match(r"(.*)/\{([^}]*)\}(?:\.dm)?$", key)
                if brace:
                    for name in brace.group(2).split(","):
                        f = f"{brace.group(1)}/{name}.dm"
                        if f in types:
                            cited[f].add(path)
                    continue
                key = key.rstrip("/")
                if key.endswith(".dm"):
                    if key in types:
                        cited[key].add(path)
                    continue
                if key + ".dm" in types:
                    cited[key + ".dm"].add(path)
                    continue
                inside = [f for f in types if os.path.dirname(f) == key]
                if 0 < len(inside) <= SMALL_FOLDER:
                    for f in inside:
                        cited[f].add(path)

    rows = defaultdict(list)
    counts = defaultdict(int)
    for f in sorted(types):
        ours = sorted(implemented[f] | cited[f])
        if implemented[f]:
            status = "ported"
        elif cited[f]:
            status = "ported"
        elif types[f]:
            status = "typetree only"
        else:
            status = "not ported"
        counts[status] += 1
        folder = os.path.dirname(f)
        rows[folder].append((os.path.basename(f), status, ours, len(types[f])))

    total = sum(counts.values())
    lines = [
        "# Port file map",
        "",
        "Generated by `tools/scripts/port-scripts/port_files.py` from the original /vm/station code. Do not edit by hand.",
        "",
        "Every `.dm` file in the original `code/` folder, and the files in this repository it went to.",
        "",
        "- **ported**: one of our files implements types defined in it (its own class, reagent effect or extra type) or cites the file.",
        "- **typetree only**: its types exist in `server/data/types` with their vars (they can be spawned, mapped and examined), but nothing gives them behaviour beyond their parent type.",
        "- **not ported**: no types and nothing of ours refers to it (procs, helpers, defines, UI and subsystems that were rewritten or skipped).",
        "",
        f"Totals: {counts['ported']} ported, {counts['typetree only']} typetree only, {counts['not ported']} not ported, {total} files.",
        "",
    ]
    for folder in sorted(rows):
        lines += [f"## {folder}", "", "| Original file | Status | Types | Our files |", "|---|---|---|---|"]
        for name, status, ours, n in rows[folder]:
            link = ", ".join(f"[{o.split('/', 1)[1] if o.startswith('server/') else o}](../{o})" for o in ours) or "-"
            lines.append(f"| {name} | {status} | {n} | {link} |")
        lines.append("")
    open(out_md, "w").write("\n".join(lines))
    print(f"wrote {out_md}: {dict(counts)}")


if __name__ == "__main__":
    main()
