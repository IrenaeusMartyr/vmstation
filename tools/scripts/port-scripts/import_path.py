#!/usr/bin/env python3
"""Finds the shortest chain of runtime (non type-only) imports from one server module to another.

Usage: import_path.py <src-root> <from.ts> <to.ts>
Paths are relative to src-root. Useful for tracking down the module cycle behind a
"Cannot access 'X' before initialization" error at boot.
"""
import os
import re
import sys
from collections import deque

IMPORT_RE = re.compile(r'^import\s+(?!type\b)(?:[^"\']*?\sfrom\s+)?["\'](\.[^"\']+)["\'];?', re.M)
EXPORT_FROM_RE = re.compile(r'^export\s+(?!type\b)[^"\']*?\sfrom\s+["\'](\.[^"\']+)["\'];?', re.M)


def resolve(base_dir: str, spec: str) -> str | None:
    target = os.path.normpath(os.path.join(base_dir, spec))
    for candidate in (target + ".ts", os.path.join(target, "index.ts"), target):
        if os.path.isfile(candidate):
            return candidate
    return None


def runtime_imports(path: str) -> list[str]:
    with open(path, encoding="utf8") as f:
        text = f.read()
    out = []
    for match in list(IMPORT_RE.finditer(text)) + list(EXPORT_FROM_RE.finditer(text)):
        # An import whose every binding is type-only still loads nothing at runtime
        clause = match.group(0)
        names = re.search(r"\{([^}]*)\}", clause)
        if names and "* as" not in clause and not re.match(r"import\s+\w+\s*,", clause):
            bindings = [b.strip() for b in names.group(1).split(",") if b.strip()]
            if bindings and all(b.startswith("type ") for b in bindings):
                continue
        resolved = resolve(os.path.dirname(path), match.group(1))
        if resolved:
            out.append(resolved)
    return out


def main() -> None:
    root, start, goal = sys.argv[1], sys.argv[2], sys.argv[3]
    start = os.path.normpath(os.path.join(root, start))
    goal = os.path.normpath(os.path.join(root, goal))
    previous = {start: None}
    queue = deque([start])
    while queue:
        node = queue.popleft()
        if node == goal:
            chain = []
            while node:
                chain.append(os.path.relpath(node, root))
                node = previous[node]
            print(" -> ".join(reversed(chain)))
            return
        for nxt in runtime_imports(node):
            if nxt not in previous:
                previous[nxt] = node
                queue.append(nxt)
    print("no runtime import path")


if __name__ == "__main__":
    main()
