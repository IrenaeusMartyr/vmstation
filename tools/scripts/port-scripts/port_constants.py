#!/usr/bin/env python3
"""Lists the port's constants whose value isn't the one the original's #define of that name has.

Compares UPPER_CASE constants, constants whose doc comment or trailing comment names a #define, and enum members. The
port keeps times in milliseconds and DM in deciseconds, so a time define (one written with SECONDS, MINUTES or HOURS, or
named like a time) matches a constant a hundred times it. Names that mean something else in the port are listed too:
each line is a lead to look at.

usage: port_constants.py <original repo root>
"""
import argparse
import collections
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
UNITS = {"SECOND": 10, "SECONDS": 10, "MINUTE": 600, "MINUTES": 600, "HOUR": 36000, "HOURS": 36000}
ARITHMETIC = re.compile(r"[\d\s.+\-*/()<>|&~e_]+")

UPPER = re.compile(r"(?<![.\w])([A-Z][A-Z0-9_]{3,})\s*(?::\s*number)?\s*=\s*([^,;\n=]+?)\s*[,;\n]")
DOCUMENTED = re.compile(r"/\*\* ([A-Z][A-Z0-9_]{4,})\b[^\n]*\*/\s*\n\s*(?:(?:export|private|static|readonly|override|protected|const|let) )*\w+(?::\s*number)?\s*=\s*([^,;\n]+)")
TRAILING = re.compile(r"=\s*([\d.]+)[,;]?\s*// ([A-Z][A-Z0-9_]{4,})\b")
ENUM = re.compile(r"enum (\w+) \{(.*?)\n\}", re.S)
TIME_NAME = re.compile(r"TIME|DELAY|COOLDOWN|DURATION|PERIOD|INTERVAL|LIFESPAN|LIFETIME|WAIT|TIMEOUT|_CD_")
TIME_EXPR = re.compile(r"\b(?:SECONDS?|MINUTES?|HOURS?|DS2TICKS|TICKS2DS)\b")


def sources(root, ending):
    for base, _, names in os.walk(root):
        for name in sorted(names):
            if name.endswith(ending):
                path = os.path.join(base, name)
                with open(path, encoding="utf-8", errors="replace") as f:
                    yield path, f.read()


def key(name):
    return name.replace("_", "").lower()


class Defines:
    def __init__(self, root):
        self.raw = {}
        self.byKey = collections.defaultdict(set)
        for path, text in sources(os.path.join(root, "code"), ".dm"):
            for n, line in enumerate(text.split("\n"), 1):
                m = re.match(r"\s*#define\s+([A-Za-z_]\w+)\s+(.+?)\s*(?://.*|/\*.*)?$", line)
                if m:
                    self.raw.setdefault(m.group(1), []).append((m.group(2), f"{os.path.basename(path)}:{n}"))
                    self.byKey[key(m.group(1))].add(m.group(1))

    def value(self, expr, depth=0):
        expr = re.sub(r"([\d)])\s*(SECONDS?|MINUTES?|HOURS?)\b", lambda m: f"{m.group(1)}*{UNITS[m.group(2)]}", expr)

        def named(m):
            if depth > 6 or m.group(0) not in self.raw:
                raise ValueError(m.group(0))
            return f"({self.value(self.raw[m.group(0)][0][0], depth + 1)})"

        return arithmetic(re.sub(r"\b[A-Za-z_]\w*", named, expr))

    def values(self, name):
        for define in sorted(self.byKey.get(key(name), ())):
            for expr, where in self.raw[define]:
                try:
                    yield self.value(expr), define, where, bool(TIME_NAME.search(define) or TIME_EXPR.search(expr))
                except (ValueError, SyntaxError, TypeError, ZeroDivisionError):
                    pass


def arithmetic(expr):
    if not ARITHMETIC.fullmatch(expr):
        raise ValueError(expr)
    return eval(expr.replace("_", ""), {"__builtins__": {}})  # digits and operators only


def constants(text):
    for m in UPPER.finditer(text):
        yield m.start(), m.group(1), m.group(2)
    for m in DOCUMENTED.finditer(text):
        yield m.start(), m.group(1), m.group(2)
    for m in TRAILING.finditer(text):
        yield m.start(), m.group(2), m.group(1)
    for m in ENUM.finditer(text):
        for member in re.finditer(r"(\w+)\s*=\s*([^,\n]+)", m.group(2)):
            at = m.start(2) + member.start()
            yield at, member.group(1), member.group(2)
            yield at, m.group(1) + member.group(1), member.group(2)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("original", help="root of the original repository")
    defines = Defines(ap.parse_args().original)
    seen = set()
    for tree in ("server/src", "shared/src", "client/src"):
        for path, text in sources(os.path.join(ROOT, tree), ".ts"):
            for at, name, expr in constants(text):
                try:
                    value = arithmetic(expr.strip())
                except (ValueError, SyntaxError, TypeError, ZeroDivisionError):
                    continue
                theirs = list(defines.values(name))
                if not theirs or any(abs(value - t[0]) < 1e-6 or (t[3] and abs(value - t[0] * 100) < 1e-6) for t in theirs):
                    continue
                line = f"{os.path.relpath(path, ROOT)}:{text.count(chr(10), 0, at) + 1} {name} = {value}"
                if line not in seen:
                    seen.add(line)
                    print(line, " original:", ", ".join(f"{v} ({define}, {where})" for v, define, where, _ in theirs[:2]))


if __name__ == "__main__":
    main()
