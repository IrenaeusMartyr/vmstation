#!/usr/bin/env python3
"""Lists the numbers in the original's procs that the port's counterpart doesn't have.

For every proc of the original, the port's counterpart is looked up: the method of that name on the class registered for
the type, whatever names the proc in its doc comment, and the file the type is defined in. Every call with a number in it
(prob(40), do_after(user, 30), Paralyze(60)), every comparison and every assignment is then looked for there, #defines and
the port's own constants resolved on both sides. Printed are the calls the port makes with other numbers (DIFF) and the
numbers it doesn't have at all (MISS). A listed line is a lead, not a verdict: the port may say it another way.

usage: port_numbers.py <original repo root> [path prefix ...] [--diff]
"""
import argparse
import collections
import os
import re
import warnings

import port_audit
import port_constants
import port_tokens

warnings.simplefilter("ignore", SyntaxWarning)  # "2 (3)" read as an expression
ROOT = port_audit.ROOT
norm = port_audit.norm
NUMBER = re.compile(r"(?<![\w.#])(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)(?![\w])")
CALL = re.compile(r"([A-Za-z_]\w*)\s*\(")
OP = re.compile(r"([A-Za-z_]\w*)\s*(\+=|-=|\*=|/=|<=|>=|==|!=|=|<|>)\s*(-?[\w.]+(?:\s*[*/]\s*[\w.]+)*)(?![\w.(\[])")
#: calls whose numbers aren't behaviour, or were compared by other means (sounds, pictures, text, interface)
SKIP = set("""playsound playsoundlocal visiblemessage audiblemessage list new copytext findtext rgb round text2num num2text
input alert stripped_input browse image icon mutableappearance addoverlay cutoverlays animate matrix turn scale translate
span addtext splittext replacetext locate istype initial isnull length pick max min clamp if while for switch return
to_chat log logadmin messageadmins findtextex href list2params json_encode output winset winget sleep spawn blend
shift crop drawbox scaletoaverage shakecamera flick set_light setlight sound uiinteract open setwindowoptions strippedinput
strippedmultilineinput striphtml copytextchar trim sanitize browserdatumui in else stacktrace crash compiletimeassert
logmessage returnfrequency checkrights checkrightsfor setrunlevel stopsoundchannel clearfullscreen sanitizeinteger loginvestigate investigatelog logcombat logtalk addatomcolour removeatomcolour feedbackadddetails recordfeedback jointext textnum sortlist""".replace("_", "").split())
VARS = set("""pixelx pixely layer alpha dir color iconstate plane maptextx maptexty maptextwidth maptextheight glidesize i j
len dat width height transform screenloc x y z overlays density opacity stat a""".split())


def balanced(text, at):
    """The argument text of the call whose bracket opens at `at`, and where it ends"""
    depth = 0
    for i in range(at, min(len(text), at + 4000)):
        c = text[i]
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth -= 1
            if not depth:
                return text[at + 1 : i], i
    return "", at


def split_args(text):
    out, depth, start = [], 0, 0
    for i, c in enumerate(text):
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth -= 1
        elif c == "," and not depth:
            out.append(text[start:i])
            start = i + 1
    out.append(text[start:])
    return [a.strip() for a in out]


def blank_strings(text):
    """Strings and regular text out, template expressions kept"""
    text = re.sub(r'"(?:\\.|[^"\\\n])*"', '""', text)
    text = re.sub(r"'(?:\\.|[^'\\\n])*'", "''", text)
    return re.sub(r"`(?:\\.|[^`\\])*`", lambda m: " ".join(re.findall(r"\$\{([^{}]*)\}", m.group(0))) or "``", text)


