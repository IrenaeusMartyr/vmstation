#!/usr/bin/env python3
"""
dm2types.py - rips every type definition and its var defaults out of the DM codebase
and spits out a json "typetree". this is the DATA half of the port. the BEHAVIOUR half
(procs) gets hand-ported into typescript classes in server/src/game/**.

we dont port procs with this script. procs need a human (or a very patient robot) to
rewrite them nicely. vars tho? vars are just data. data is easy. data is our friend.

output: <out_dir>/<top>/<group>.json, one level below the top-level type, for example
        datum/reagent.json, obj/item/clothing.json, mob/living.json. a type with nothing below the
        bucket level (like /obj/item itself) goes in that folder's index.json
each entry:
  "/obj/item/toy/waterballoon": {
    "parent": "/obj/item/toy",
    "vars": { "name": "water balloon", "iconState": "waterballoon-e", ... }
  }
vars the script couldnt resolve (proc calls, fancy expressions) show up as {"$raw": "..."}
so whoever is hand wiring knows what the original said.

usage: dm2types.py <original_repo_root> <out_dir>
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dmvalue import camel, parse_value, Unresolved  # noqa: E402
import timevars  # noqa: E402

# the built in types that don't declare their parents in code
BUILTIN_PARENTS = {
    "/datum": None,
    "/atom": "/datum",
    "/atom/movable": "/atom",
    "/obj": "/atom/movable",
    "/mob": "/atom/movable",
    "/turf": "/atom",
    "/area": "/atom",
    "/image": "/datum",
    "/client": None,
    "/world": None,
    "/list": None,
    "/savefile": None,
    "/sound": None,
    "/icon": None,
    "/matrix": None,
    "/regex": None,
    "/database": None,
    "/mutable_appearance": "/image",
}
SHORT_ROOTS = {"/obj", "/mob", "/turf", "/area"}  # these live under /atom in reality

# stuff BYOND defines internally so its never in the code. without these half the layers don't resolve
BYOND_DEFINES = {
    "NORTH": 1, "SOUTH": 2, "EAST": 4, "WEST": 8, "NORTHEAST": 5, "NORTHWEST": 9,
    "SOUTHEAST": 6, "SOUTHWEST": 10, "UP": 16, "DOWN": 32,
    "TURF_LAYER": 2, "OBJ_LAYER": 3, "MOB_LAYER": 4, "FLY_LAYER": 5, "BYOND_AREA_LAYER": 1,
    "FLOAT_LAYER": -1, "FLOAT_PLANE": -32767, "INFINITY": 1e31,
    "BLIND": 1, "SEE_MOBS": 4, "SEE_OBJS": 8, "SEE_TURFS": 16, "SEE_SELF": 32, "SEE_INFRA": 64, "SEE_PIXELS": 256,
    "SEE_THRU": 512, "SEE_BLACKNESS": 1024,
    "LONG_GLIDE": 1, "RESET_COLOR": 2, "RESET_ALPHA": 4, "RESET_TRANSFORM": 8, "NO_CLIENT_COLOR": 16,
    "KEEP_TOGETHER": 32, "KEEP_APART": 64, "PLANE_MASTER": 128, "TILE_BOUND": 256, "PIXEL_SCALE": 512,
    "PASS_MOUSE": 1024, "TILE_MOVER": 2048,
    "BLEND_DEFAULT": 0, "BLEND_OVERLAY": 1, "BLEND_ADD": 2, "BLEND_SUBTRACT": 3, "BLEND_MULTIPLY": 4,
    "MOUSE_INACTIVE_POINTER": 0, "MOUSE_ACTIVE_POINTER": 1, "MOUSE_DRAG_POINTER": 3, "MOUSE_DROP_POINTER": 4,
    "MOUSE_ARROW_POINTER": 5, "MOUSE_CROSSED_POINTER": 6, "MOUSE_HAND_POINTER": 7,
    "MOUSE_OPACITY_TRANSPARENT": 0, "MOUSE_OPACITY_ICON": 1, "MOUSE_OPACITY_OPAQUE": 2,
}

# default vars of BYOND's builtin types (the stuff the ref says /atom has before tg touches it)
BYOND_TYPE_DEFAULTS = {
    "/atom": {"name": "", "desc": None, "icon": None, "iconState": "", "dir": 2, "layer": 2, "plane": 0,
              "density": False, "opacity": False, "invisibility": 0, "luminosity": 0,
              "pixelX": 0, "pixelY": 0, "alpha": 255, "color": None, "mouseOpacity": 1},
    "/atom/movable": {"layer": 3, "animateMovement": 1},
    "/obj": {"layer": 3},
    "/mob": {"layer": 4, "density": True},
    "/turf": {"layer": 2},
    "/area": {"layer": 1, "mouseOpacity": 0},
}

SKIP_VARS = {"tag", "vars", "type", "parent_type_"}


def normalize_path(p):
    p = "/" + p.strip("/")
    # /atom/movable/obj -> /obj etc so map paths line up
    for root in SHORT_ROOTS:
        long = "/atom/movable" + root if root in ("/obj", "/mob") else "/atom" + root
        if p == long or p.startswith(long + "/"):
            p = root + p[len(long):]
    p = re.sub(r"/(var|static|global|tmp|const|proc|verb)(?=/|$)", lambda m: "/" + m.group(1), p)
    return p


def strip_comments(text):
    """removes // and /* */ comments without eating strings. dm comments nest btw"""
    out = []
    i, n = 0, len(text)
    quote = None
    embeds = []  # nested [expression] / "string" levels inside a double-quoted string
    braced = False  # inside {" "} multiline strings
    depth = 0
    while i < n:
        c = text[i]
        if depth:
            if text.startswith("/*", i):
                depth += 1
                i += 2
            elif text.startswith("*/", i):
                depth -= 1
                i += 2
            else:
                if c == "\n":
                    out.append("\n")
                i += 1
            continue
        if braced:
            if text.startswith('"}', i):
                braced = False
                out.append('"}')
                i += 2
                continue
            out.append(c)
            i += 1
            continue
        if quote:
            out.append(c)
            if c == "\\" and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if c == "\n":
                quote = None
                embeds = []
            elif embeds and embeds[-1] == "e":
                # inside a [expression] embedded in a "string": quotes there open nested strings
                if c == "]":
                    embeds.pop()
                elif c == '"':
                    embeds.append("s")
            elif c == "[" and quote == '"':
                embeds.append("e")
            elif c == quote:
                if embeds:
                    embeds.pop()
                else:
                    quote = None
            i += 1
            continue
        if text.startswith('{"', i):
            braced = True
            out.append('{"')
            i += 2
            continue
        if c in "\"'":
            quote = c
            out.append(c)
            i += 1
            continue
        if text.startswith("//", i):
            while i < n and text[i] != "\n":
                i += 1
            continue
        if text.startswith("/*", i):
            depth = 1
            i += 2
            continue
        out.append(c)
        i += 1
    return "".join(out)


