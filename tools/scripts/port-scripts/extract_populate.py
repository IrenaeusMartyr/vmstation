#!/usr/bin/env python3
"""Pull every PopulateContents() proc out of the original DM code into a little JSON program the server can run.

The original filled lockers, boxes, medkits, belts and toolboxes in code, so the typetree never saw any of it.
We understand the common shapes (new /x(src), loops, prob()/else, switch(rand/pickweight/pick), pick() vars,
items_inside lists + generate_items_inside, ..() and qdel(src)) and skip the rest with a note.

usage: extract_populate.py <original code dir> <out json>
"""
import json
import os
import re
import sys

HEADER = re.compile(r"^(/[\w/]+)/PopulateContents\(\)")
PATH = r"/[\w/]+"
CONSTS = {"MAXCOIL": 30}
# vars the port calls something else
VARS = {"id": "mapId"}


def strip_comment(line):
    out, q = [], None
    i = 0
    while i < len(line):
        c = line[i]
        if q:
            out.append(c)
            if c == "\\" and i + 1 < len(line):
                out.append(line[i + 1])
                i += 2
                continue
            if c == q:
                q = None
        elif c in "\"'":
            q = c
            out.append(c)
        elif line.startswith("//", i):
            break
        else:
            out.append(c)
        i += 1
    return "".join(out).rstrip()


def indent_of(line):
    n = 0
    for c in line:
        if c == "\t":
            n += 1
        elif c == " ":
            n += 0.25
        else:
            break
    return n


def proc_bodies(text):
    """yield (type, [body lines]) for every PopulateContents in a file"""
    lines = text.split("\n")
    i = 0
    while i < len(lines):
        m = HEADER.match(lines[i])
        if not m:
            i += 1
            continue
        body = []
        i += 1
        while i < len(lines):
            l = lines[i]
            if l.strip() and not l[0].isspace():
                break
            body.append(l)
            i += 1
        yield m.group(1), body


def join_continuations(lines):
    """glue multi-line list(...) literals back into one line"""
    out, buf, depth = [], None, 0
    for raw in lines:
        l = strip_comment(raw)
        if not l.strip():
            continue
        if buf is not None:
            buf += " " + l.strip()
            depth += l.count("(") - l.count(")")
            if depth <= 0:
                out.append(buf)
                buf = None
            continue
        d = l.count("(") - l.count(")")
        if d > 0:
            buf, depth = l, d
            continue
        out.append(l)
    if buf is not None:
        out.append(buf)
    return out


