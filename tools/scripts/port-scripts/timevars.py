"""Times in the typetree and the maps: DM keeps them in deciseconds, the port in milliseconds.

time_vars.json names, for each var that is a time, the type paths it is one for (a type at or under one of them,
unless it is at or under one of the var's "except" paths), and the list vars ("nested") whose named keys are times.
convert() multiplies those in a typetree by 100, convert_atom() in one atom of a map. A value that isn't a number
(an unresolved expression, null) is left alone.
"""
import glob
import json
import os

_HERE = os.path.dirname(os.path.abspath(__file__))
_RULES = os.path.join(_HERE, "time_vars.json")
_TYPETREE = os.path.join(_HERE, "..", "..", "..", "server", "data", "types")
DS_TO_MS = 100


def load_rules(path=_RULES):
    with open(path) as f:
        d = json.load(f)
    return d["vars"], d.get("except", {}), d.get("nested", {})


def load_typetree(path=_TYPETREE):
    """The generated typetree, {path: {"parent", "vars"}}, for the maps' ancestry"""
    types = {}
    for fp in glob.glob(os.path.join(path, "**", "*.json"), recursive=True):
        if not os.path.basename(fp).startswith("_"):
            with open(fp) as f:
                types.update(json.load(f))
    return types


def _ancestors(path, types):
    out = []
    cur = path
    while cur:
        out.append(cur)
        t = types.get(cur)
        if t is not None and "parent" in t:
            cur = t["parent"]
        else:
            i = cur.rfind("/")
            cur = cur[:i] if i > 0 else None
    return out


def _ms(v):
    ms = v * DS_TO_MS
    return int(round(ms)) if abs(ms - round(ms)) < 1e-9 else ms


def _is_time(v):
    return not isinstance(v, bool) and isinstance(v, (int, float)) and v != 0


def convert_vars(path, tvars, types, rules=None):
    """The time vars of one type or map atom, in place. Returns how many were converted"""
    timevars, excepts, nested = rules or load_rules()
    if not any(k in timevars or k in nested for k in tvars):
        return 0
    anc = set(_ancestors(path, types))
    n = 0
    for k, v in tvars.items():
        if k in timevars and _is_time(v) and anc.intersection(timevars[k]) and not anc.intersection(excepts.get(k, ())):
            tvars[k] = _ms(v)
            n += 1
        elif k in nested and isinstance(v, dict) and anc.intersection(nested[k]["paths"]):
            for key in nested[k]["keys"]:
                if _is_time(v.get(key)):
                    v[key] = _ms(v[key])
                    n += 1
    return n


def convert(types, rules=None):
    """A typetree, {path: {"parent": ..., "vars": {...}}}, in place. Returns how many values were converted"""
    rules = rules or load_rules()
    return sum(convert_vars(path, t.get("vars") or {}, types, rules) for path, t in types.items())


def convert_atom(atom, types, rules=None):
    """One atom of a map, {"type", "vars"}, in place"""
    return convert_vars(atom["type"], atom.get("vars") or {}, types, rules) if atom.get("vars") else 0