class Side:
    """Reads the numbers out of one language's expressions"""

    def __init__(self, resolve):
        self.resolve = resolve

    def number(self, expr):
        expr = expr.strip()
        if not expr or len(expr) > 80:
            return None
        try:
            named = re.sub(r"(?<![\w.])[A-Za-z_][\w.]*", lambda m: f"({self.resolve(m.group(0))})", expr)
            return round(float(port_constants.arithmetic(named)), 4)
        except (ValueError, SyntaxError, TypeError, ZeroDivisionError, KeyError, OverflowError):
            return None

    def facts(self, code):
        """(name, numbers) of every call, comparison and assignment"""
        for m in CALL.finditer(code):
            name = norm(m.group(1))
            if name in SKIP:
                continue
            inner, _ = balanced(code, m.end() - 1)
            nums = []
            for a in split_args(inner):
                a = re.sub(r"^\w+\s*=\s*(?!=)", "", a)
                if re.match(r"(TIMER|POLL|SLOT|INTERACTION|MOB|MOBILITY|TRAIT)_", a):
                    continue
                for part in (re.split(r"\?|(?<![:\w]):", a) if "?" in a else [a]):
                    v = self.number(part)
                    if v is not None:
                        nums.append(abs(v))
            if nums:
                yield name, tuple(sorted(nums)), code[m.start() : m.start() + len(m.group(0)) + min(len(inner), 90) + 1]
        for m in OP.finditer(code):
            name = norm(m.group(1))
            v = self.number(m.group(3))
            # a flag or an enum member, not an amount
            if not NUMBER.search(m.group(3)) and (m.group(2) in ("=", "==", "!=") or re.search(r"[a-z]", m.group(3))):
                continue
            if name not in VARS and v is not None:
                yield name, (abs(v),), m.group(0)


class Port:
    def __init__(self):
        self.files = {}
        self.constants = collections.defaultdict(set)
        self.blocks = collections.defaultdict(list)  # normalised proc name -> [(file, class or "", text)]
        self.mentions = collections.defaultdict(set)
        self.defines = collections.defaultdict(set)
        self.parents = {}
        self.classes = {}
        self.words = collections.defaultdict(list)
        for tree in ("server/src", "client/src", "shared/src"):
            for path, text in port_constants.sources(os.path.join(ROOT, tree), ".ts"):
                self.files[path] = text
                for t in re.findall(r"/(?:obj|mob|turf|area|datum|atom)(?:/\w+)*", text):
                    self.mentions[t].add(path)
        for path, text in self.files.items():
            self.read(path, text)

    def read(self, path, text):
        for m in re.finditer(r"^(?:export )?(?:const|let) (\w+)(?:\s*:\s*[^=\n]+)?\s*=\s*([^;\n]+);", text, re.M):
            self.constants[m.group(1)].add((path, m.group(2).strip()))
        for m in re.finditer(r"(?<=[\s,])([A-Z][A-Z0-9_]{2,})\s*=\s*([-\d.*/ ()]+)[,;]", text):
            self.constants[m.group(1)].add((path, m.group(2).strip()))
        for m in re.finditer(r"^\s+(?:(?:private|protected|static|readonly|override|public) )*(\w+)(?:\s*:\s*[^=\n]+)?\s*=\s*([-\d.*/ ()]+);", text, re.M):
            self.constants["this." + m.group(1)].add((path, m.group(2).strip()))
        for m in re.finditer(r"enum (\w+) \{(.*?)\n\}", text, re.S):
            for member in re.finditer(r"(\w+)\s*=\s*([^,\n]+)", m.group(2)):
                self.constants[f"{m.group(1)}.{member.group(1)}"].add((path, member.group(2).strip()))
        lines = text.split("\n")
        cls, doc, i = "", [], 0
        while i < len(lines):
            line = lines[i]
            c = port_audit.CLASS_DEF.match(line)
            if c:
                cls = c.group(1)
                self.parents[cls] = (c.group(2) or "").split(".")[-1]
                end = next((k for k in range(i + 1, len(lines)) if lines[k].startswith("}")), len(lines))
                body = "\n".join(lines[i : end + 1])
                self.classes[cls] = (path, body)
                for t in re.findall(r'(?:type|TYPE)\b[^=\n]*= "(/[^"]+)"', body):
                    self.defines[t].add(cls)
            if line.startswith("}"):
                cls = ""
            if re.match(r"\s*/\*\*", line):
                doc = []
                while i < len(lines):
                    doc.append(lines[i])
                    if "*/" in lines[i]:
                        break
                    i += 1
                i += 1
                continue
            head = port_audit.METHOD_DEF.match(line) if cls else None
            head = head or port_audit.FUNC_DEF.match(line) or re.match(r"^(?:export )?(?:const|let) (\w+)\b.*(?:=>|[\[{(])\s*$", line) or re.match(r"^  (?:(?:private|static|readonly|override|protected) )*(\w+)\b[^;]*(?:=>|[\[{(])\s*$", line)
            if head:
                pad = re.match(r"\s*", line).group(0)
                end = i
                if not line.rstrip().endswith(";") or line.count("{") > line.count("}"):
                    end = next((k for k in range(i + 1, len(lines)) if re.match(re.escape(pad) + r"[}\])]", lines[k])), i)
                body = "\n".join(lines[i : end + 1])
                names = {norm(head.group(1))} | {norm(x) for d in doc for x in re.findall(r"(\w+)\(\)", d)}
                for n in names:
                    self.blocks[n].append((path, cls, body))
                doc = []
            elif line.strip():
                doc = []
            i += 1
        for m in port_audit.REGISTER.finditer(text):
            self.defines[m.group(1)].add(m.group(2))

    def value(self, path):
        def resolve(name, depth=0):
            options = self.constants.get(name) or self.constants.get(name.split(".")[-1]) or set()
            if not options or depth > 4:
                raise ValueError(name)
            own = [e for p, e in options if p == path] or [e for _, e in options]
            side = Side(lambda n: resolve(n, depth + 1))
            v = side.number(own[0])
            if v is None:
                raise ValueError(name)
            return v

        return resolve


