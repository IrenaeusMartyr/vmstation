#!/usr/bin/env python3
"""Transliterate a DM reagent file (modules/reagents/chemistry/reagents/*.dm) into TypeScript reagent classes.

Every type with procs of its own, or vars its parent does not have, becomes a class extending its parent's class,
registered with registerReagent. Var values are not copied: the type tree supplies them when a reagent is created,
so only the declarations of new vars (with their DM defaults) are written. Proc bodies are translated line by line
(blocks from indentation, DM operators and procs to their engine equivalents). Anything the translator does not
understand is kept as a `/* DM: ... */` comment for the manual pass, which must remove every one of them.

Usage: python3 dm_reagents.py <file.dm> <base type> <base class> [known class=path ...] > out.ts
  e.g. python3 dm_reagents.py medicine_reagents.dm /datum/reagent/medicine MedicineReagent
The original's source is read from ../vmstation-original beside this repository, or from $VMSTATION_ORIGINAL.
The output uses tabs; pipe it through `sed 's/\t/  /g'` and run ts_tidy.py on the result.
"""
import os
import re
import sys
from collections import OrderedDict

# The repository holding this script, and the original's checkout beside it (or where VMSTATION_ORIGINAL says).
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
ORIGINAL = os.environ.get("VMSTATION_ORIGINAL") or os.path.join(os.path.dirname(REPO), "vmstation-original")
TRAITS_DM = os.path.join(ORIGINAL, "code", "__DEFINES", "traits.dm")
TRAITS_TS = os.path.join(REPO, "server", "src", "engine", "traits.ts")

# DM proc -> (TS method, parameter list, return type, how super is called)
PROCS = {
    "on_mob_life": ("onMobLife", "M: Carbon", "void"),
    "overdose_process": ("overdoseProcess", "M: Carbon", "void"),
    "overdose_start": ("overdoseStart", "M: Carbon", "void"),
    "reaction_mob": ("reactionMob", "M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0", "boolean"),
    "reaction_turf": ("reactionTurf", "T: Turf, reacVolume: number", "void"),
    "reaction_obj": ("reactionObj", "O: Obj, reacVolume: number", "void"),
    "on_mob_add": ("onMobAdd", "L: Living", "void"),
    "on_mob_delete": ("onMobDelete", "L: Living", "void"),
    "on_mob_metabolize": ("onMobMetabolize", "L: Living", "void"),
    "on_mob_end_metabolize": ("onMobEndMetabolize", "L: Living", "void"),
    "on_transfer": ("onTransfer", "A: Atom | null, method: ReagentMethod, transAmount: number", "void"),
    "on_new": ("onNew", "data: Record<string, unknown>", "void"),
    "on_merge": ("onMerge", "data: Record<string, unknown> | null, amount: number", "void"),
    "on_ex_act": ("onExAct", "severity: number", "void"),
    "on_move": ("onMove", "A: Atom, running: boolean", "void"),
    "on_update": ("onUpdate", "A: Atom", "void"),
    "addiction_act_stage1": ("addictionActStage1", "M: Carbon", "void"),
    "addiction_act_stage2": ("addictionActStage2", "M: Carbon", "void"),
    "addiction_act_stage3": ("addictionActStage3", "M: Carbon", "void"),
    "addiction_act_stage4": ("addictionActStage4", "M: Carbon", "void"),
}

