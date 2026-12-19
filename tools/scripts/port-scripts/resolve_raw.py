"""
resolve_raw.py - parses the typetree values dm2types.py once gave up on ({"$raw": "..."}) again, in place, with
dmvalue.py as it is now. Prints what it resolved. Run from the repository's root
"""
import glob
import json
import sys

from dmvalue import Unresolved, parse_value

DEFINES = {"MINERAL_MATERIAL_AMOUNT": 2000, "ABOVE_MOB_LAYER": 4.1}


def main(write):
    for path in sorted(glob.glob("server/data/types/**/*.json", recursive=True)):
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        changed = False
        for type_path, entry in data.items():
            if not isinstance(entry, dict):
                continue
            for var, value in (entry.get("vars") or {}).items():
                if not isinstance(value, dict) or "$raw" not in value:
                    continue
                try:
                    resolved = parse_value(value["$raw"], DEFINES)
                except (Unresolved, TypeError, KeyError):
                    continue
                if var == "color" and isinstance(resolved, list):
                    continue  # a colour matrix, which no atom here can wear
                entry["vars"][var] = resolved
                changed = True
                print(type_path, var, json.dumps(resolved)[:140])
        if changed and write:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=1, ensure_ascii=False)
                f.write("\n")


if __name__ == "__main__":
    main("--write" in sys.argv)
