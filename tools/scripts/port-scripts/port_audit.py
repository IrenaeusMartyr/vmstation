#!/usr/bin/env python3
"""Measures how much of the original /vm/station DM behaviour has a TypeScript counterpart.

For every proc defined on a type in the original code/ folder, the audit looks up the
TypeScript class that the registry would use for that type (the exact registration, or the
nearest registered ancestor, exactly like engine/registry.ts) and checks whether that class
or one of its TypeScript superclasses declares a method with the same name. Names are
compared case-insensitively with underscores removed, so attack_hand matches attackHand.

A matching method name is evidence, not proof: it shows that someone wrote the proc, not that
it behaves like the original. The ledger (docs/PORT-LEDGER.md) records the hand-checked verdict.

usage: port_audit.py <original repo root> [--by-file | --by-dir] [--min-procs N]
"""
import argparse
import os
import re
from collections import defaultdict

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
TS_DIRS = ["server/src", "client/src", "shared/src"]

# Procs whose TypeScript equivalent goes by another name.
ALIASES = {
    "new": {"new", "initialize", "constructor", "init"},
    "del": {"destroy", "qdel"},
}

PROC_HEAD = re.compile(r"^([A-Za-z_][\w/]*)\s*\(")
TYPE_HEAD = re.compile(r"^/?([A-Za-z_][\w/]*)\s*$")
KEYWORDS = {"if", "else", "for", "while", "switch", "do", "return", "spawn", "var", "set", "try", "catch"}


def norm(name: str) -> str:
    return name.replace("_", "").lower()


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
    return re.sub(r"(?<!:)//.*", "", text)


def indent_of(line: str) -> int:
    n = 0
    for ch in line:
        if ch == "\t":
            n += 1
        elif ch == " ":
            n += 0.25
        else:
            break
    return int(n)


def split_proc(full: str):
    """'/obj/foo/proc/bar' -> ('/obj/foo', 'bar'); '/proc/bar' -> ('', 'bar')."""
    parts = full.strip("/").split("/")
    name = parts[-1]
    owner = parts[:-1]
    if owner and owner[-1] in ("proc", "verb"):
        owner = owner[:-1]
    return ("/" + "/".join(owner)) if owner else "", name


def parse_dm(path: str):
    """Yields (type, proc, body_lines) for every proc definition in a .dm file."""
    with open(path, encoding="utf-8", errors="replace") as fh:
        lines = strip_comments(fh.read()).split("\n")
    stack = []  # (indent, kind, path) with kind in type/proc/block/skip
    current = None  # [type, proc, lines]
    for raw in lines:
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        ind = indent_of(raw)
        text = raw.strip()
        while stack and stack[-1][0] >= ind:
            stack.pop()
        if stack and stack[-1][1] in ("proc", "skip"):
            if current is not None:
                current[2] += 1
            continue
        if current is not None:
            yield tuple(current)
            current = None
        base = stack[-1][2] if stack and stack[-1][1] in ("type", "block") else ""
        in_proc_block = bool(stack) and stack[-1][1] == "block"
        if text.startswith("var") or "=" in text.split("(")[0]:
            stack.append((ind, "skip", base))
            continue
        m = PROC_HEAD.match(text.lstrip("/"))
        if m and m.group(1).split("/")[0] not in KEYWORDS:
            full = (base + "/" + m.group(1)) if (base or ind > 0) else "/" + m.group(1)
            if in_proc_block:
                full = base + "/proc/" + m.group(1)
            owner, name = split_proc(full)
            current = [owner, name, 0]
            stack.append((ind, "proc", full))
            continue
        m = TYPE_HEAD.match(text)
        if m:
            seg = m.group(1).rstrip("/")
            if seg in ("proc", "verb"):
                stack.append((ind, "block", base))
            else:
                stack.append((ind, "type", (base + "/" + seg) if base else "/" + seg))
            continue
        stack.append((ind, "skip", base))
    if current is not None:
        yield tuple(current)


CLASS_DEF = re.compile(r"^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)(?:<[^>]*>)?(?:\s+extends\s+([\w.]+))?")
METHOD_DEF = re.compile(
    r"^\s{2}(?:(?:public|protected|private|override|static|async|readonly|abstract|get|set)\s+)*\*?([A-Za-z_$][\w$]*)\s*[<(]"
)
FUNC_DEF = re.compile(r"^(?:export\s+)?(?:async\s+)?function\s+(\w+)")
REGISTER = re.compile(r'\b(?:register\w*|define\w*)\(\s*"(/[^"]+)"\s*,\s*(?:\(\)\s*=>\s*new\s+)?([A-Z]\w*)')