def named(port, owner):
    """Where the port speaks of a type that has no class there (a status effect, a mutation): the lines that follow its name"""
    if not port.words:
        for path, text in port.files.items():
            lines = text.split("\n")
            for i, line in enumerate(lines):
                for w in set(re.findall(r"[A-Za-z_]\w{3,}", line)):
                    port.words[norm(w)].append((path, i))
    segs = [norm(x) for x in owner.strip("/").split("/")]
    for key in ("".join(segs[-2:]), segs[-1] + segs[-2], segs[-1]) if len(segs) > 1 else segs:
        at = port.words.get(key, ())
        if 0 < len(at) <= 25:
            for path, i in at:
                yield path, "", "\n".join(port.files[path].split("\n")[max(0, i - 6) : i + 70])
            return


def scope_text(port, owner, proc):
    """The text to look in, nearest first: the proc's own counterpart, then the class, then the files of the type"""
    t = owner
    while t and t not in port.defines and t not in port.mentions:
        t = t.rsplit("/", 1)[0]
    exact = owner in port.defines
    if owner and not exact and (t.count("/") < 3 or owner not in port.mentions):
        blocks = list(named(port, owner))
        if blocks:
            return blocks, {b[0] for b in blocks}, set()
        if t.count("/") < 2:
            return [], set(), set()
    classes = set(port.defines.get(t, ())) if t else set()
    chain = set()
    for c in classes:
        while c and c in port.classes and c not in chain:
            chain.add(c)
            c = port.parents.get(c, "")
    files = {port.classes[c][0] for c in classes if c in port.classes} | (port.mentions.get(owner, set()) if owner else set())
    if t and not exact:
        files |= port.mentions.get(t, set()) if t.count("/") > 2 else set()
    name = norm(proc)
    wanted = {"new": ["initialize", "constructor", "new"], "initialize": ["initialize", "constructor"], "del": ["destroy"]}.get(name, [name])
    alike = [b for w in wanted for b in port.blocks.get(w, ())]
    if owner:
        # the type's own method, or a function of its file that the proc became, before one it inherits
        level, blocks = set(classes), []
        while level and not blocks:
            blocks = [b for b in alike if b[1] in level]
            level = {port.parents.get(c, "") for c in level} - {""}
        own = {port.classes[c][0] for c in classes if c in port.classes} or files
        blocks = [b for b in alike if b[0] in own and not b[1]] + blocks
    else:
        blocks = alike
    if not owner:
        files |= {b[0] for b in blocks}
    return blocks, files, {c for c in chain if c in port.classes}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("original", help="root of the original repository")
    ap.add_argument("prefix", nargs="*", default=["code"], help="only files under these paths")
    ap.add_argument("--diff", action="store_true", help="only the calls the port makes with other numbers")
    args = ap.parse_args()

    defines = port_constants.Defines(args.original)

    def define(name):
        if name not in defines.raw:
            raise ValueError(name)
        return defines.value(defines.raw[name][0][0])

    theirs = Side(define)
    port = Port()
    sides, cache = {}, {}

    def ours(path, text):
        k = (path, len(text), text[:80])
        if k not in cache:
            if path not in sides:
                sides[path] = Side(port.value(path))
            code = blank_strings(port_tokens.strip_comments(text))
            facts = collections.defaultdict(set)
            for name, nums, _ in sides[path].facts(code):
                facts[name].add(nums)
            loose = {abs(round(float(x), 4)) for x in NUMBER.findall(code)} | {n for s in facts.values() for t in s for n in t}
            for m in re.finditer(r"(?<![\w.])[A-Z][A-Z0-9_]{2,}\b|\b[\d.]+(?: [*/+] [\d.]+)+", code):
                v = sides[path].number(m.group(0))
                if v is not None:
                    loose.add(abs(v))
            cache[k] = (facts, loose)
        return cache[k]

    with open(os.path.join(args.original, "tgstation.dme"), errors="replace") as f:
        compiled = [line.split('"')[1].replace("\\", "/") for line in f if line.startswith("#include")]
    total = 0
    for path in compiled:
        if not path.endswith(".dm") or not any(path.startswith(p) for p in args.prefix):
            continue
        for line, head, body in port_tokens.procs(os.path.join(args.original, path)):
            if not head.endswith("()"):
                continue
            owner, proc = port_audit.split_proc(head[:-2])
            blocks, files, chain = scope_text(port, owner, proc)
            if not blocks and not files and not chain:
                continue
            near = [ours(p, t) for p, _, t in blocks]
            far = [ours(p, port.files[p]) for p in files] + [ours(*port.classes[c]) for c in chain]
            code = re.sub(r"(\d)\s*(SECONDS?|MINUTES?|HOURS?)\b", lambda m: f"{m.group(1)}*{port_constants.UNITS[m.group(2)]}", port_tokens.lex(re.sub(r"(?m)^\s*#.*$", "", body))[0])
            found = []
            for name, nums, said in theirs.facts(code):
                want = collections.Counter(n for n in nums if n not in (0, 1))
                if not want or any(n >= 1e30 for n in want):
                    continue
                same = [s for facts, _ in near for s in facts.get(name, ())]
                wide = same or [s for facts, _ in far for s in facts.get(name, ())]
                if any(not want - collections.Counter(s) for s in wide):
                    continue
                loose = set().union(*(l for _, l in near)) if near else set().union(set(), *(l for _, l in far))
                if all(n in loose for n in want):
                    continue
                shown = " ".join(said.split())[:110]
                if same:
                    found.append(f"DIFF {shown}   ours: {sorted(set(same))[:6]}")
                elif not args.diff:
                    anywhere = set().union(set(), *(l for _, l in far))
                    found.append(f"{'MISS' if any(n not in anywhere for n in want) else 'FAR '} {shown}")
            if found:
                total += len(found)
                where = os.path.relpath(blocks[0][0], ROOT) if blocks else ", ".join(sorted(os.path.relpath(p, ROOT) for p in files)[:2]) or "?"
                print(f"{path}:{line} {head[:-2]} [{where}{'' if blocks else ' no proc'}]")
                for x in dict.fromkeys(found):
                    print("    ", x)
    print("total", total)


if __name__ == "__main__":
    main()