# Mob procs called as methods: DM name -> TS name
METHODS = {
    "Jitter": "jitter", "Dizzy": "dizzy", "set_dizziness": "setDizziness", "adjust_bodytemperature": "adjustBodytemperature",
    "AdjustSleeping": "adjustSleeping", "SetSleeping": "setSleeping", "Sleeping": "sleeping", "Unconscious": "unconscious",
    "AdjustUnconscious": "adjustUnconscious", "SetUnconscious": "setUnconscious", "Paralyze": "paralyze",
    "AdjustParalyzed": "adjustParalyzed", "SetParalyzed": "setParalyzed", "Stun": "stun", "AdjustStun": "adjustStun",
    "SetStun": "setStun", "Knockdown": "knockdown", "AdjustKnockdown": "adjustKnockdown", "SetKnockdown": "setKnockdown",
    "Immobilize": "immobilize", "AdjustImmobilized": "adjustImmobilized", "SetImmobilized": "setImmobilized",
    "AdjustAllImmobility": "adjustAllImmobility", "set_drugginess": "setDrugginess", "adjust_drugginess": "adjustDrugginess",
    "blur_eyes": "blurEyes", "blind_eyes": "blindEyes", "set_blurriness": "setBlurriness", "set_blindness": "setBlindness",
    "adjust_blurriness": "adjustBlurriness", "drop_all_held_items": "dropAllHeld", "adjust_fire_stacks": "adjustFireStacks",
    "adjust_nutrition": "adjustNutrition", "set_nutrition": "setNutrition", "adjust_disgust": "adjustDisgust",
    "set_disgust": "setDisgust", "visible_message": "visibleMessage", "IgniteMob": "igniteMob", "ExtinguishMob": "extinguish",
    "cure_nearsighted": "cureNearsighted", "cure_blind": "cureBlind", "electrocute_act": "electrocuteAct",
    "get_active_held_item": "getActiveHeld", "dropItemToGround": "dropItem", "acid_act": "acidAct", "updatehealth": "updateHealth",
    "regenerate_icons": "updateIcon", "update_icon": "updateIcon", "has_dna": "hasDna", "playsound_local": "playSoundLocal",
    "do_jitter_animation": "doJitterAnimation", "get_blood_id": "getBloodId", "MakeSlippery": "makeWet",
    "getorganslot": "getOrganSlot", "set_species": "setSpecies", "fully_heal": "fullyHeal", "revive": "revive",
    "emote": "emote", "say": "say", "vomit": "vomit", "getBruteLoss": "getBruteLoss", "getFireLoss": "getFireLoss",
    "getToxLoss": "getToxLoss", "getOxyLoss": "getOxyLoss", "getCloneLoss": "getCloneLoss", "getStaminaLoss": "getStaminaLoss",
    "adjustBruteLoss": "adjustBruteLoss", "adjustFireLoss": "adjustFireLoss", "adjustToxLoss": "adjustToxLoss",
    "adjustOxyLoss": "adjustOxyLoss", "adjustCloneLoss": "adjustCloneLoss", "adjustStaminaLoss": "adjustStaminaLoss",
    "setCloneLoss": "setCloneLoss", "setOxyLoss": "setOxyLoss", "add_reagent": "add", "remove_reagent": "remove",
    "has_reagent": "has", "get_reagent_amount": "amount", "trans_to": "transferTo", "remove_all_type": "removeAllType",
    "del_reagent": "delReagent", "clear_reagents": "clear", "reaction": "reaction", "update_total": "updateTotal",
    "handle_reactions": "handleReactions", "isolate_reagent": "isolate", "remove_all": "removeAll", "remove_any": "removeAny",
    "add_movespeed_modifier": "addMovespeedModifier", "remove_movespeed_modifier": "removeMovespeedModifier",
    "apply_status_effect": "applyStatusEffect", "remove_status_effect": "removeStatusEffect", "has_status_effect": "hasStatusEffect",
    "ForceContractDisease": "forceContractDisease", "ContactContractDisease": "contactContractDisease",
    "gain_trauma": "gainTrauma", "cure_trauma_type": "cureTraumaType", "cure_all_traumas": "cureAllTraumas",
    "add_atom_colour": "addAtomColour", "remove_atom_colour": "removeAtomColour", "update_transform": "updateTransform",
    "update_hair": "updateHair", "set_light": "setLight", "radiation_pulse": "radiationPulse",
}
# Procs that become plain functions taking the mob first
FUNCTIONS = {
    "heal_bodypart_damage": "healBodypartDamage", "take_bodypart_damage": "takeBodypartDamage",
    "heal_overall_damage": "healOverallDamage", "take_overall_damage": "takeOverallDamage",
    "adjustOrganLoss": "adjustOrganLoss", "setOrganLoss": "setOrganLoss", "getOrganLoss": "getOrganLoss",
    "p_their": "pTheir", "p_they": "pThey", "p_them": "pThem", "p_theyre": "pTheyre", "p_s": "pS", "p_es": "pEs",
}
GLOBALS = {
    "prob": "prob", "rand": "rand", "pick": "pick", "min": "Math.min", "max": "Math.max", "abs": "Math.abs",
    "sqrt": "Math.sqrt", "CLAMP": "clamp", "clamp": "clamp", "floor": "Math.floor", "ceil": "Math.ceil",
    "log": "Math.log", "sin": "Math.sin", "cos": "Math.cos", "length": "lengthOf", "LAZYLEN": "lengthOf",
}
ORGAN_SLOTS = {
    "ORGAN_SLOT_BRAIN": '"brain"', "ORGAN_SLOT_HEART": '"heart"', "ORGAN_SLOT_LUNGS": '"lungs"', "ORGAN_SLOT_LIVER": '"liver"',
    "ORGAN_SLOT_STOMACH": '"stomach"', "ORGAN_SLOT_EYES": '"eye_sight"', "ORGAN_SLOT_EARS": '"ears"', "ORGAN_SLOT_TONGUE": '"tongue"',
    "ORGAN_SLOT_APPENDIX": '"appendix"',
}
CONSTANTS = {
    "TRUE": "true", "FALSE": "false", "null": "null", "src": "this", "TOUCH": "ReagentMethod.Touch",
    "INGEST": "ReagentMethod.Ingest", "VAPOR": "ReagentMethod.Vapor", "PATCH": "ReagentMethod.Patch",
    "INJECT": "ReagentMethod.Inject", "SOLID": "ReagentState.Solid", "LIQUID": "ReagentState.Liquid", "GAS": "ReagentState.Gas",
    "REM": "REM", "REAGENTS_METABOLISM": "REAGENTS_METABOLISM", "BODYTEMP_NORMAL": "BODYTEMP_NORMAL",
    "TEMPERATURE_DAMAGE_COEFFICIENT": "TEMPERATURE_DAMAGE_COEFFICIENT", "INFINITY": "Infinity",
    "CONSCIOUS": "Stat.Conscious", "SOFT_CRIT": "Stat.SoftCrit", "UNCONSCIOUS": "Stat.Unconscious", "DEAD": "Stat.Dead",
    "BRUTE": '"brute"', "BURN": '"burn"', "TOX": '"tox"', "OXY": '"oxy"', "CLONE": '"clone"', "STAMINA": '"stamina"',
    "BODYPART_ORGANIC": "BODYPART_ORGANIC", "BODYPART_ROBOTIC": "BODYPART_ROBOTIC",
    "BLOOD_VOLUME_NORMAL": "BLOOD_VOLUME_NORMAL", "BLOOD_VOLUME_MAXIMUM": "BLOOD_VOLUME_MAXIMUM",
    "TRAUMA_RESILIENCE_BASIC": "TraumaResilience.Basic", "TRAUMA_RESILIENCE_SURGERY": "TraumaResilience.Surgery",
    "TRAUMA_RESILIENCE_LOBOTOMY": "TraumaResilience.Lobotomy", "TRAUMA_RESILIENCE_MAGIC": "TraumaResilience.Magic",
    "TRAUMA_RESILIENCE_ABSOLUTE": "TraumaResilience.Absolute",
}
# The base reagent's vars: bare uses inside procs become this.<camelCase>
BASE_VARS = {
    "name", "description", "specific_heat", "taste_description", "taste_mult", "glass_name", "glass_desc",
    "glass_icon_state", "shot_glass_icon_state", "holder", "reagent_state", "data", "current_cycle", "volume", "color",
    "can_synth", "metabolization_rate", "overrides_metab", "overdose_threshold", "addiction_threshold", "addiction_stage",
    "overdosed", "self_consuming", "reagent_weight", "metabolizing", "type", "nutriment_factor", "quality", "boozepwr",
    "toxpwr", "silent_toxin", "trippy",
}