def logical_lines(text):
    """joins backslash continuations and {" "} multiline strings into single lines"""
    lines = text.split("\n")
    out = []
    buf = None
    for line in lines:
        if buf is not None:
            buf += "\n" + line
            if '"}' in line:
                out.append(buf)
                buf = None
            continue
        if '{"' in line and '"}' not in line.split('{"', 1)[1]:
            buf = line
            continue
        out.append(line)
    if buf:
        out.append(buf)
    # second pass for trailing-backslash continuation
    joined = []
    acc = ""
    for line in out:
        # DM drops the backslash, the line break and the next line's indentation
        part = line.lstrip() if acc else line
        if line.rstrip().endswith("\\") and not line.rstrip().endswith("\\\\"):
            acc += part.rstrip()[:-1]
            continue
        joined.append(acc + part)
        acc = ""
    # third pass: open brackets keep the line going. list(\n a = 1,\n b = 2) is one line
    final = []
    acc = None
    depth = 0
    for line in joined:
        bare = re.sub(r'"(\\.|[^"\\])*"|\'[^\']*\'', "", line)
        d = bare.count("(") + bare.count("[") - bare.count(")") - bare.count("]")
        if acc is None:
            if d > 0:
                acc, depth = line, d
            else:
                final.append(line)
        else:
            acc += " " + line.strip()
            depth += d
            if depth <= 0:
                final.append(acc)
                acc = None
        if acc is not None and len(acc) > 20000:  # runaway, bail
            final.append(acc)
            acc = None
    if acc:
        final.append(acc)
    return final


def indent_of(line):
    n = 0
    for c in line:
        if c == "\t":
            n += 1
        elif c == " ":
            n += 0.25  # some people use spaces. heathens. 4 spaces ~ 1 tab
        else:
            break
    return n


