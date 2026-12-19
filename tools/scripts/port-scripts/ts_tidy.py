#!/usr/bin/env python3
"""Tidies transliterated TypeScript in place: spaces around binary arithmetic and comparison operators, a space after // in
comments, and trailing whitespace. Strings, template literals and comments are left alone.

Usage: python3 ts_tidy.py <file.ts> [...]
"""
import re
import sys

OPERAND_END = re.compile(r"[\w)\]]$")
OPERAND_START = re.compile(r"^[\w(.\[!]")
COMPARISON = re.compile(r"(?<=[\w)\]])\s*(===|!==|>=|<=)\s*(?=[\w(!\[-])")


def tidy_code(code: str) -> str:
    """Spaces around * / + - % and the comparisons between two operands"""
    code = COMPARISON.sub(r" \1 ", code)
    out = ""
    i = 0
    while i < len(code):
        c = code[i]
        op = None
        for cand in ("**", "*", "/", "+", "-", "%"):
            if code.startswith(cand, i):
                op = cand
                break
        if op and not code.startswith(op + "=", i) and not code.startswith("++", i) and not code.startswith("--", i):
            left = out.rstrip()
            right = code[i + len(op):].lstrip()
            if (op in ("+", "-") and (code[i - 1:i] in ("+", "-"))) or not left or not right:
                out += c
                i += 1
                continue
            if OPERAND_END.search(left) and OPERAND_START.match(right) and not re.search(r"\be$", left):
                out = left + " " + op + " "
                i += len(op)
                while i < len(code) and code[i] == " ":
                    i += 1
                continue
        out += c
        i += 1
    return out


def tidy_line(line: str) -> str:
    """Tidies the code parts of a line, skipping strings and comments"""
    out = ""
    code = ""
    i = 0
    while i < len(line):
        c = line[i]
        if c in "\"'`":
            out += tidy_code(code)
            code = ""
            j = i + 1
            while j < len(line) and line[j] != c:
                j += 2 if line[j] == "\\" else 1
            out += line[i:j + 1]
            i = j + 1
            continue
        if line.startswith("//", i):
            out += tidy_code(code)
            code = ""
            comment = line[i + 2:]
            out += "// " + comment.lstrip() if comment.strip() else "//"
            return out.rstrip()
        if line.startswith("/*", i):
            out += tidy_code(code)
            code = ""
            j = line.find("*/", i)
            j = len(line) if j < 0 else j + 2
            out += line[i:j]
            i = j
            continue
        code += c
        i += 1
    out += tidy_code(code)
    return out.rstrip()


def main() -> None:
    for path in sys.argv[1:]:
        lines = open(path).read().split("\n")
        open(path, "w").write("\n".join(tidy_line(l) for l in lines))


if __name__ == "__main__":
    main()