# Parameter templates by position: (name when DM leaves it out, type, default)
PARAMS = {
    "reactionMob": [("M", "Living", None), ("method", None, "ReagentMethod.Touch"), ("reacVolume", None, "0"), ("showMessage", None, "true"), ("touchProtection", None, "0")],
    "reactionTurf": [("T", "Turf", None), ("reacVolume", "number", None)],
    "reactionObj": [("O", "Obj", None), ("reacVolume", "number", None)],
    "onTransfer": [("A", "Atom | null", None), ("method", "ReagentMethod", None), ("transAmount", "number", None)],
    "onNew": [("data", "Record<string, unknown>", None)],
    "onMerge": [("data", "Record<string, unknown> | null", None), ("amount", "number", None)],
    "onExAct": [("severity", "number", None)],
    "onMove": [("A", "Atom", None), ("running", "boolean", None)],
    "onUpdate": [("A", "Atom", None)],
}
MOB_PROCS = {"onMobLife", "overdoseProcess", "overdoseStart", "addictionActStage1", "addictionActStage2", "addictionActStage3", "addictionActStage4"}
LIVING_PROCS = {"onMobAdd", "onMobDelete", "onMobMetabolize", "onMobEndMetabolize"}


def build_params(meth: str, dm_args: str) -> str:
    names = []
    for a in split_args(dm_args):
        a = re.sub(r"\s+as\s+\w+", "", a.split("=")[0]).strip()
        names.append(camel(a.rsplit("/", 1)[-1]))
    if meth in MOB_PROCS or meth in LIVING_PROCS:
        name = names[0] if names else "M"
        return f"{name}: {'Carbon' if meth in MOB_PROCS else 'Living'}"
    tpl = PARAMS.get(meth)
    if not tpl:
        return ", ".join(names)
    out = []
    for i, (dname, typ, default) in enumerate(tpl):
        n = names[i] if i < len(names) else dname
        out.append(f"{n} = {default}" if default is not None else f"{n}: {typ}")
    return ", ".join(out)


def camel(name: str) -> str:
    parts = name.split("_")
    return parts[0] + "".join(p[:1].upper() + p[1:] for p in parts[1:])


def pascal(name: str) -> str:
    return "".join(p[:1].upper() + p[1:] for p in re.split(r"[_/]", name) if p)


def load_traits() -> dict:
    dm = {}
    for line in open(TRAITS_DM):
        m = re.match(r'#define\s+(TRAIT_\w+)\s+"([^"]+)"', line)
        if m:
            dm[m.group(1)] = m.group(2)
    ts = {}
    by_name = {}
    for m in re.finditer(r'^\s+(\w+)\s*=\s*"([^"]+)"', open(TRAITS_TS).read(), re.M):
        ts[m.group(2)] = m.group(1)
        by_name[m.group(1).lower()] = m.group(1)
    out = {}
    for define, value in dm.items():
        # The enum value, or else the enum member of the same name (some values differ from the original's)
        key = define[len("TRAIT_"):].replace("_", "").lower()
        if value in ts:
            out[define] = f"Trait.{ts[value]}"
        elif key in by_name:
            out[define] = f"Trait.{by_name[key]}"
        else:
            out[define] = f'"{value}" as Trait'
    return out


TRAITS = load_traits()


