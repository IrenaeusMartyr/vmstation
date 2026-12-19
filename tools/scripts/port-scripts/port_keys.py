#!/usr/bin/env python3
"""Lists the names each proc of the original uses that the port's counterpart doesn't, one kind of name at a time.
The counterpart is looked up as port_numbers.py does. The kinds:
  appearance  icon states and overlays a proc sets, and the colours it gives
  traits      the traits a proc gives, takes away or asks about (matched through the trait's text)
  windows     the actions a window's ui_act() answers, the data its ui_data() sends, and the links Topic() follows
  logs        what log_combat(), log_game(), investigate_log() and message_admins() are told
  processing  the subsystem each type processes on (per type, not per proc)
  config      the settings of controllers/configuration/entries that the port never reads (per entry)
MISS is a name found nowhere in the type's files, FAR one found only elsewhere in them, NONE one found nowhere in the port.
A listed line is a lead, not a verdict: the port may say it another way.
usage: port_keys.py <original repo root> <kind> [path prefix ...] [--far]
"""
import argparse
import collections
import os
import re
import port_audit
import port_numbers
import port_tokens

ROOT = port_audit.ROOT
STRING = r'"((?:[^"\\\n]|\\.)*)"'
APPEARANCE = [
    re.compile(r"\bicon_state\s*=\s*" + STRING),
    re.compile(r"\b(?:add_overlay|cut_overlay|mutable_appearance|image|icon|flick|overlays\s*[+-]=|underlays\s*[+-]=|\.\s*\+=)\s*\(?\s*(?:[\w.'/\[\]]+\s*,\s*)?" + STRING),
    re.compile(r"\bicon_state\s*=\s*" + STRING + r"\s*\)"),
    re.compile(r"\bcolor\s*=\s*\"(#[0-9a-fA-F]{3,8})\""),
]
TRAIT = re.compile(r"\b(TRAIT_[A-Z0-9_]+)\b")
WINDOWS = {
    "uiact": re.compile(r"(?:\bif\s*\(\s*|action\s*==\s*)" + STRING),
    "uidata": re.compile(r"\bdata\s*\[\s*" + STRING + r"\s*\]"),
    "topic": re.compile(r"\bhref_list\s*\[\s*" + STRING + r"\s*\]"),
}
LOGS = re.compile(r"\b(?:log_combat\([^,]+,[^,]+,\s*|log_game\(\s*|investigate_log\(\s*|message_admins\(\s*|log_admin\(\s*)" + STRING)
PIECE = re.compile(r"[A-Za-z0-9_ .,!'#-]{3,}")


def pieces(text):
    """The parts of a string between its interpolations that are long enough to look for"""
    text = re.sub(r"\[[^\[\]]*\]", "\0", re.sub(r"<[^<>]*>", "\0", text))
    return [p.strip() for chunk in text.split("\0") for p in PIECE.findall(chunk) if len(p.strip()) >= 3]


def original_traits(original):
    values = {}
    for base, _, files in os.walk(os.path.join(original, "code/__DEFINES")):
        for f in files:
            with open(os.path.join(base, f), errors="replace") as fh:
                for m in re.finditer(r"#define\s+(TRAIT_[A-Z0-9_]+)\s+\"([^\"]+)\"", fh.read()):
                    values[m.group(1)] = m.group(2)
    return values


def port_trait_names(port):
    """The trait's text, to every way the port spells it"""
    names = collections.defaultdict(set)
    for path, text in port.files.items():
        for m in re.finditer(r"enum (\w+) \{(.*?)\n\}", text, re.S):
            for member in re.finditer(r"(\w+)\s*=\s*\"([^\"]+)\"", m.group(2)):
                names[member.group(2)].add(f"{m.group(1)}.{member.group(1)}")
    return names


def keys(kind, code, raw, traits):
    if kind == "appearance":
        for rx in APPEARANCE:
            for m in rx.finditer(raw):
                for p in pieces(m.group(1)):
                    yield p, " ".join(m.group(0).split())[:90]
    elif kind == "traits":
        for m in TRAIT.finditer(code):
            if m.group(1) in traits:
                yield m.group(1), m.group(1)
    elif kind == "windows":
        for what, rx in WINDOWS.items():
            for m in rx.finditer(raw):
                if m.group(1):
                    yield m.group(1), f"{what} {m.group(1)}"
    elif kind == "logs":
        for m in LOGS.finditer(raw):
            for p in pieces(m.group(1)):
                if len(p) >= 5:
                    yield p, " ".join(m.group(0).split())[:100]