def collect_files(root):
    dme = os.path.join(root, "tgstation.dme")
    files = []
    with open(dme, encoding="utf-8", errors="replace") as f:
        for line in f:
            m = re.match(r'#include "(.+\.dm)"', line.strip())
            if m:
                files.append(os.path.join(root, m.group(1).replace("\\", "/")))
    return files


def parse_defines(files):
    defines = dict(BYOND_DEFINES)
    raw = {}
    for fp in files:
        try:
            text = open(fp, encoding="utf-8", errors="replace").read()
        except FileNotFoundError:
            continue
        text = strip_comments(text)
        for line in logical_lines(text):
            m = re.match(r"\s*#define\s+([A-Za-z_]\w*)\s+(.+)$", line)
            if m and "(" not in m.group(1):
                raw[m.group(1)] = m.group(2).strip()
            m2 = re.match(r"\s*#undef\s+([A-Za-z_]\w*)", line)
    # resolve in a few passes since defines reference other defines
    for _ in range(6):
        for k, v in raw.items():
            if k in defines:
                continue
            try:
                defines[k] = parse_value(v, defines)
            except Unresolved:
                pass
            except Exception:
                pass
    return defines


def parse_types(files, defines):
    types = {}

    def ensure(path):
        if path not in types:
            types[path] = {"vars": {}}
        return types[path]

    for fp in files:
        try:
            text = open(fp, encoding="utf-8", errors="replace").read()
        except FileNotFoundError:
            print("  warning: missing include", fp)
            continue
        text = strip_comments(text)
        stack = []  # (indent, path)
        skip_indent = None  # when inside a proc body, skip deeper lines
        for line in logical_lines(text):
            if not line.strip():
                continue
            if line.lstrip().startswith("#"):
                continue
            ind = indent_of(line)
            if skip_indent is not None:
                if ind > skip_indent:
                    continue
                skip_indent = None
            while stack and stack[-1][0] >= ind:
                stack.pop()
            content = line.strip()
            base = stack[-1][1] if stack else ""

            # proc/verb definitions: anything with a ( in the path part before any =
            head = content.split("=", 1)[0]
            if "(" in head:
                # a proc defined on a type still declares that type (lots of original types only exist through
                # their procs, like /obj/item/storage/box/survival/PopulateContents())
                sig = head.split("(", 1)[0].strip()
                full = sig if sig.startswith("/") else (base + "/" + sig if base else "/" + sig)
                owner = normalize_path(full).rsplit("/", 1)[0]
                owner = re.sub(r"/(proc|verb)$", "", owner)
                if owner.startswith("/") and owner not in ("", "/proc", "/verb") and not owner.startswith(("/proc/", "/verb/")):
                    ensure(owner)
                skip_indent = ind
                continue
            if content.startswith(("proc/", "verb/", "/proc/", "/verb/")) or content in ("proc", "verb"):
                skip_indent = ind
                continue

            m = re.match(r"^(/?[\w/]+?)\s*=\s*(.+)$", content, re.S)
            if m:
                name, value = m.group(1), m.group(2)
                full = (base + "/" + name.lstrip("/")) if not name.startswith("/") else name
                full = normalize_path(full)
                # var assignment: type/var/name = x  or  type/name = x
                parts = full.rsplit("/", 1)
                owner, var = parts[0], parts[1]
                owner = re.sub(r"(/(var|static|global|tmp|const))+(/[\w]+)*$", "", owner) if "/var" in owner else owner
                if "/var" in full:
                    owner = full.split("/var")[0]
                    var = full.rsplit("/", 1)[1]
                    if "/static" in full or "/global" in full or "/const" in full:
                        continue  # statics are shared state, not per-instance defaults
                if not owner or owner == "/":
                    continue  # global var, not a type thing
                if var in SKIP_VARS:
                    continue
                t = ensure(owner)
                if var == "parent_type":
                    try:
                        pv = parse_value(value, defines)
                        if isinstance(pv, dict):
                            t["parent"] = normalize_path(pv["$type"])
                    except Unresolved:
                        pass
                    continue
                try:
                    val = parse_value(value, defines)
                except Unresolved:
                    val = {"$raw": value.strip()[:4000]}
                except Exception:
                    val = {"$raw": value.strip()[:4000]}
                t["vars"][camel(var)] = val
                continue

            # bare declarations like  var/list/stuff  or  var/thing  (no default)
            if re.match(r"^(var/)?[\w/]+$", content) and ("var/" in content or content == "var"):
                if content == "var":
                    stack.append((ind, base + "/var"))
                continue
            # type block header
            if re.match(r"^/?[\w/]+$", content):
                full = content if content.startswith("/") else base + "/" + content
                full = normalize_path(full)
                if base.endswith("/var") or "/var/" in full or full.endswith("/var"):
                    # inside a var block, bare names are declarations
                    if not full.endswith("/var"):
                        continue
                stack.append((ind, full))
                if "/var" not in full:
                    ensure(full)
                continue
    for path, defaults in BYOND_TYPE_DEFAULTS.items():
        t = ensure(path)
        t["vars"] = {**defaults, **t["vars"]}
    # fill in parents
    for path, t in types.items():
        if "parent" in t:
            continue
        if path in BUILTIN_PARENTS:
            t["parent"] = BUILTIN_PARENTS[path]
        else:
            t["parent"] = path.rsplit("/", 1)[0] or None
            if t["parent"] in ("",):
                t["parent"] = "/datum"
    # make sure all parents exist
    for path in list(types):
        p = types[path].get("parent")
        while p and p not in types:
            types[p] = {"vars": {}, "parent": BUILTIN_PARENTS.get(p, p.rsplit("/", 1)[0] or None)}
            p = types[p]["parent"]
    return types


