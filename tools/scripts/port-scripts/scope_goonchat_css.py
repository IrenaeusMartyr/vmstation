import re, sys
src, theme, out = sys.argv[1], sys.argv[2], sys.argv[3]
css = open(src, encoding="utf-8", errors="replace").read()
root = f".chat-output.{theme}"
res = [f"/* {src.split('/')[-1]} from goonchat, scoped to the chat output ({theme}): the body's rules on the scrolling\n * body, fixed positions held to the chat output. Generated; edit the original's file and regenerate */\n"]
i = 0
n = len(css)
def scope(sel):
    sel = sel.strip()
    if sel in ("html", "body"): return f"{root} .chat-body"
    return f"{root} {sel}"
while i < n:
    m = re.compile(r"\s*(/\*.*?\*/)", re.S).match(css, i)
    if m: res.append(m.group(1) + "\n"); i = m.end(); continue
    j = css.find("{", i)
    if j < 0: break
    head = css[i:j].strip()
    if head.startswith("@"):
        depth = 0; k = j
        while True:
            if css[k] == "{": depth += 1
            elif css[k] == "}":
                depth -= 1
                if depth == 0: break
            k += 1
        res.append(head + " " + css[j:k+1] + "\n"); i = k + 1; continue
    k = css.find("}", j)
    body = css[j+1:k].replace("position: fixed", "position: absolute")
    sels = ", ".join(scope(s) for s in head.split(","))
    res.append(f"{sels} {{{body}}}\n"); i = k + 1
open(out, "w").write("".join(res))
