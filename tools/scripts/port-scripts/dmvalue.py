"""
dmvalue.py - shared helpers for parsing DM literal values (the stuff after `x = `)
used by dmm2json.py and dm2types.py so they agree on what a "value" is.
"""
import re


def camel(name):
    """icon_state -> iconState. DM loves snake_case, typescript does not"""
    parts = name.split("_")
    return parts[0] + "".join(p[:1].upper() + p[1:] for p in parts[1:] if p)


def split_top(s, sep=","):
    """splits on sep but not inside quotes or brackets. dm strings can have [embedded] stuff"""
    out, depth, cur, quote = [], 0, [], None
    i = 0
    while i < len(s):
        c = s[i]
        if quote:
            cur.append(c)
            if c == "\\" and i + 1 < len(s):
                cur.append(s[i + 1])
                i += 2
                continue
            if c == quote:
                quote = None
        elif c in "\"'":
            quote = c
            cur.append(c)
        elif c in "([{":
            depth += 1
            cur.append(c)
        elif c in ")]}":
            depth -= 1
            cur.append(c)
        elif c == sep and depth == 0:
            out.append("".join(cur))
            cur = []
        else:
            cur.append(c)
        i += 1
    if cur or out:
        out.append("".join(cur))
    return out


_NUM = re.compile(r"^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$", re.I)


class Unresolved(Exception):
    pass


def unescape_dm(s):
    s = s.replace('\\"', '"').replace("\\n", "\n").replace("\\t", "\t")
    # byond text macros, we just nuke them, the browser don't need \the or \improper
    s = re.sub(r"\\(improper|proper|the|The|a|an|A|An|he|she|his|her|him|himself|herself|hers|th|s|icon|ref|roman|Roman|ordinal|red|blue|green|black|bold|italic|b|i|u|xfe|x|\s)", "", s)
    return s.replace("\\\\", "\\")


def parse_value(raw, defines=None):
    """turns a DM literal into a python/json value. raises Unresolved if its an expression we can't do"""
    v = raw.strip()
    defines = defines or {}
    if v == "" :
        raise Unresolved(v)
    if v in ("null", "NULL"):
        return None
    if v == "TRUE":
        return True
    if v == "FALSE":
        return False
    if _NUM.match(v):
        f = float(v)
        return int(f) if f.is_integer() and "." not in v and "e" not in v.lower() else f
    if v.startswith('"') and v.endswith('"') and len(v) >= 2:
        # "a" + "b": constant strings joined with +
        parts = [x.strip() for x in split_top(v, "+")]
        if len(parts) > 1 and all(len(x) >= 2 and x.startswith('"') and x.endswith('"') for x in parts):
            return "".join(unescape_dm(x[1:-1]) for x in parts)
        return unescape_dm(v[1:-1])
    if v.startswith('{"') and v.endswith('"}'):
        return unescape_dm(v[2:-2])
    if v.startswith("'") and v.endswith("'"):
        # icon or sound file ref. we keep the path, strip the extension later client side
        return v[1:-1]
    if v.startswith("/") and re.match(r"^/[\w/]+$", v):
        return {"$type": v}
    m_new = re.match(r"^new\s*(/[\w/]+)\s*(\(\s*\))?$", v)
    if m_new:
        # var/obj/item/foo = new /obj/item/foo -> "make one of these when spawned"
        return {"$new": m_new.group(1)}
    m = re.match(r"^(list|alist)\((.*)\)$", v, re.S)
    if m:
        inner = m.group(2).strip()
        if not inner:
            return []
        items = split_top(inner)
        is_assoc = any(re.match(r'^\s*("[^"]*"|[\w/]+)\s*=', it) and "==" not in it for it in items)
        if is_assoc:
            out = {}
            for it in items:
                k, sep, val = it.partition("=")
                key = parse_value(k, defines) if sep else None
                if isinstance(key, dict):
                    key = key.get("$type")
                if not sep:
                    out[str(parse_value(it, defines))] = None
                else:
                    out[str(key)] = parse_value(val, defines)
            return out
        return [parse_value(it, defines) for it in items]
    if re.match(r"^[A-Za-z_]\w*$", v) and v in defines:
        return defines[v]
    # simple arithmetic / bitflags on defines: (A|B), A*2, -A etc
    expr = v
    for name in sorted(set(re.findall(r"[A-Za-z_]\w*", v)), key=len, reverse=True):
        if name not in defines or not isinstance(defines[name], (int, float)) or isinstance(defines[name], bool):
            raise Unresolved(v)
        expr = re.sub(r"\b%s\b" % name, repr(defines[name]), expr)
    if re.match(r"^[\d\s\.\+\-\*/\|&\(\)~<>%]+$", expr):
        try:
            res = eval(expr, {"__builtins__": {}}, {})  # only digits & operators, checked above
            if isinstance(res, float) and res.is_integer() and "/" not in expr:
                res = int(res)
            return res
        except Exception:
            raise Unresolved(v)
    raise Unresolved(v)