class Parser:
    def __init__(self, lines, where):
        self.lines = lines
        self.i = 0
        self.vars = {}
        self.where = where
        self.skipped = []
        # the things a variable names, and the rolls already made
        self.named = set()
        self.rolled = set()

    def block(self, min_indent):
        ops = []
        while self.i < len(self.lines):
            line = self.lines[self.i]
            if indent_of(line) < min_indent:
                break
            self.i += 1
            ops.extend(self.stmt(line.strip(), indent_of(line)))
        return ops

    def body_after(self, rest, ind):
        """inline statement after a header, or the indented block below it"""
        rest = rest.strip()
        if rest:
            return self.stmt(rest, ind)
        return self.block(ind + 0.5)

    def parse_list(self, s):
        """list(/a = 2, /b, "x" = 3) -> [(key, weight)]"""
        m = re.match(r"\s*list\((.*)\)\s*$", s)
        inner = m.group(1) if m else s
        items = []
        for part in split_top(inner):
            part = part.strip()
            if not part:
                continue
            kv = re.match(r'^(' + PATH + r'|"[^"]*")\s*=\s*([\d.]+)$', part)
            if kv:
                items.append((kv.group(1).strip('"'), float(kv.group(2))))
            elif re.match(r"^" + PATH + r"$", part) or re.match(r'^"[^"]*"$', part):
                items.append((part.strip('"'), 1))
        return items

    def stmt(self, s, ind):
        if s in ("..()", ". = ..()"):
            return [{"op": "parent"}]
        if s == "return" or s.startswith("return "):
            return [{"op": "return"}]
        if s == "qdel(src)":
            return [{"op": "delete"}]
        # a colour for what follows, or an id shared by several things
        m = re.match(r'^var/(\w+)\s*=\s*pick\(("[^()]*")\)$', s)
        if m:
            self.vars[m.group(1)] = "let"
            return [{"op": "let", "var": m.group(1), "pick": [p for p, _ in self.parse_list(m.group(2))]}]
        m = re.match(r"^(\w+)\.(\w+)\s*=\s*(\w+)$", s)
        if m and m.group(1) in self.named and isinstance(self.vars.get(m.group(3)), tuple):
            lo, hi = self.vars[m.group(3)][1:]
            var = {"op": "assign", "of": m.group(1), "var": VARS.get(m.group(2), m.group(2)), "from": m.group(3)}
            if m.group(3) in self.rolled:
                return [var]
            self.rolled.add(m.group(3))
            return [{"op": "let", "var": m.group(3), "rand": [lo, hi]}, var]
        # new /path(src) / new /path(src, 5, "red", FALSE) / new path_var(src) / var/obj/x/name = new(src) / new /path(name)
        m = re.match(r"^(?:var((?:/\w+)+)/(\w+)\s*=\s*)?new\s*(" + PATH + r"|\w+)?\s*\(\s*(\w+(?:\.loc)?)?\s*((?:,.*)?)\)\s*;?$", s)
        if m and (m.group(1) or m.group(3)):
            declared, name, what, where, args = m.groups()
            op = {"op": "new"}
            if not what:
                op["path"] = declared
            elif what.startswith("/"):
                op["path"] = what
            elif isinstance(self.vars.get(what), list):
                op = {"op": "newpick", "paths": self.vars[what]}
            elif isinstance(self.vars.get(what), str) and self.vars[what].startswith("/"):
                op = {"op": "newpick", "subtypesOf": self.vars[what]}
            elif declared and what.endswith("_path"):
                head, *rest = what.split("_")
                op = {"op": "newvar", "var": head + "".join(w.capitalize() for w in rest)}
            else:
                self.skipped.append(s)
                return []
            if where in self.named:
                op["in"] = where
            if name:
                self.named.add(name)
                op["as"] = name
            for arg in [a.strip() for a in split_top(args)[1:]]:
                colours = re.match(r'^(?:pick\()?("[^()]*")\)?$', arg)
                if arg.isdigit() or arg in CONSTS:
                    op["amount"] = int(arg) if arg.isdigit() else CONSTS[arg]
                elif arg == "FALSE":
                    op["merge"] = False
                elif op.get("path", "").endswith("cable_coil") and colours:
                    op["color"] = [p for p, _ in self.parse_list(colours.group(1))]
                elif op.get("path", "").endswith("cable_coil") and self.vars.get(arg) == "let":
                    op["color"] = arg
            return [op]
        m = re.match(r"^new\s+pick\((.*)\)\s*\(\s*src\s*\)$", s)
        if m:
            return [{"op": "newpick", "paths": [p for p, _ in self.parse_list(m.group(1))]}]
        # if(empty) return: the original "empty" subtypes
        m = re.match(r"^if\s*\(\s*(!?)\s*empty\s*\)(.*)$", s)
        if m:
            body = self.body_after(m.group(2), ind)
            return [{"op": "ifvar", "var": "empty", "not": bool(m.group(1)), "then": body}]
        # survival boxes: plasmamen get a tank of plasma
        m = re.match(r"^if\s*\(\s*!isplasmaman\(loc\)\s*\)(.*)$", s)
        if m:
            then, els = self.body_after(m.group(1), ind), []
            if self.i < len(self.lines) and indent_of(self.lines[self.i]) == ind and self.lines[self.i].strip().startswith("else"):
                rest = self.lines[self.i].strip()[4:]
                self.i += 1
                els = self.body_after(rest, ind)
            return [{"op": "ifplasmaman", "then": els, "else": then}]
        # var/loot = rand(1, N) for a later switch(loot)
        m = re.match(r"^var/(\w+)\s*=\s*rand\(\s*(\d+)\s*,\s*(\d+)\s*\)$", s)
        if m:
            self.vars[m.group(1)] = ("rand", int(m.group(2)), int(m.group(3)))
            return []
        # storage fill: as many as fit
        m = re.match(r"^SEND_SIGNAL\(src,\s*COMSIG_TRY_STORAGE_FILL_TYPE,\s*(" + PATH + r")\)$", s)
        if m:
            return [{"op": "fill", "path": m.group(1)}]
        m = re.match(r"^for\s*\(\s*var/\w+\s*=\s*(\d+)\s*(?:to|,\s*\w+\s*<)\s*STR\.max_items\s*(?:-\s*(\d+))?[^)]*\)(.*)$", s)
        if m:
            body = self.body_after(m.group(3), ind)
            return [{"op": "repeat", "count": "slots", "minus": int(m.group(2) or 0), "body": body}]
        # var/x = pick(subtypesof(/a))
        m = re.match(r"^var/(?:[\w/]+/)?(\w+)\s*=\s*pick\(subtypesof\((" + PATH + r")\)\)$", s)
        if m:
            self.vars[m.group(1)] = m.group(2)
            return []
        # var/x = pick(/a, /b) or pick(list(...))
        m = re.match(r"^var/(?:[\w/]+/)?(\w+)\s*=\s*pick\((.*)\)$", s)
        if m:
            self.vars[m.group(1)] = [p for p, _ in self.parse_list(m.group(2)) if p.startswith("/")]
            return []
        # items_inside lists
        m = re.match(r"^var/(?:static/)?(?:list/)?(\w+)\s*=\s*(list\(.*\))$", s)
        if m:
            self.vars[m.group(1)] = {k: v for k, v in self.parse_list(m.group(2))}
            return []
        m = re.match(r"^generate_items_inside\(\s*(\w+|list\(.*\))\s*,\s*src\s*\)$", s)
        if m:
            arg = m.group(1)
            items = self.vars.get(arg) if not arg.startswith("list(") else {k: v for k, v in self.parse_list(arg)}
            if isinstance(items, dict):
                return [{"op": "items", "items": {k: int(v) for k, v in items.items()}}]
        # loops
        m = re.match(r"^for\s*\(\s*var/\w+\s*(?:in|=)\s*(\d+)\s+to\s+(\w+|rand\(\s*\d+\s*,\s*\d+\s*\))\s*\)(.*)$", s) or re.match(r"^for\s*\(\s*var/\w+\s*=\s*(\d+)\s*,\s*\w+\s*<\s*(\d+)\s*,[^)]*\)(.*)$", s)
        if m:
            start, end, rest = m.group(1), m.group(2), m.group(3)
            body = self.body_after(rest, ind)
            if end.isdigit():
                n = int(end) - int(start) + (1 if " to " in s else 0)
                return [{"op": "repeat", "count": max(0, n), "body": body}]
            r = re.match(r"rand\(\s*(\d+)\s*,\s*(\d+)\s*\)", end)
            if r:
                return [{"op": "repeat", "count": [int(r.group(1)) - int(start) + 1, int(r.group(2)) - int(start) + 1], "body": body}]
            self.skipped.append(s)
            return []
        # if(prob(x)) ... else ...
        m = re.match(r"^if\s*\(\s*prob\(\s*([\d.]+)\s*\)\s*\)(.*)$", s)
        if m:
            then = self.body_after(m.group(2), ind)
            els = []
            if self.i < len(self.lines) and indent_of(self.lines[self.i]) == ind and self.lines[self.i].strip().startswith("else"):
                rest = self.lines[self.i].strip()[4:]
                self.i += 1
                els = self.body_after(rest, ind)
            return [{"op": "prob", "p": float(m.group(1)), "then": then, "else": els}]
        # switch(rand(1,N)) / switch(pickweight(list(...))) / switch(pick(...))
        m = re.match(r"^switch\s*\((.*)\)$", s)
        if m:
            expr = m.group(1).strip()
            weights = None
            r = re.match(r"^rand\(\s*(\d+)\s*,\s*(\d+)\s*\)$", expr)
            pw = re.match(r"^pickweight\((list\(.*\))\)$", expr)
            pk = re.match(r"^pick\((.*)\)$", expr)
            rv = self.vars.get(expr)
            if isinstance(rv, tuple) and rv[0] == "rand":
                r = re.match(r"(\d+),(\d+)", f"{rv[1]},{rv[2]}")
            if r:
                weights = {str(k): 1 for k in range(int(r.group(1)), int(r.group(2)) + 1)}
            elif pw:
                weights = {k: v for k, v in self.parse_list(pw.group(1))}
            elif pk:
                weights = {k: 1 for k, _ in self.parse_list(pk.group(1))}
            cases = {}
            while self.i < len(self.lines) and indent_of(self.lines[self.i]) > ind:
                line = self.lines[self.i].strip()
                cind = indent_of(self.lines[self.i])
                self.i += 1
                cm = re.match(r'^if\s*\(([^)]*)\)(.*)$', line)
                if not cm:
                    continue
                keys = [k.strip().strip('"') for k in cm.group(1).split(",")]
                body = self.body_after(cm.group(2), cind)
                for k in keys:
                    cases[k] = body
            if weights is None:
                self.skipped.append(s)
                return []
            return [{"op": "pick", "cases": [{"w": w, "body": cases.get(k, [])} for k, w in weights.items()]}]
        # some other if(): we can't evaluate it, skip the block (and any else) quietly
        m = re.match(r"^(if|else if|else)\b(.*)$", s)
        if m:
            rest = m.group(2)
            if rest.strip().startswith("(") and not rest.strip().endswith(")"):
                return []
            if not re.search(r"\)\s*\S", rest):
                self.block(ind + 0.5)
            self.skipped.append(s)
            return []
        self.skipped.append(s)
        return []


def split_top(s):
    out, depth, cur, q = [], 0, [], None
    for c in s:
        if q:
            cur.append(c)
            if c == q:
                q = None
            continue
        if c in "\"'":
            q = c
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
        elif c == "," and depth == 0:
            out.append("".join(cur))
            cur = []
            continue
        cur.append(c)
    out.append("".join(cur))
    return out


def main():
    src, out_path = sys.argv[1], sys.argv[2]
    table, skipped = {}, 0
    for root, _, files in os.walk(src):
        for f in files:
            if not f.endswith(".dm"):
                continue
            path = os.path.join(root, f)
            text = open(path, encoding="utf-8", errors="replace").read()
            for t, body in proc_bodies(text):
                p = Parser(join_continuations(body), f"{path}:{t}")
                ops = p.block(0.5)
                if p.skipped:
                    skipped += len(p.skipped)
                table[t] = ops
    with open(out_path, "w") as fh:
        json.dump(table, fh, indent=1, sort_keys=True)
        fh.write("\n")
    print(f"{len(table)} PopulateContents procs, {skipped} statements skipped")


if __name__ == "__main__":
    main()
