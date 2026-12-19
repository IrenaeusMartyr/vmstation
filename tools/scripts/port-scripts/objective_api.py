#!/usr/bin/env python3
"""Moves objective code onto the API ported from gamemodes/objective.dm.

The first objective port used `explanation` and `check()`. The original's names are `explanation_text` and
`check_completion()`, which the port now spells `explanationText` and `checkCompletion()`. This script:

  * finds every class that derives from Objective (directly or through another objective class),
  * renames the `check()` method and the `explanation` field inside those classes,
  * renames `.explanation` reads and `.check()` calls on objectives everywhere else.

Constructor changes (objectives now take a mind, not an antagonist datum) are done by hand.

Usage: objective_api.py <server/src> [<server/test> ...]
"""
import re
import sys
from pathlib import Path

CLASS_RE = re.compile(r"^(?P<indent>\s*)(?:export\s+)?(?:abstract\s+)?class\s+(?P<name>\w+)\s+extends\s+(?P<base>\w+)\b[^{]*\{", re.M)


def class_bodies(text: str):
    """Yields (name, base, start, end) for each class, where start/end delimit the body between its braces."""
    for m in CLASS_RE.finditer(text):
        depth = 0
        i = m.end() - 1
        while i < len(text):
            if text[i] == "{":
                depth += 1
            elif text[i] == "}":
                depth -= 1
                if depth == 0:
                    break
            i += 1
        yield m.group("name"), m.group("base"), m.end(), i


def objective_classes(files: dict) -> set:
    """Every class name that derives from Objective, found by repeating until nothing new turns up."""
    known = {"Objective"}
    changed = True
    while changed:
        changed = False
        for text in files.values():
            for name, base, _, _ in class_bodies(text):
                if base in known and name not in known:
                    known.add(name)
                    changed = True
    return known


def rewrite_body(body: str) -> str:
    # The completion check
    body = re.sub(r"^([ \t]*)(?:override[ \t]+)?check\(\)([ \t]*:[ \t]*boolean)?[ \t]*\{", r"\1override checkCompletion(): boolean {", body, flags=re.M)
    # A bare field declaration: the base class declares it now
    body = re.sub(r"^[ \t]*explanation[ \t]*:[ \t]*string[ \t]*;[ \t]*\n", "", body, flags=re.M)
    # A field initializer
    body = re.sub(r"^([ \t]*)(?:override[ \t]+)?explanation[ \t]*(?::[ \t]*string[ \t]*)?=", r"\1override explanationText =", body, flags=re.M)
    return body


def rewrite(text: str, objective_names: set) -> str:
    out = []
    last = 0
    for name, _base, start, end in class_bodies(text):
        if name not in objective_names or name == "Objective":
            continue
        out.append(text[last:start])
        out.append(rewrite_body(text[start:end]))
        last = end
    out.append(text[last:])
    text = "".join(out)
    text = re.sub(r"\.explanation\b(?!Text)", ".explanationText", text)
    text = re.sub(r"\b(o|O|objective|obj)\.check\(\)", r"\1.checkCompletion()", text)
    return text


def main(roots):
    files = {}
    for root in roots:
        for path in Path(root).rglob("*.ts"):
            files[path] = path.read_text()
    names = objective_classes(files)
    for path, text in files.items():
        new = rewrite(text, names)
        if new != text:
            path.write_text(new)
            print(f"rewrote {path}")


if __name__ == "__main__":
    main(sys.argv[1:] or ["server/src", "server/test"])
