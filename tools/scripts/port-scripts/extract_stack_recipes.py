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


RECIPE_ARGS = ["title", "result", "cost", "amount", "maxAmount", "time", "oneInTurf", "onFloor", "windowChecks", "placementChecks"]
NAMED_ARGS = {"title": "title", "result_type": "result", "req_amount": "cost", "res_amount": "amount", "max_res_amount": "maxAmount", "time": "time", "one_per_turf": "oneInTurf", "on_floor": "onFloor", "window_checks": "windowChecks", "placement_checks": "placementChecks"}


def parse_recipe(args):
    """/datum/stack_recipe/New(title, result_type, req_amount, res_amount, max_res_amount, time, one_per_turf, on_floor,
    window_checks, placement_checks), positionally or by name"""
    rec = {}
    pos = 0
    for a in args:
        named = re.match(r"^(\w+)\s*=\s*(.*)$", a, flags=re.S)
        if named and not a.strip().startswith('"') and named.group(1) in NAMED_ARGS:
            rec[NAMED_ARGS[named.group(1)]] = value(named.group(2))
        else:
            if pos < len(RECIPE_ARGS):
                rec[RECIPE_ARGS[pos]] = value(a)
            pos += 1
    rec["result"] = str(rec.get("result", "")).rstrip("/")
    rec.setdefault("cost", 1)
    return rec


def parse_entries(body):
    """The entries of a recipe list in order: a stack_recipe, a stack_recipe_list (a submenu with its own entries), or
    null (a separator)"""
    entries = []
    # Line continuations (a trailing backslash) are only layout
    for item in split_args(body.replace("\\\n", "\n")):
        item = item.strip().strip("\\").strip()
        if item == "null":
            entries.append(None)
            continue
        m = re.match(r"new\s*/datum/(stack_recipe_list|stack_recipe)\s*\(", item)
        if not m:
            continue
        open_at = m.end() - 1
        close_at = matching_paren(item, open_at)
        args = split_args(item[open_at + 1 : close_at])
        if m.group(1) == "stack_recipe_list":
            inner = args[1]
            entries.append({"title": value(args[0]), "recipes": parse_entries(inner[inner.index("(") + 1 : inner.rindex(")")])})
        else:
            entries.append(parse_recipe(args))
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
print(f"{len(lists)} recipe lists, {sum(len(v) for v in lists.values())} entries, {len(stacks)} stack types")
