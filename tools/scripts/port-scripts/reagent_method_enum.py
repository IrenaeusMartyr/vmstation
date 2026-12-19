#!/usr/bin/env python3
"""Replace the old reagent method constants (TOUCH, INGEST, VAPOR, PATCH, INJECT) imported from reagents/holder with
the ReagentMethod enum from reagents/reagent, fixing each file's imports.

Usage: python3 reagent_method_enum.py <server/src> [<server/test>]
"""
import os
import re
import sys

CONSTS = {"TOUCH": "Touch", "INGEST": "Ingest", "VAPOR": "Vapor", "PATCH": "Patch", "INJECT": "Inject"}
IMPORT_RE = re.compile(r'import \{([^}]*)\} from "((?:\.\./|\./)+(?:game/)?reagents/holder)";')


def reagent_module(holder_spec: str) -> str:
    return holder_spec[: -len("holder")] + "reagent"


def fix(path: str) -> bool:
    src = open(path).read()
    m = IMPORT_RE.search(src)
    if not m:
        return False
    names = [n.strip() for n in m.group(1).split(",") if n.strip()]
    used = [n for n in names if n in CONSTS]
    if not used:
        return False
    rest = [n for n in names if n not in CONSTS]
    new_import = f'import {{ {", ".join(rest)} }} from "{m.group(2)}";\n' if rest else ""
    new_import += f'import {{ ReagentMethod }} from "{reagent_module(m.group(2))}";'
    src = src[: m.start()] + new_import + src[m.end():]
    for old, new in CONSTS.items():
        if old in used:
            src = re.sub(rf"(?<![\w.]){old}(?!\w)", f"ReagentMethod.{new}", src)
    # The import line itself was rewritten above, so no import contains a bare constant any more
    open(path, "w").write(src)
    return True


def main() -> None:
    changed = 0
    for root in sys.argv[1:]:
        for dirpath, _, files in os.walk(root):
            for f in files:
                if f.endswith(".ts") and fix(os.path.join(dirpath, f)):
                    changed += 1
    print(f"{changed} files updated")


if __name__ == "__main__":
    main()