def tabs_for_spaces(lines: list) -> list:
    """Some procs are indented with spaces: each block's smallest indent becomes one tab. Comments at the margin are
    indented into the block they're in"""
    out = []
    block = []

    def flush():
        widths = [len(l) - len(l.lstrip(" ")) for l in block if l.strip() and l.startswith(" ")]
        unit = min(widths) if widths else 0
        for l in block:
            if unit and l.startswith(" ") and l.strip():
                n = len(l) - len(l.lstrip(" "))
                l = "\t" * (n // unit) + l.lstrip(" ")
            out.append(l)
        block.clear()

    for line in lines:
        if line.startswith("//"):
            # A comment at the margin inside a proc stays in it
            line = "\t" + line
        elif line and not line[0].isspace():
            flush()
        block.append(line)
    flush()
    return out


def parse(path: str):
    """The types (in order) with their var lines, and the procs with their bodies"""
    types = OrderedDict()
    procs = []
    # A backslash at the end of a line continues the statement on the next one
    text = re.sub(r"\\[ \t]*\n\s*", "", open(path).read().replace("\r", ""))
    lines = tabs_for_spaces(text.split("\n"))
    i = 0
    while i < len(lines):
        line = lines[i]
        m = re.match(r"^(/datum/reagent[\w/]*)/(\w+)\((.*)\)\s*(//.*)?$", line)
        if m:
            owner = m.group(1)[: -len("/proc")] if m.group(1).endswith("/proc") else m.group(1)
            body = []
            i += 1
            while i < len(lines) and (lines[i].startswith("\t") or lines[i].startswith(" ") or not lines[i].strip()):
                body.append(lines[i])
                i += 1
            procs.append((owner, m.group(2), m.group(3), body))
            types.setdefault(owner, [])
            continue
        m = re.match(r"^(/datum/reagent[\w/]*)\s*(//.*)?$", line)
        if m:
            path_ = m.group(1)
            vars_ = types.setdefault(path_, [])
            i += 1
            while i < len(lines) and (lines[i].startswith("\t") or not lines[i].strip()):
                if lines[i].strip():
                    vars_.append(lines[i].strip())
                i += 1
            continue
        i += 1
    return types, procs


STRING_RE = re.compile(r'"((?:[^"\\]|\\.)*)"')


def tr_string(s: str) -> str:
    """A DM string with [embedded] expressions to a template literal"""
    out = ""
    i = 0
    plain = True
    while i < len(s):
        c = s[i]
        if c == "\\" and i + 1 < len(s):
            nxt = s[i + 1]
            if s[i + 1:].startswith("the ") or s[i + 1:].startswith("The "):
                i += 5
                continue
            if nxt in "[]":
                out += nxt
                i += 2
                continue
            if nxt == "n":
                out += "\\n"
                i += 2
                continue
            if nxt in "\"\\":
                out += "\\" + nxt if nxt == "\\" else '"'
                i += 2
                continue
            if s[i + 1:].startswith("improper ") or s[i + 1:].startswith("proper "):
                i = s.index(" ", i) + 1
                continue
            out += nxt
            i += 2
            continue
        if c == "[":
            depth = 1
            j = i + 1
            while j < len(s) and depth:
                if s[j] == "[":
                    depth += 1
                elif s[j] == "]":
                    depth -= 1
                j += 1
            inner = s[i + 1:j - 1]
            expr = tr_expr(inner)
            if re.fullmatch(r"[A-Za-z_]\w*|this", expr) and expr not in PLAIN_LOCALS:
                expr = f"escapeHtml({expr}.name)" if expr != "this" else "escapeHtml(this.name)"
            out += "${" + expr + "}"
            plain = False
            i = j
            continue
        if c == "`":
            out += "\\`"
        elif c == "$" and i + 1 < len(s) and s[i + 1] == "{":
            out += "\\$"
        else:
            out += c
        i += 1
    if plain:
        return '"' + out.replace('"', '\\"') + '"'
    return "`" + out + "`"


def split_args(s: str) -> list:
    args, depth, cur = [], 0, ""
    i = 0
    while i < len(s):
        c = s[i]
        if c == '"':
            j = dm_string_end(s, i)
            cur += s[i:j + 1]
            i = j + 1
            continue
        if c in "([":
            depth += 1
        elif c in ")]":
            depth -= 1
        if c == "," and depth == 0:
            args.append(cur.strip())
            cur = ""
        else:
            cur += c
        i += 1
    if cur.strip():
        args.append(cur.strip())
    return args


def find_close(s: str, i: int) -> int:
    """The index of the bracket closing the one at i"""
    depth = 0
    j = i
    while j < len(s):
        c = s[j]
        if c == '"':
            j = dm_string_end(s, j) + 1
            continue
        if c in "([":
            depth += 1
        elif c in ")]":
            depth -= 1
            if depth == 0:
                return j
        j += 1
    return len(s) - 1


def tr_call(name: str, args: list, target: str | None) -> str:
    targs = [tr_expr(a) for a in args]
    if target is None:
        if name == "istype" and len(args) == 2:
            return f'{targs[0]}.isType("{args[1].strip()}")'
        if name in ("ishuman", "iscarbon", "isliving", "ismonkey", "isturf", "isobj", "isitem", "isspaceturf", "isopenturf",
                    "isplasmaman", "isjellyperson", "issilicon", "isanimal", "isalien", "islizard", "ismob"):
            cls = {"ishuman": "Human", "iscarbon": "Carbon", "isliving": "Living", "ismonkey": "Monkey"}.get(name)
            return f"{targs[0]} instanceof {cls}" if cls else f"/* DM: {name}({args[0]}) */ {targs[0]}"
        if name == "HAS_TRAIT":
            return f"{targs[0]}.hasTrait({TRAITS.get(args[1].strip(), args[1])})"
        if name == "ADD_TRAIT":
            return f"{targs[0]}.traits.add({TRAITS.get(args[1].strip(), args[1])}, {targs[2]})".replace('"generic" as Trait)', "GENERIC_TRAIT)")
        if name == "REMOVE_TRAIT":
            return f"{targs[0]}.traits.delete({TRAITS.get(args[1].strip(), args[1])}, {targs[2]})".replace('"generic" as Trait)', "GENERIC_TRAIT)")
        if name == "SEND_SIGNAL" and len(args) >= 3 and args[1].strip() == "COMSIG_ADD_MOOD_EVENT":
            ev = args[3].strip().rsplit("/", 1)[-1] if len(args) > 3 else "null"
            extra = "".join(f", {a}" for a in targs[4:])
            return f'world.events.emit("moodEvent", {targs[0]}, {targs[2]}, "{ev}"{extra})'
        if name == "SEND_SIGNAL" and len(args) >= 3 and args[1].strip() == "COMSIG_CLEAR_MOOD_EVENT":
            return f'world.events.emit("clearMoodEvent", {targs[0]}, {targs[2]})'
        if name == "to_chat":
            return f"{targs[0]}.toChat({', '.join(targs[1:])})"
        if name == "playsound":
            return f"{targs[0]}.playSound({', '.join(targs[1:])})"
        if name == "round" and len(args) == 1:
            return f"Math.floor({targs[0]})"
        if name == "round":
            return f"roundTo({targs[0]}, {targs[1]})"
        if name == "list":
            return "[" + ", ".join(targs) + "]"
        if name == "get_turf":
            return f"{targs[0] if targs else 'this'}.getTurf()"
        if name == "qdel":
            return f"{targs[0]}.qdel()"
        if name in FUNCTIONS:
            if name in ("adjustOrganLoss", "setOrganLoss", "getOrganLoss"):
                return f"{FUNCTIONS[name]}(M, {', '.join(targs)})"
            return f"{FUNCTIONS[name]}(M, {', '.join(targs)})"
        if name == "pick" and len(targs) > 1:
            return f"pick([{', '.join(targs)}])"
        if name in GLOBALS:
            return f"{GLOBALS[name]}({', '.join(targs)})"
        if name == "new":
            return f"/* DM: new({', '.join(args)}) */"
        return f"{camel(name)}({', '.join(targs)})"
    if name in FUNCTIONS:
        return f"{FUNCTIONS[name]}({target}{''.join(', ' + a for a in targs)})"
    meth = METHODS.get(name, camel(name))
    if meth in ONE_ARG:
        targs = targs[:1]
    elif meth in FLAG_ARGS:
        k = FLAG_ARGS[meth]
        targs = targs[:k] + [{"0": "false", "1": "true"}.get(a, a) for a in targs[k:]]
    return f"{target}.{meth}({', '.join(targs)})"


def dm_string_end(e: str, i: int) -> int:
    """The index of the quote closing the DM string opened at i: quotes inside [embedded] expressions do not count"""
    j = i + 1
    depth = 0
    while j < len(e):
        c = e[j]
        if c == "\\":
            j += 2
            continue
        if c == "[":
            depth += 1
        elif c == "]":
            depth -= 1
        elif c == '"':
            if depth == 0:
                return j
            j = dm_string_end(e, j) + 1
            continue
        j += 1
    return j


def tr_expr(e: str) -> str:
    e = e.strip()
    out = ""
    i = 0
    while i < len(e):
        c = e[i]
        if c == '"':
            j = dm_string_end(e, i)
            out += tr_string(e[i + 1:j])
            i = j + 1
            continue
        if c == "'":
            j = e.index("'", i + 1)
            out += '"' + e[i + 1:j] + '"'
            i = j + 1
            continue
        if c == "/" and (i == 0 or not (e[i - 1].isalnum() or e[i - 1] in ")] ")) or (c == "/" and re.match(r"/(datum|obj|mob|turf|area)\b", e[i:])):
            m = re.match(r"/[\w/]+", e[i:])
            if m:
                out += f'"{m.group(0)}"'
                i += len(m.group(0))
                continue
        m = re.match(r"new\s*(/[\w/]+)(\(([^)]*)\))?", e[i:])
        if m:
            out += f'NEW("{m.group(1)}"' + (", " + tr_expr(m.group(3)) if m.group(3) else "") + ")"
            i += len(m.group(0))
            continue
        m = re.match(r"[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*", e[i:])
        if m:
            word = m.group(0)
            j = i + len(word)
            if j < len(e) and e[j] == "(":
                close = find_close(e, j)
                args = split_args(e[j + 1:close])
                if "." in word:
                    target, name = word.rsplit(".", 1)
                    out += tr_call(name, args, tr_path(target))
                else:
                    out += tr_call(word, args, None)
                i = close + 1
                continue
            out += tr_path(word)
            i = j
            continue
        m = re.match(r"new\s*(/[\w/]+)(\(([^)]*)\))?", e[i:])
        if m:
            out += f'NEW("{m.group(1)}"' + (", " + tr_expr(m.group(3)) if m.group(3) else "") + ")"
            i += len(m.group(0))
            continue
        if e.startswith("..()", i):
            out += "SUPER()"
            i += 4
            continue
        if e.startswith("!=", i):
            out += "!=="
            i += 2
            continue
        if e.startswith("==", i):
            out += "==="
            i += 2
            continue
        if e.startswith("<>", i):
            out += "!=="
            i += 2
            continue
        out += c
        i += 1
    return out


IN_RE = re.compile(r"(!?)\(?([\w.]+)\s+in\s+(\[[^\]]*\]|[\w.!]+(?:\([^)]*\))?)\)?")


def tr_in(e: str) -> str:
    """a in list -> list.includes(a)"""
    def rep(m):
        neg = m.group(1)
        return f"{neg}{m.group(3)}.includes({m.group(2)})"
    return IN_RE.sub(rep, e) if " in " in e else e


def tr_path(word: str) -> str:
    """A bare name or a.b.c chain"""
    parts = word.split(".")
    head = parts[0]
    if head in CONSTANTS and len(parts) == 1:
        return CONSTANTS[head]
    if head in TRAITS and len(parts) == 1:
        return TRAITS[head]
    if head in ORGAN_SLOTS and len(parts) == 1:
        return ORGAN_SLOTS[head]
    if head == "src":
        head = "this"
    elif head in BASE_VARS or head in EXTRA_VARS:
        head = "this." + camel(head)
    elif head == "holder":
        head = "this.holder!"
    elif not head.isupper() and "_" in head:
        head = camel(head)
    rest = ["list" if p == "reagent_list" else camel(p) for p in parts[1:]]
    if head == "this.holder":
        head = "this.holder!"
    return ".".join([head] + rest)


EXTRA_VARS: set = set()
# Methods whose DM updating/ignore_canstun arguments have no TS counterpart
ONE_ARG = {
    "jitter", "dizzy", "setDizziness", "adjustStun", "setStun", "adjustKnockdown", "setKnockdown", "adjustImmobilized",
    "setImmobilized", "adjustParalyzed", "setParalyzed", "adjustUnconscious", "setUnconscious", "adjustSleeping",
    "setSleeping", "sleeping", "unconscious", "paralyze", "stun", "knockdown", "adjustAllImmobility", "setDrugginess",
    "adjustDrugginess", "blurEyes", "blindEyes", "setBlurriness", "setBlindness", "adjustBlurriness", "adjustFireStacks",
}
# Methods taking DM TRUE/FALSE flags after their first argument
FLAG_ARGS = {
    "adjustBruteLoss": 1, "adjustFireLoss": 1, "adjustToxLoss": 1, "adjustOxyLoss": 1, "adjustCloneLoss": 1,
    "adjustStaminaLoss": 1, "setCloneLoss": 1, "setOxyLoss": 1, "setToxLoss": 1, "setStaminaLoss": 1, "removeAllType": 2,
}


def desugar_switches(body: list) -> list:
    PLAIN_LOCALS.clear()
    """DM switch blocks to if/else if chains, in DM, with the cases' bodies dedented to the switch's level"""
    out = []
    active = []  # [depth, subject, cases so far]
    count = 0
    for raw in body:
        if not raw.strip():
            out.append(raw)
            continue
        depth = len(raw) - len(raw.lstrip("\t"))
        line = raw.strip()
        while active and depth <= active[-1][0]:
            active.pop()
        shift = len(active)
        sw = active[-1] if active else None
        if sw and depth == sw[0] + 1 and (line.startswith("if") or line == "else"):
            ind = "\t" * (depth - shift)
            if line == "else":
                out.append(ind + "else")
                continue
            close = find_close(line, line.index("("))
            cond_src, rest = line[line.index("(") + 1:close], line[close + 1:]
            conds = []
            for c in split_args(cond_src):
                rng = re.match(r"^(.*?)\s+to\s+(.*)$", c)
                if rng:
                    parts = []
                    if rng.group(1).strip() not in ("-INFINITY",):
                        parts.append(f"{sw[1]} >= {rng.group(1).strip()}")
                    if rng.group(2).strip() not in ("INFINITY",):
                        parts.append(f"{sw[1]} <= {rng.group(2).strip()}")
                    conds.append(" && ".join(parts) or "TRUE")
                else:
                    conds.append(f"{sw[1]} == {c}")
            cond = " || ".join(f"({c})" if "&&" in c and len(conds) > 1 else c for c in conds)
            kw = "if" if sw[2] == 0 else "else if"
            sw[2] += 1
            out.append(f"{ind}{kw}({cond}){rest}")
            continue
        m = re.match(r"^switch\s*\((.*)\)\s*(//.*)?$", line)
        if m:
            subject = m.group(1).strip()
            if not re.fullmatch(r"[\w.]+", subject):
                count += 1
                name = "choice" if count == 1 else f"choice{count}"
                out.append("\t" * (depth - shift) + f"var/{name} = {subject}")
                subject = name
            active.append([depth, subject, 0])
            continue
        out.append("\t" * (depth - shift) + raw.lstrip("\t"))
    return out


def tr_body(body: list, method: str, params: str) -> list:
    """Indentation-blocked DM to braces"""
    out = []
    stack = []  # indentation levels of open blocks
    pending_switch = []
    arg_names = [p.split(":")[0].split("=")[0].strip() for p in params.split(",") if p.strip()]
    super_call = f"super.{method}({', '.join(arg_names)})"
    declared = set()
    for raw in body:
        if not raw.strip():
            continue
        depth = len(raw) - len(raw.lstrip("\t"))
        line = raw.strip()
        comment = ""
        cm = re.search(r'\s//(?=(?:[^"]*"[^"]*")*[^"]*$)', line)
        if cm:
            comment = " " + line[cm.start():].strip()
            line = line[: cm.start()].rstrip()
        elif line.startswith("//"):
            comment = line
            line = ""
        while stack and depth <= stack[-1]:
            top = stack.pop()
            nxt = line
            if (nxt.startswith("else") ) and depth == top:
                out.append("\t" * top + "} " + "ELSE_MARK")
                break
            out.append("\t" * top + "}")
        if out and out[-1].endswith("ELSE_MARK"):
            out[-1] = out[-1][: -len("ELSE_MARK")]
            prefix = out.pop()
            ind = ""
        else:
            prefix = None
        ind = "\t" * depth
        if not line:
            out.append(ind + comment)
            continue

        def emit(text: str, opens: bool = False):
            if prefix is not None:
                out.append(prefix + text + comment)
            else:
                out.append(ind + text + comment)
            if opens:
                stack.append(depth)

        m = re.match(r"^(else\s+)?if\s*\((.*)\)\s*(.*)$", line)
        if m and find_close(line, line.index("(")) == len(line) - len(m.group(3)) - 1 - (len(line) - len(line.rstrip())):
            cond = re.sub(r"!(\w[\w.]*) instanceof (\w+)", r"!(\1 instanceof \2)", tr_in(tr_expr(m.group(2))))
            kw = "else if" if m.group(1) else "if"
            if m.group(3):
                emit(f"{kw} ({cond}) {tr_stmt(m.group(3), super_call, declared)}")
            else:
                emit(f"{kw} ({cond}) {{", True)
            continue
        if line == "else":
            emit("else {", True)
            continue
        m = re.match(r"^else\s+(.*)$", line)
        if m:
            emit(f"else {tr_stmt(m.group(1), super_call, declared)}")
            continue
        m = re.match(r"^for\s*\(var(/[\w/]+)?/(\w+)\s+in\s+(.*)\)$", line)
        if m and m.group(1) and m.group(1).startswith("/datum/reagent/") and not re.search(r"\bto\b", m.group(3)):
            # A typed loop only visits that type
            v = camel(m.group(2))
            emit(f"for (const {v} of {tr_expr(m.group(3))}.filter(({v}) => {v}.isType(\"{m.group(1)}\"))) {{", True)
            continue
        m = re.match(r"^for\s*\(var/(?:[\w/]+/)?(\w+)\s+in\s+(.*)\)$", line)
        if m and re.match(r"^for\s*\(var/\w+\s+in", line):
            PLAIN_LOCALS.add(camel(m.group(1)))
        if m:
            rng = re.match(r"^(.*)\s+to\s+(.*)$", m.group(2))
            if rng:
                v = camel(m.group(1))
                emit(f"for (let {v} = {tr_expr(rng.group(1))}; {v} <= {tr_expr(rng.group(2))}; {v}++) {{", True)
            else:
                lst = tr_expr(m.group(2))
                # DM loops over a copy, so the body can change the list
                if lst.endswith(".list"):
                    lst = f"[...{lst}]"
                emit(f"for (const {camel(m.group(1))} of {lst}) {{", True)
            continue
        m = re.match(r"^for\s*\(var/(\w+)\s*=\s*(.*?)\s*,\s*(.*?)\s*,\s*(.*?)\)$", line)
        if m:
            # The C-style loop, with commas
            v = camel(m.group(1))
            step = tr_expr(m.group(4))
            emit(f"for (let {v} = {tr_expr(m.group(2))}; {tr_expr(m.group(3))}; {step}) {{", True)
            continue
        m = re.match(r"^while\s*\((.*)\)$", line)
        if m:
            emit(f"while ({tr_expr(m.group(1))}) {{", True)
            continue
        emit(tr_stmt(line, super_call, declared))
    while stack:
        out.append("\t" * stack.pop() + "}")
    return out


# The proc's untyped locals: embedded in a string they print as they are, not by name
PLAIN_LOCALS: set = set()


def tr_stmt(line: str, super_call: str, declared: set) -> str:
    line = line.strip()
    if re.fullmatch(r"\.\s*=\s*(1|TRUE|0|FALSE|\.\.\(\))", line):
        return super_call + ";" if "..()" in line else ""
    if line in ("..()", "return ..()", ". = ..()"):
        return f"return {super_call};" if line.startswith("return") else f"{super_call};"
    if line == "return":
        return "return;"
    m = re.match(r"^return\s+(.*)$", line)
    if m:
        return f"return {tr_expr(m.group(1)).replace('SUPER()', super_call)};"
    m = re.match(r"^var/([\w/]+/)?(\w+)\s*=\s*(.*)$", line)
    if m:
        if not m.group(1) or m.group(1) == "list/":
            PLAIN_LOCALS.add(camel(m.group(2)))
        m = re.match(r"^var/(?:[\w/]+/)?(\w+)\s*=\s*(.*)$", line)
        declared.add(m.group(1))
        return f"let {camel(m.group(1))} = {tr_expr(m.group(2)).replace('SUPER()', super_call)};"
    m = re.match(r"^var/([\w/]+/)?(\w+)$", line)
    if m:
        if not m.group(1) or m.group(1) == "list/":
            PLAIN_LOCALS.add(camel(m.group(2)))
        return f"let {camel(m.group(2))};"
    out = tr_expr(line).replace("SUPER()", super_call)
    out = re.sub(r"^(showMessage|show_message) = 0$", r"\1 = false", out)
    return out + ";"


def fix_returns(lines: list, ret: str) -> list:
    """Void procs return nothing; boolean ones return their super call or true"""
    out = []
    for l in lines:
        if ret == "void":
            l = re.sub(r"return (?!super)[^;]+;", "return;", l)
            l = re.sub(r"return (super\.[^;]+);", r"\1;", l)
        out.append(l)
    while out and ret == "void" and out[-1].strip() == "return;":
        out.pop()
    if ret == "boolean":
        if out and re.match(r"^\s*super\.\w+\(.*\);$", out[-1]):
            out[-1] = re.sub(r"^(\s*)super", r"\1return super", out[-1])
        elif not out or not out[-1].strip().startswith("return"):
            out.append("\treturn true;")
    return out


def const_lets(lines: list) -> list:
    """let to const for names never assigned again"""
    text = "\n".join(lines)
    out = []
    for l in lines:
        m = re.match(r"^(\s*)let (\w+) = ", l)
        if m and not re.search(rf"(?<![\w.]){m.group(2)}\s*(?:[-+*/]?=(?!=)|\+\+|--)", text.replace(l, "", 1)):
            l = l.replace("let ", "const ", 1)
        out.append(l)
    return out


def main() -> None:
    path, base_type, base_class = sys.argv[1], sys.argv[2], sys.argv[3]
    known = {base_type: base_class}
    for kv in sys.argv[4:]:
        cls, p = kv.split("=")
        known[p] = cls
    types, procs = parse(path)
    own_procs = OrderedDict()
    for t, name, args, body in procs:
        own_procs.setdefault(t, []).append((name, args, body))
    # New vars per type: declared with var/
    new_vars = {}
    for t, vars_ in types.items():
        nv = []
        for v in vars_:
            m = re.match(r"^var/(?:[\w/]+/)?(\w+)\s*(?:=\s*(.*?))?\s*(//.*)?$", v)
            if m:
                nv.append((m.group(1), m.group(2), m.group(3)))
                EXTRA_VARS.add(m.group(1))
        new_vars[t] = nv
    names = {}
    for t in types:
        if t == base_type or (t not in own_procs and not new_vars.get(t)):
            continue
        last = t.rsplit("/", 1)[-1]
        n = pascal(last) + "Reagent"
        if n in names.values():
            n = pascal(t.rsplit("/", 2)[-2]) + n
        names[t] = n
    names.update({p: c for p, c in known.items()})

    def parent_class(t: str) -> str:
        cur = t
        while "/" in cur:
            cur = cur.rsplit("/", 1)[0]
            if cur in names:
                return names[cur]
        return "Reagent"

    for t in types:
        if t not in names or t in known:
            continue
        print(f"/** {t} */")
        print(f"class {names[t]} extends {parent_class(t)} {{")
        print(f'\toverride type = "{t}";')
        for v, default, comment in new_vars.get(t, []):
            if comment:
                print(f"\t/** {comment.lstrip('/').strip()} */")
            print(f"\t{camel(v)} = {tr_expr(default) if default else 'null'};")
        for name, args, body in own_procs.get(t, []):
            if name not in PROCS:
                print(f"\t/* DM: proc {name}({args}) */")
                meth, params, ret = camel(name), args, "void"
            else:
                meth, _, ret = PROCS[name]
                params = build_params(meth, args)
            print()
            print(f"\toverride {meth}({params}): {ret} {{")
            lines_ = [l for l in const_lets(tr_body(desugar_switches(body), meth, params)) if l.strip()]
            lines_ = fix_returns(lines_, ret)
            for l in lines_:
                if l.strip():
                    print("\t" + l)
            print("\t}")
        print("}")
        print(f"registerReagent({names[t]});")
        print()


if __name__ == "__main__":
    main()
