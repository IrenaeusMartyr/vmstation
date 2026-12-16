#!/usr/bin/env python3
"""Lists the messages of each proc of the original that the port's own version of the proc doesn't say.

port_tokens.py asks whether a message is anywhere in the port. This one asks whether it is where it belongs: in a file
that mentions the proc's type, or defines a function of its name. That finds the procs that were ported in a shortened
form, whose words also turn up somewhere else. Each message is printed with the port's closest line and how much of it is
there. A listed message is a lead, not a verdict: it may be put together from pieces, or not apply outside BYOND.

usage: port_messages.py <original repo root> [path prefix ...] [--match 0.67]
"""
import argparse
import collections
import os
import re

import port_tokens

ROOT = port_tokens.ROOT
WORDS = re.compile(r"[a-z0-9']+")
TYPES = re.compile(r"/(?:obj|mob|turf|area|datum|effect|client)(?:/\w+)+")
CALLS = re.compile(r"(\w+)\(\)")
DEFINITIONS = re.compile(r"(?:function|const|^\s+(?:override |async |private |static |get )*)\s*(\w+)\s*(?:=|\()", re.M)
# what never reaches a player: verb settings and the developers' own errors
SETTINGS = re.compile(r'(?:set desc = |set name = |set category = |CRASH\(|stack_trace\(|WARNING\(|testing\(|log_world\()".*')
SKIPPED = ("code/__DEFINES", "code/modules/unit_tests", "code/modules/tgs")
STOP = set("the a an of to is are you your it in on and for with this that s t be has have been was from by at as i not no can".split())
# a function defined in more files than this says nothing about where a proc went
COMMON_NAME = 25


def words(text):
    text = re.sub(r"\\[nt]", " ", text).replace("\\'", "'").replace('\\"', '"')
    return WORDS.findall(re.sub(r"</?[a-zA-Z][^<>\n]*>", " ", text).lower())


def phrase(found):
    return f" {' '.join(found)} "


class Port:
    def __init__(self):
        self.text = {}
        self.types = collections.defaultdict(set)
        self.names = collections.defaultdict(set)
        self.lines = []
        self.lines_with = collections.defaultdict(set)
        for tree in ("server/src", "client/src", "shared/src"):
            for base, _, files in os.walk(os.path.join(ROOT, tree)):
                for name in files:
                    if name.endswith(".ts"):
                        self.read(os.path.join(base, name))

    def read(self, path):
        source = open(path, encoding="utf-8").read()
        self.text[path] = phrase(words(re.sub(r"\$\{[^{}]*\}", " | ", source))) + phrase(words(source))
        for path_type in TYPES.findall(source):
            self.types[path_type].add(path)
        for name in CALLS.findall(source) + DEFINITIONS.findall(source):
            self.names[port_tokens.norm(name)].add(path)
        for number, line in enumerate(source.split("\n"), 1):
            index = len(self.lines)
            self.lines.append(f"{os.path.relpath(path, ROOT)}:{number}")
            for word in set(words(line)):
                self.lines_with[word.replace("'", "")].add(index)

    def homes(self, proc_type, name):
        """The files a proc may have gone to: those with its type, or the nearest parent that has any, or its name"""
        files = set()
        while proc_type.count("/") >= 2 and not files:
            files |= self.types.get(proc_type, set())
            proc_type = proc_type.rsplit("/", 1)[0]
        named = self.names.get(port_tokens.norm(name), set())
        return files | named if len(named) < COMMON_NAME or not files else files

    def says(self, files, found):
        whole = phrase(found)
        pairs = [phrase(pair) for pair in zip(found, found[1:])]
        for path in files:
            text = self.text[path]
            # or with its words in another arrangement: nearly every pair of them is in the file
            if whole in text or len(pairs) >= 3 and sum(pair in text for pair in pairs) >= 0.8 * len(pairs):
                return True
        return False

    def closest(self, found):
        content = [w.replace("'", "") for w in dict.fromkeys(found) if w not in STOP]
        if not content:
            return None
        hits = collections.Counter(index for word in content for index in self.lines_with.get(word, ()))
        if not hits:
            return 0, "nowhere"
        index, count = hits.most_common(1)[0]
        return count / len(content), self.lines[index]


def is_message(piece):
    found = words(piece)
    if not any(len(w) > 2 and w.isalpha() for w in found):
        return False
    # icon states, ids, links and markup
    return not re.fullmatch(r"[\w-]+", piece.strip()) and not re.search(r"[{};=]|href|window=|src\?", piece)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("original")
    parser.add_argument("prefixes", nargs="*")
    parser.add_argument("--match", type=float, default=0.67, help="leave out messages whose closest line has this much of them")
    args = parser.parse_args()
    port = Port()
    for line in open(os.path.join(args.original, "tgstation.dme"), errors="replace"):
        included = re.match(r'#include "(.*\.dm)"', line.strip())
        path = included.group(1).replace("\\", "/") if included else ""
        if not path or path.startswith(SKIPPED) or args.prefixes and not path.startswith(tuple(args.prefixes)):
            continue
        for number, name, body in port_tokens.procs(os.path.join(args.original, path)):
            if not name.endswith("()"):
                continue
            *parents, own = name[:-2].split("/")
            homes = port.homes("/".join(p for p in parents if p not in ("proc", "verb")), own)
            leads = []
            for piece in port_tokens.lex(SETTINGS.sub("", body))[1]:
                if not is_message(piece) or port.says(homes, words(piece)):
                    continue
                best = port.closest(words(piece))
                if best and best[0] < args.match:
                    leads.append((*best, " ".join(piece.split())))
            if leads:
                print(f"{path}:{number} {name}")
                for share, where, message in leads:
                    print(f"  {share:.0%} {where}  {message}")


if __name__ == "__main__":
    main()
