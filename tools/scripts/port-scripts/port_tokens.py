#!/usr/bin/env python3
"""Lists what each proc of the original mentions that the port never does.

For every file tgstation.dme compiles, each proc's body is broken into identifiers, messages, and icon, sound and type
paths. Those found nowhere in the TypeScript (or, for messages and paths, in server/data either) are printed under the
proc, so a reader knows where to look first. A listed word is a lead, not a verdict: the port may say it another way.

usage: port_tokens.py <original repo root> [path prefix ...] [--min N] [--count]
"""
import argparse
import collections
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))

IDENT = re.compile(r"[A-Za-z_]\w*")
WORDS = re.compile(r"[a-z0-9']+")
PATH = re.compile(r"'([^']+\.(?:ogg|dmi|wav|mid|png))'")
TYPEPATH = re.compile(r"(?<![\w\])<])/(?:obj|mob|turf|area|datum|effect)(?:/\w+)+")
COMMON = set("""src usr var proc if else for in to step return new null true false list istype isnull not as anything while
do switch set name category hidden world log time continue break goto sleep spawn del qdel prob pick rand round min max abs
text num step len the a an of args arglist typesof subtypesof locate view range oview orange viewers hearers get_turf
initial text2num num2text text2path findtext copytext length replacetext lowertext uppertext json_encode json_decode
add_fingerprint addtimer callback proc_ref type_proc_ref global_proc_ref span_notice mutable_appearance image icon
compiletime_assert todo""".split())


def norm(s):
    return s.replace("_", "").lower()


def strip_comments(text):
    text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
    out = []
    for line in text.split("\n"):
        # a // inside a string (a url) isn't a comment
        i, q = 0, False
        while i < len(line):
            c = line[i]
            if c == "\\":
                i += 2
                continue
            if c == '"':
                q = not q
            elif not q and line.startswith("//", i):
                line = line[:i]
                break
            i += 1
        out.append(line)
    return "\n".join(out)


HEAD = re.compile(r"^(/[A-Za-z_][\w/]*)\s*\(")


def procs(path):
    """(line number, proc path, body text) for each proc written at the margin, and for the vars between them"""
    lines = strip_comments(open(path, encoding="utf-8", errors="replace").read()).split("\n")
    cur, body, at = None, [], 0
    for n, line in enumerate(lines, 1):
        if line and not line[0].isspace() and not line.startswith("#"):
            if cur:
                yield at, cur, "\n".join(body)
            m = HEAD.match(line)
            cur, body, at = (m.group(1) + "()" if m else line.strip()), [line[m.end():] if m else ""], n
        elif cur:
            body.append(line)
    if cur:
        yield at, cur, "\n".join(body)


def lex(body):
    """Splits a body into its code, with the strings taken out, and the strings' text, interpolations marked with \\0"""
    code, texts, i = [], [], 0

    def string(i, end):
        buf = []
        while i < len(body):
            c = body[i]
            if c == "\\":
                m = re.compile(r"\\(improper|proper|the|The|an?|An?|n|t|s|th|.|$)", re.S).match(body, i)
                buf.append(m.group(1) if m.group(1) in "\"'" else " ")
                i = m.end()
            elif body.startswith(end, i):
                i += len(end)
                break
            elif c == "[":
                buf.append("\0")
                i = scan(i + 1, "]")
            else:
                buf.append(c)
                i += 1
        texts.append("".join(buf))
        return i

    def scan(i, end):
        depth = 0
        code.append(" ")
        while i < len(body):
            c = body[i]
            if body.startswith('{"', i):
                i = string(i + 2, '"}')
            elif c == '"':
                i = string(i + 1, '"')
            elif c == "'" and (m := re.compile(r"'[^'\n]*'").match(body, i)):
                code.append(m.group(0))
                i = m.end()
            else:
                if c == end and not depth:
                    return i + 1
                depth += (c == "[") - (c == "]")
                code.append(c)
                i += 1
        return i

    scan(0, "")
    return "".join(code), [x for t in texts for x in re.split(r"\0", re.sub(r"<[^<>]*>", "\0", t))]


