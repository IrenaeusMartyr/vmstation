#!/usr/bin/env python3
"""Lists what the original's procs call that the port's counterpart doesn't.

For every proc of the original, the counterpart is looked up as port_numbers.py does. Each proc it calls is then looked
for there by name. A name the port hardly ever uses where the original does was given another name here, and is left out
(--renamed lists those instead). MISS is a call found nowhere in the type's files, FAR one found only elsewhere in them.
A listed line is a lead, not a verdict: the port may do it another way.

usage: port_calls.py <original repo root> [path prefix ...] [--far] [--renamed]
"""
import argparse
import collections
import os
import re

import port_audit
import port_constants
import port_numbers
import port_tokens

norm = port_audit.norm
#: the language itself, text, pictures, sounds (compared by other means) and bookkeeping
SKIP = port_numbers.SKIP | set("""add remove cut copy insert join find swap prob rand roll abs sqrt sin cos arctan log del qdel ispath isnum istext
isturf ismob isobj isarea isloc islist isfile hascall call callback procref typeprocref globalprocref globalproc addtimer deltimer
timeleft getturf getdir getdist getstep getsteptowards getstepaway view oview viewers oviewers range orange hearers ohearers
block typesof subtypesof typecacheof newlist params time2text regex replacetextex lowertext uppertext ckey ckeyex html_encode html_decode
url_encode json_decode fexists file file2text text2file fcopy fdel ftp flist walk walkto walktowards walkaway initialize lazyinitlist
lazyadd lazyremove lazylen lazyclearlist lazyaccess lazyor lazycut lazyaddassoc lazyremoveassoc lazyset qdellist qdelnull qdelin
islazylist assertgasses assertgas testing warning usr src callee unset checktick stoplag spanreplace overlaps updateicon
updateoverlays seticon notifyghosts listclearnulls shuffle pickn take englishlist throwerror cmpable sendsignal sortnames getarea text
thetheme capitalize a an the s es p theyre theyve theydo theyhas pthey ptheir pthem pthemselves ptheyre ptheyve phave pare pdo ps
conf configget flooredit varset hascallback""".replace("_", "").split())


def called(code):
    """What the code calls, without type paths and definitions"""
    for m in port_numbers.CALL.finditer(code):
        if code[max(0, m.start() - 1)] in "/#'\"":
            continue
        name = norm(m.group(1))
        if name not in SKIP and len(name) > 2:
            inner, _ = port_numbers.balanced(code, m.end() - 1)
            yield name, " ".join((m.group(0) + inner + ")").split())[:100]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("original", help="root of the original repository")
    ap.add_argument("prefix", nargs="*", default=["code"], help="only files under these paths")
    ap.add_argument("--far", action="store_true", help="also the calls made elsewhere in the type's files")
    ap.add_argument("--renamed", action="store_true", help="list the names that the port says another way")
    args = ap.parse_args()

    port = port_numbers.Port()
    words = {}

    def ours(text):
        k = (len(text), text[:120], text[-80:])
        if k not in words:
            words[k] = {norm(w) for w in re.findall(r"[A-Za-z_]\w*", port_tokens.strip_comments(text))}
        return words[k]

    with open(os.path.join(args.original, "tgstation.dme"), errors="replace") as f:
        compiled = [line.split('"')[1].replace("\\", "/") for line in f if line.startswith("#include")]
    rows, seen, kept = [], collections.Counter(), collections.Counter()
    for path in compiled:
        if not path.endswith(".dm") or "unit_tests" in path:
            continue
        for line, head, body in port_tokens.procs(os.path.join(args.original, path)):
            if not head.endswith("()"):
                continue
            owner, proc = port_audit.split_proc(head[:-2])
            blocks, files, chain = port_numbers.scope_text(port, owner, proc)
            if not blocks and not files and not chain:
                continue
            near = set().union(set(), *(ours(t) for _, _, t in blocks))
            far = set().union(near, *(ours(port.files[p]) for p in files), *(ours(port.classes[c][1]) for c in chain))
            code = port_tokens.lex(re.sub(r"(?m)^\s*#.*$", "", body))[0]
            leads = {}
            for name, said in called(code):
                if name in leads:
                    continue
                seen[name] += 1
                if name in near:
                    kept[name] += 1
                else:
                    leads[name] = ("FAR " if name in far else "MISS", said)
                    if name in far:
                        kept[name] += 0.5
            if leads and any(path.startswith(p) for p in args.prefix):
                rows.append((path, line, head[:-2], blocks, files, leads))
    renamed = {n for n, c in seen.items() if c >= 3 and kept[n] < c * 0.25}
    if args.renamed:
        for n in sorted(renamed, key=lambda n: -seen[n]):
            print(f"{seen[n]:5} {kept[n]:6} {n}")
        return
    total = 0
    for path, line, head, blocks, files, leads in rows:
        shown = [f"{kind} {said}" for name, (kind, said) in leads.items() if name not in renamed and (args.far or kind == "MISS")]
        if shown:
            total += len(shown)
            where = os.path.relpath(blocks[0][0], port_audit.ROOT) if blocks else ", ".join(sorted(os.path.relpath(p, port_audit.ROOT) for p in files)[:2]) or "?"
            print(f"{path}:{line} {head} [{where}{'' if blocks else ' no proc'}]")
            for x in shown:
                print("    ", x)
    print("total", total)


if __name__ == "__main__":
    main()