def parse_ts():
    classes = {}  # name -> (file, parent, set(methods))
    registry = {}  # dm path -> class name
    functions = set()
    for d in TS_DIRS:
        for base, _, files in os.walk(os.path.join(ROOT, d)):
            for f in files:
                if not f.endswith(".ts"):
                    continue
                p = os.path.join(base, f)
                rel = os.path.relpath(p, ROOT)
                cur = None
                for line in open(p, encoding="utf-8"):
                    m = CLASS_DEF.match(line)
                    if m:
                        cur = m.group(1)
                        classes[cur] = (rel, (m.group(2) or "").split(".")[-1], set())
                        continue
                    if line.startswith("}"):
                        cur = None
                    if cur:
                        mm = METHOD_DEF.match(line)
                        if mm:
                            classes[cur][2].add(norm(mm.group(1)))
                    fm = FUNC_DEF.match(line)
                    if fm:
                        functions.add(norm(fm.group(1)))
                    for rm in REGISTER.finditer(line):
                        registry[rm.group(1)] = rm.group(2)
    return classes, registry, functions


def class_methods(classes, name):
    seen = set()
    out = set()
    while name and name in classes and name not in seen:
        seen.add(name)
        out |= classes[name][2]
        name = classes[name][1]
    return out


def by_name(classes, path):
    """Datums such as status effects and mutations are plain classes named after their type."""
    segs = [norm(x) for x in path.strip("/").split("/")]
    keys = {segs[-1]}
    if len(segs) > 1:
        keys.add(segs[-2] + segs[-1])
        keys.add(segs[-1] + segs[-2])
    keys = {k for k in keys if len(k) >= 4}
    return [c for c in classes if norm(c) in keys or any(norm(c).endswith(k) and len(k) >= 6 for k in keys)]


def resolve(registry, path):
    cur = path
    while cur:
        if cur in registry:
            return registry[cur], cur == path
        cur = cur.rsplit("/", 1)[0]
    return None, False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("original")
    ap.add_argument("--by-file", action="store_true")
    ap.add_argument("--by-dir", action="store_true")
    ap.add_argument("--min-procs", type=int, default=1)
    ap.add_argument("--min-lines", type=int, default=10)
    ap.add_argument("--missing", help="list unmatched procs for files under this prefix")
    args = ap.parse_args()

    classes, registry, functions = parse_ts()
    method_cache = {}
    code = os.path.join(args.original, "code")
    stats = defaultdict(lambda: [0, 0, 0, 0])  # procs, matched, lines, matched lines
    missing = []
    for d, _, files in os.walk(code):
        for f in sorted(files):
            if not f.endswith(".dm"):
                continue
            p = os.path.join(d, f)
            rel = os.path.relpath(p, args.original)
            for owner, proc, body in parse_dm(p):
                if owner:
                    cls, exact = resolve(registry, owner)
                    key_ = (cls, owner if not exact else "")
                    if key_ not in method_cache:
                        names = class_methods(classes, cls)
                        if not exact:
                            for c in by_name(classes, owner):
                                names = names | class_methods(classes, c)
                        method_cache[key_] = names
                    names = method_cache[key_]
                else:
                    names = functions
                wanted = ALIASES.get(norm(proc), {norm(proc)})
                ok = bool(wanted & names)
                key = rel if args.by_file else os.path.dirname(rel)
                s = stats[key]
                s[0] += 1
                s[2] += body
                if ok:
                    s[1] += 1
                    s[3] += body
                elif args.missing and rel.startswith(args.missing):
                    missing.append(f"{rel}: {owner or '(global)'}/{proc} [{body} lines]")
    if args.missing:
        by_owner = defaultdict(lambda: [0, []])
        for line in missing:
            rel, rest = line.split(": ", 1)
            owner, tail = rest.rsplit("/", 1)
            proc, size = tail.split(" [")
            n = int(size.split()[0])
            by_owner[(rel, owner)][0] += n
            by_owner[(rel, owner)][1].append(proc)
        for (rel, owner), (n, procs) in sorted(by_owner.items(), key=lambda kv: -kv[1][0]):
            if n >= args.min_lines:
                print(f"{n:5d} {rel} {owner}: {', '.join(procs)}")
        return
    print("| Original | Procs | Matched | Proc lines | Coverage by lines |")
    print("|---|---|---|---|---|")
    for key in sorted(stats):
        procs, matched, lines, mlines = stats[key]
        if procs < args.min_procs:
            continue
        pct = (100 * mlines // lines) if lines else (100 if matched == procs else 0)
        print(f"| {key} | {procs} | {matched} | {lines} | {pct}% |")


if __name__ == "__main__":
    main()