def per_proc(args, port):
    traits = original_traits(args.original) if args.kind == "traits" else {}
    spelled = port_trait_names(port) if args.kind == "traits" else {}
    everywhere = "\n".join(port.files.values())
    data = []
    for base, _, files in os.walk(os.path.join(ROOT, "server/data")):
        for f in files:
            if f.endswith((".json", ".txt")) and os.path.getsize(os.path.join(base, f)) < 4_000_000:
                with open(os.path.join(base, f), errors="replace") as fh:
                    data.append(fh.read())
    everywhere += "\n".join(data)

    def found(key, text):
        if args.kind == "traits":
            value = traits[key]
            return key in text or f'"{value}"' in text or any(n in text for n in spelled.get(value, ()))
        return key in text

    with open(os.path.join(args.original, "tgstation.dme"), errors="replace") as f:
        compiled = [line.split('"')[1].replace("\\", "/") for line in f if line.startswith("#include")]
    total = 0
    for path in compiled:
        if not path.endswith(".dm") or "unit_tests" in path or not any(path.startswith(p) for p in args.prefix):
            continue
        for line, head, body in port_tokens.procs(os.path.join(args.original, path)):
            if not head.endswith("()"):
                continue
            owner, proc = port_audit.split_proc(head[:-2])
            if args.kind == "windows" and proc not in ("ui_act", "ui_data", "ui_static_data", "Topic"):
                continue
            raw = re.sub(r"(?m)^\s*//.*$", "", body)
            code = port_tokens.lex(re.sub(r"(?m)^\s*#.*$", "", body))[0]
            found_keys = dict(keys(args.kind, code, raw, traits))
            if not found_keys:
                continue
            blocks, files, chain = port_numbers.scope_text(port, owner, proc)
            near = "\n".join(t for _, _, t in blocks)
            far = near + "\n".join(port.files[p] for p in files) + "\n".join(port.classes[c][1] for c in chain)
            shown = []
            for key, said in found_keys.items():
                if found(key, near):
                    continue
                kind = "FAR " if found(key, far) else ("MISS" if found(key, everywhere) else "NONE")
                if kind != "FAR " or args.far:
                    shown.append(f"{kind} {said}")
            if shown:
                total += len(shown)
                where = os.path.relpath(blocks[0][0], ROOT) if blocks else ", ".join(sorted(os.path.relpath(p, ROOT) for p in files)[:2]) or "?"
                print(f"{path}:{line} {head[:-2]} [{where}{'' if blocks else ' no proc'}]")
                for x in shown:
                    print("    ", x)
    print("total", total)


def processing(args, port):
    """START_PROCESSING(SSx, src) in a type's procs, against the subsystems the port's files of the type add it to"""
    by_type = collections.defaultdict(set)
    with open(os.path.join(args.original, "tgstation.dme"), errors="replace") as f:
        compiled = [line.split('"')[1].replace("\\", "/") for line in f if line.startswith("#include")]
    for path in compiled:
        if not path.endswith(".dm") or not any(path.startswith(p) for p in args.prefix):
            continue
        for line, head, body in port_tokens.procs(os.path.join(args.original, path)):
            owner, _ = port_audit.split_proc(head.rstrip("()"))
            for m in re.finditer(r"START_PROCESSING\(\s*(SS\w+)\s*,\s*src\s*\)", body):
                by_type[owner].add((m.group(1), f"{path}:{line}"))
    total = 0
    for owner, subsystems in sorted(by_type.items()):
        blocks, files, chain = port_numbers.scope_text(port, owner, "process")
        text = "\n".join(port.files[p] for p in files) + "\n".join(port.classes[c][1] for c in chain) + "\n".join(t for _, _, t in blocks)
        if not text:
            continue
        ours = set(re.findall(r"\b(SS\w+)\.(?:processing|addObject)", text))
        for ss, where in sorted(subsystems):
            if ss not in ours:
                total += 1
                print(f"{where} {owner}: {ss} (port: {', '.join(sorted(ours)) or 'none'}) [{', '.join(sorted(os.path.relpath(p, ROOT) for p in files)[:2])}]")
    print("total", total)


def config(args, port):
    everywhere = "\n".join(port.files.values())
    total = 0
    for base, _, files in os.walk(os.path.join(args.original, "code/controllers/configuration/entries")):
        for f in sorted(files):
            with open(os.path.join(base, f), errors="replace") as fh:
                text = fh.read()
            for m in re.finditer(r"^/datum/config_entry/(\w+)/(\w+)", text, re.M):
                kind, name = m.groups()
                camel = re.sub(r"_(\w)", lambda x: x.group(1).upper(), name)
                if name.upper() in everywhere or re.search(rf"\b{camel}\b", everywhere, re.I):
                    continue
                total += 1
                print(f"{f}: {kind}/{name}")
    print("total", total)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("original", help="root of the original repository")
    ap.add_argument("kind", choices=["appearance", "traits", "windows", "logs", "processing", "config"])
    ap.add_argument("prefix", nargs="*", default=["code"], help="only files under these paths")
    ap.add_argument("--far", action="store_true", help="also the names found only elsewhere in the type's files")
    args = ap.parse_args()
    port = port_numbers.Port()
    {"processing": processing, "config": config}.get(args.kind, per_proc)(args, port)


if __name__ == "__main__":
    main()