def corpus():
    src, text = collections.Counter(), []
    for d in ("server/src", "client/src", "shared/src"):
        for base, _, files in os.walk(os.path.join(ROOT, d)):
            for f in files:
                if f.endswith((".ts", ".css")):
                    t = open(os.path.join(base, f), encoding="utf-8").read()
                    text.append(t)
                    src.update(norm(x) for x in IDENT.findall(t))
    data = []
    for base, dirs, files in os.walk(os.path.join(ROOT, "server/data")):
        dirs[:] = [x for x in dirs if x not in ("runtime", "maps", "logs")]
        for f in files:
            if f.endswith((".json", ".txt", ".html", ".toml")):
                data.append(open(os.path.join(base, f), encoding="utf-8", errors="replace").read())
    raw = "\n".join(text) + "\n" + "\n".join(data)
    plain = re.sub(r"\\[nt\"'`]", lambda m: " " if m.group(0)[1] in "nt" else m.group(0)[1], raw)
    plain = re.sub(r"<[^<>\n]*>", " ", plain)
    # every run of three words, which is enough to tell whether a message is there, and quick to look up
    w = WORDS.findall(plain.lower())
    paths = {re.sub(r"\d+$", "", os.path.splitext(x)[0].rstrip("$")) for x in re.findall(r"(?:icons|sound)/[\w/.-]+", raw)}
    types = set(re.findall(r"/(?:obj|mob|turf|area|datum|effect)(?:/\w+)+", raw))
    return src, types, set(zip(w, w[1:], w[2:])), paths


def known(ident, src):
    """Whether the port has the identifier, or the part of a SCREAMING one that tells it apart (Trait.Holy for TRAIT_HOLY)"""
    if norm(ident) in src:
        return True
    if not ident.isupper():
        return False
    parts = ident.split("_")
    return any(len(t := "".join(parts[i:]).lower()) > 2 and t in src for i in range(1, len(parts)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("original")
    ap.add_argument("prefix", nargs="*")
    ap.add_argument("--min", type=int, default=1)
    ap.add_argument("--count", action="store_true")
    a = ap.parse_args()
    src, types, said, art = corpus()
    seen = set()
    files = []
    for line in open(os.path.join(a.original, "tgstation.dme"), errors="replace"):
        m = re.match(r'#include "(.*\.dm)"', line.strip())
        if m:
            files.append(m.group(1).replace("\\", "/"))
    for f in files:
        if a.prefix and not any(f.startswith(p) for p in a.prefix):
            continue
        out, total = [], 0
        for n, name, body in procs(os.path.join(a.original, f)):
            # verb descriptions and stack traces are for the codebase's own eyes
            code, pieces = lex(re.sub(r'(?:set desc = |CRASH\(|stack_trace\(|WARNING\(|log_world\()".*', "", body))
            msgs = []
            for piece in pieces:
                if "window=" in piece:
                    continue
                w = WORDS.findall(piece.lower())
                if any(t not in said for t in zip(w, w[1:], w[2:])):
                    msgs.append(" ".join(piece.split()))
            paths = [p for p in PATH.findall(code) if re.sub(r"\d+$", "", os.path.splitext(p)[0]) not in art]
            named = (p for p in TYPEPATH.findall(code) if not p.endswith(("/proc", "/verb")))
            paths += [p for p in named if p not in seen and not seen.add(p) and p not in types]
            rest = re.sub(r"'[^']*'", "", code)
            rest = re.sub(r"(?<!\w)/?\w+(?:/\w+)+", lambda m: m.group(0).split("/")[-1] if "var/" in m.group(0) else " ", rest)
            local = set(re.findall(r"var/(?:\w+/)*(\w+)", code))
            ids = [x for x in dict.fromkeys(IDENT.findall(rest)) if not known(x, src) and x.lower() not in COMMON and len(x) > 2 and norm(x) not in seen]
            if name.endswith("()"):
                ids = [x for x in ids if x not in local]
                own = name[:-2].split("/")[-1]
                if norm(own) not in src and norm(own) not in seen and own not in ("New",):
                    ids.insert(0, f"{own}()")
            seen.update(norm(x.strip("()")) for x in ids)
            found = [f"id: {', '.join(ids)}"] if ids else []
            found += [f"path: {p}" for p in dict.fromkeys(paths)] + [f"msg: {m}" for m in dict.fromkeys(msgs)]
            k = len(ids) + len(paths) + len(msgs)
            if k >= a.min:
                total += k
                out.append((n, name, found))
        if not out:
            continue
        print(f"== {f} ({total})")
        if not a.count:
            for n, name, found in out:
                print(f"  {n} {name}")
                for x in found:
                    print(f"      {x}")


if __name__ == "__main__":
    main()