ATOM_TOPS = ("obj", "mob", "turf", "area", "atom")
OBJ_GROUPS = ("item", "machinery", "structure", "effect")


def bucket_file(path):
    """relative json file a type is stored in"""
    seg = [x for x in path.split("/") if x]
    if not seg:
        return "datum/index.json"
    top = seg[0]
    if top not in ATOM_TOPS:
        # datums and the odd non-atom builtin (/client, /image, ...)
        if top == "datum":
            return "datum/%s.json" % (seg[1] if len(seg) > 1 else "index")
        return "datum/%s.json" % top
    if top == "obj" and len(seg) > 1 and seg[1] in OBJ_GROUPS:
        return "obj/%s/%s.json" % (seg[1], seg[2] if len(seg) > 2 else "index")
    return "%s/%s.json" % (top, seg[1] if len(seg) > 1 else "index")


def write_buckets(types, out):
    """write every type into its bucket file, replacing any old layout"""
    buckets = {}
    for path in sorted(types):
        buckets.setdefault(bucket_file(path), {})[path] = types[path]
    for root, dirs, files in os.walk(out, topdown=False):
        for f in files:
            if f.endswith(".json") and not f.startswith("_"):
                os.remove(os.path.join(root, f))
        for d in dirs:
            try:
                os.rmdir(os.path.join(root, d))
            except OSError:
                pass
    for rel, entries in buckets.items():
        fp = os.path.join(out, rel)
        os.makedirs(os.path.dirname(fp), exist_ok=True)
        with open(fp, "w") as f:
            json.dump(entries, f, indent=1, ensure_ascii=False, sort_keys=False)
            f.write("\n")
    return len(buckets)


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    root, out = sys.argv[1], sys.argv[2]
    files = collect_files(root)
    # /vm/station's own types, written in DM so they land in the same generated files
    extra = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vm_dm")
    if os.path.isdir(extra):
        files += sorted(os.path.join(extra, f) for f in os.listdir(extra) if f.endswith(".dm"))
    defines = parse_defines(files)
    types = parse_types(files, defines)
    # The port keeps times in milliseconds, DM in deciseconds
    converted = timevars.convert(types)
    os.makedirs(out, exist_ok=True)
    write_buckets(types, out)
    # defines are handy for hand-porting too
    with open(os.path.join(out, "_defines.json"), "w") as f:
        # As the original has them: its times in deciseconds
        json.dump({k: v for k, v in sorted(defines.items()) if not isinstance(v, dict)}, f, indent=1)
    raw = sum(1 for t in types.values() for v in t["vars"].values() if isinstance(v, dict) and "$raw" in v)
    total = sum(len(t["vars"]) for t in types.values())
    print("parsed %d files, %d defines, %d types, %d vars (%d unresolved, %d times in ms)" % (len(files), len(defines), len(types), total, raw, converted))


if __name__ == "__main__":
    main()
