#!/usr/bin/env python3
"""Exosuit construction paths (code/game/mecha/mecha_construction_paths.dm) as data.

For each mech: the parts its chassis takes (in any order), then the ordered steps (key, amount, action, back_key,
desc, icon_state, no_refund) and the messages each step prints going forward and backward. Writes
server/data/mech_construction.json:
  { "ripley": { "chassisParts": [...], "result": "/obj/mecha/...", "baseIcon": "ripley",
                "steps": [ { key, backKey, amount, action, desc, iconState, noRefund } ],
                "messages": { "1": { "forward": [others, self], "backward": [others, self] } } } }
"""
import json, os, re, sys

orig = sys.argv[1] if len(sys.argv) > 1 else "../../../../vmstation-original"
src = open(os.path.join(orig, "code/game/mecha/mecha_construction_paths.dm"), encoding="utf-8", errors="replace").read().replace("\r", "")
TOOLS = {"TOOL_WRENCH": "wrench", "TOOL_SCREWDRIVER": "screwdriver", "TOOL_WIRECUTTER": "wirecutter", "TOOL_CROWBAR": "crowbar", "TOOL_WELDER": "welder", "TOOL_MULTITOOL": "multitool"}

def blocks(prefix):
    """type path -> the indented body under it"""
    out = {}
    for m in re.finditer(r"^(%s[\w/]*)\n((?:\t.*\n|\n)*)" % re.escape(prefix), src, re.M):
        out.setdefault(m.group(1), "")
        out[m.group(1)] += m.group(2)
    return out

def value(v):
    v = v.strip().rstrip(",").strip()
    if v in TOOLS: return {"tool": TOOLS[v]}
    if v.startswith("/"): return v
    if v.startswith('"'): return v.strip('"')
    if v in ("ITEM_DELETE",): return "delete"
    if v in ("ITEM_MOVE_INSIDE",): return "move_inside"
    if v in ("TRUE",): return True
    if v in ("FALSE",): return False
    try: return int(v)
    except ValueError: return v

data = {}
for path, body in blocks("/datum/component/construction/unordered/mecha_chassis/").items():
    name = path.split("/")[-1]
    parts = re.findall(r"(/obj/item/mecha_parts/part/[\w/]+)", body)
    data.setdefault(name, {})["chassisParts"] = parts

for path, body in blocks("/datum/component/construction/mecha/").items():
    tail = path[len("/datum/component/construction/mecha/"):]
    if "/" in tail or not tail: continue
    name = tail
    d = data.setdefault(name, {})
    r = re.search(r"\tresult = (/obj/mecha/[\w/]+)", body)
    if r: d["result"] = r.group(1)
    b = re.search(r'\tbase_icon = "([^"]+)"', body)
    if b: d["baseIcon"] = b.group(1)
    m = re.search(r"\tsteps = list\((.*?)\n\t\)", body, re.S)
    steps = []
    if m:
        for item in re.findall(r"list\((.*?)\n\t\t\)", m.group(1), re.S):
            st = {}
            for k, v in re.findall(r'"(\w+)"\s*=\s*([^\n]+)', item):
                key = {"key": "key", "back_key": "backKey", "amount": "amount", "action": "action", "desc": "desc", "icon_state": "iconState", "no_refund": "noRefund"}.get(k, k)
                st[key] = value(v)
            steps.append(st)
    d["steps"] = steps

# custom_action messages: switch(index) { if(N) [if(diff==FORWARD) A else B] }
for path, body in blocks("/datum/component/construction/mecha/").items():
    if not path.endswith("/custom_action(obj/item/I, mob/living/user, diff)"): continue
for m in re.finditer(r"^/datum/component/construction/mecha/(\w+)/custom_action\([^)]*\)\n((?:\t.*\n|\n)*)", src, re.M):
    name, body = m.group(1), m.group(2)
    msgs = {}
    cases = re.split(r"\n\t\tif\((\d+)\)\n", "\n" + body)
    for i in range(1, len(cases), 2):
        idx, text = cases[i], cases[i + 1]
        vm = re.findall(r'user\.visible_message\("((?:[^"\\]|\\.)*)",\s*"((?:[^"\\]|\\.)*)"\)', text)
        if "diff==FORWARD" in text and len(vm) >= 2:
            msgs[idx] = {"forward": list(vm[0]), "backward": list(vm[1])}
        elif vm:
            msgs[idx] = {"forward": list(vm[0])}
    data.setdefault(name, {})["messages"] = msgs

dest = os.path.join(os.path.dirname(__file__), "../../../server/data/mech_construction.json")
json.dump(data, open(dest, "w"), indent=1, sort_keys=True)
print(len(data), "mechs:", ", ".join(f"{k}({len(v.get('steps', []))} steps)" for k, v in sorted(data.items())))
