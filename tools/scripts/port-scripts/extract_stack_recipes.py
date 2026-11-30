#!/usr/bin/env python3
"""Extract the original crafting recipes for stacks (GLOBAL_LIST_INIT(x_recipes, list(...)) of /datum/stack_recipe)
and which stack type uses which list (recipes = GLOB.x_recipes in Initialize), into server/data/vm/stack_recipes.json.

Usage: python3 extract_stack_recipes.py <path to the original repo>
"""
import json
import os
import re
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else "../../../../vmstation-original"
CODE = os.path.join(ROOT, "code")
OUT = os.path.join(os.path.dirname(__file__), "../../../server/data/vm/stack_recipes.json")


def strip_comments(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return re.sub(r"//[^\n]*", "", text)


def matching_paren(s, start):
    """Index of the parenthesis closing the one at s[start]"""
    depth = 0
    i = start
    in_str = False
    while i < len(s):
        c = s[i]
        if in_str:
            if c == "\\":
                i += 2
                continue
            if c == '"':
                in_str = False
        elif c == '"':
            in_str = True
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def split_args(s):
    """Split a DM argument list on top-level commas"""
    out, depth, cur, in_str = [], 0, "", False
    for i, c in enumerate(s):
        if in_str:
            cur += c
            if c == '"' and s[i - 1] != "\\":
                in_str = False
            continue
        if c == '"':
            in_str = True
        elif c in "([":
            depth += 1
        elif c in ")]":
            depth -= 1
        elif c == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
            continue
        cur += c
    if cur.strip():
        out.append(cur.strip())
    return out


def value(v):
    v = v.strip()
    if v.upper() == "TRUE":
        return True
    if v.upper() == "FALSE":
        return False
    if re.fullmatch(r"-?\d+(\.\d+)?", v):
        return float(v) if "." in v else int(v)
    if v.startswith('"'):
        return v.strip('"')
    return v


def parse_entries(body, group=None):
    """The entries of a recipe list: stack_recipe, stack_recipe_list (a submenu), or null"""
    entries = []
    i = 0
    pattern = re.compile(r"new\s*/datum/(stack_recipe_list|stack_recipe)\s*\(")
    while True:
        m = pattern.search(body, i)
        if not m:
            break
        open_at = m.end() - 1
        close_at = matching_paren(body, open_at)
        args = split_args(body[open_at + 1 : close_at])
        if m.group(1) == "stack_recipe_list":
            title = value(args[0])
            inner = args[1]
            inner_body = inner[inner.index("(") + 1 : inner.rindex(")")]
            entries.extend(parse_entries(inner_body, title))
        else:
            positional = [a for a in args if "=" not in a or a.strip().startswith('"')]
            named = {k.strip(): value(v) for k, v in (a.split("=", 1) for a in args if "=" in a and not a.strip().startswith('"'))}
            names = ["title", "result", "cost", "amount", "maxAmount", "time", "oneInTurf", "onFloor", "windowChecks"]
            rec = {}
            for n, a in zip(names, positional):
                rec[n] = value(a)
            for k, v in named.items():
                key = {"req_amount": "cost", "res_amount": "amount", "max_res_amount": "maxAmount", "time": "time", "one_per_turf": "oneInTurf", "on_floor": "onFloor", "window_checks": "windowChecks", "placement_checks": "placementChecks", "applies_mats": "appliesMats"}.get(k)
                if key:
                    rec[key] = v
            rec["result"] = str(rec.get("result", "")).rstrip("/")
            rec.setdefault("cost", 1)
            if group:
                rec["group"] = group
            entries.append(rec)
        i = close_at + 1
    return entries


lists = {}
stacks = {}
for dirpath, _dirs, files in os.walk(CODE):
    for f in files:
        if not f.endswith(".dm"):
            continue
        text = strip_comments(open(os.path.join(dirpath, f), encoding="utf-8", errors="replace").read())
        for m in re.finditer(r"GLOBAL_LIST_INIT\((\w+_recipes)\s*,\s*list\s*\(", text):
            name = m.group(1)
            open_at = m.end() - 1
            close_at = matching_paren(text, open_at)
            entries = parse_entries(text[open_at + 1 : close_at])
            if entries and "stack_recipe" in text[open_at:close_at]:
                lists[name] = entries
        # /obj/item/stack/foo/Initialize(...) ... recipes = GLOB.foo_recipes
        for m in re.finditer(r"^(/obj/item/stack[\w/]*)/(?:Initialize|New)\([^)]*\)\s*\n((?:[ \t]+.*\n|\s*\n)+)", text, flags=re.M):
            r = re.search(r"recipes\s*=\s*GLOB\.(\w+_recipes)\s*$", m.group(2), flags=re.M)
            if r:
                stacks[m.group(1)] = r.group(1)

stacks = {k: v for k, v in stacks.items() if v in lists}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w") as fh:
    json.dump({"lists": dict(sorted(lists.items())), "stacks": dict(sorted(stacks.items()))}, fh, indent=1)
print(f"{len(lists)} recipe lists, {sum(len(v) for v in lists.values())} recipes, {len(stacks)} stack types")
