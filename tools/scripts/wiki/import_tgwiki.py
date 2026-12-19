#!/usr/bin/env python3
"""
imports the 2019 /tg/station wiki (from the wayback machine) into wiki/tg2019/.

  python3 tools/scripts/wiki/import_tgwiki.py [--max 300] [--cache DIR] [--pages A,B,C] [--force]

the original wiki text is CC BY-SA 3.0 (tgstation13.org wiki contributors), so the imported pages keep that
license and say where they came from. images are the 2019 sprites the wiki used, downloaded once.
the imported pages are the wiki now: they get edited in place as the game changes, so this script never
overwrites a page that's already there (--force does, and throws those edits away). it only needs to run
again to fill gaps (--pages A,B,C). be nice to archive.org, it sleeps between requests.

  python3 tools/scripts/wiki/import_tgwiki.py --live A,B,C [--force]

pages the archive never saved come from the live wiki's own history instead: the revision that stood on the
snapshot's date, with its markup put back the way 2019's was

  python3 tools/scripts/wiki/import_tgwiki.py --redirects

the wiki's redirects, for every link here that leads to no page: they go in index.json
"""
import html
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
OUT = os.path.join(ROOT, "wiki", "tg2019")
SNAPSHOT = "20190901000000"
BASE = "https://tgstation13.org"
SEEDS = [
    "Main_Page", "New_Players", "Jobs", "Guides", "Objects", "Locations", "Maps", "Game_Mode", "Rules", "Space_Law",
    "What_is_SS13", "Backstory", "Frequently_Asked_Questions", "Administrators", "Reporting_Issues",
]
# namespaces/pages we don't want (tgmc is a different game, special pages are dynamic)
SKIP = re.compile(r"^(TGMC|Special|Talk|User|User_talk|File|Template|Category|MediaWiki|Help|.*_talk)(:|$)|index\.php")


def wayback(url):
    return "https://web.archive.org/web/%sid_/%s" % (SNAPSHOT, url)


def fetch(url, cache, binary=False):
    key = re.sub(r"[^\w.-]", "_", url)[-180:]
    path = os.path.join(cache, key)
    if os.path.exists(path):
        with open(path, "rb") as f:
            data = f.read()
        return data if binary else data.decode("utf-8", "replace")
    for attempt in range(4):
        try:
            req = urllib.request.Request(wayback(url), headers={"User-Agent": "Mozilla/5.0 (wiki importer)"})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            break
        except Exception as e:  # archive.org gets grumpy sometimes. wait and try again
            if getattr(e, "code", None) == 404:  # not archived, no point asking again
                print("   warning: %s: not archived" % url)
                return None
            if attempt == 3:
                print("   error: %s: %s" % (url, e))
                return None
            time.sleep(5 * (attempt + 1))
    with open(path, "wb") as f:
        f.write(data)
    time.sleep(0.3)
    return data if binary else data.decode("utf-8", "replace")


def page_name(href):
    """/wiki/Guide_to_chemistry#Foo -> Guide_to_chemistry (or None if its not a wiki article link)"""
    m = re.match(r"^(?:https?://tgstation13\.org)?/wiki/+([^?#]+)", href)
    if not m:
        return None
    name = urllib.parse.unquote(m.group(1)).replace(" ", "_")
    if SKIP.match(name) or name.startswith("/") or name.startswith("images"):
        return None
    return name


def extract(doc):
    """the rendered article body, minus edit links and scripts"""
    start = doc.find('<div id="mw-content-text"')
    if start < 0:
        return None, None
    start = doc.find(">", start) + 1
    end = doc.find('<div class="printfooter">', start)
    body = doc[start:end if end > 0 else len(doc)]
    body = re.sub(r"<script.*?</script>", "", body, flags=re.S)
    body = re.sub(r"<noscript>.*?</noscript>", "", body, flags=re.S)
    body = re.sub(r"<!--.*?-->", "", body, flags=re.S)
    body = re.sub(r'<span class="mw-editsection">.*?</span>\s*</span>', "", body, flags=re.S)
    body = re.sub(r'<span class="mw-editsection">.*?</span>', "", body, flags=re.S)
    m = re.search(r'<h1 id="firstHeading"[^>]*>(.*?)</h1>', doc, flags=re.S)
    title = html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip() if m else None
    cats = re.findall(r'<a href="/wiki/Category:([^"]+)"', doc[doc.find('id="catlinks"'):] if 'id="catlinks"' in doc else "")
    # stick the categories on the end as a comment the builder can read
    if cats:
        body += "\n<!-- categories: %s -->" % "|".join(urllib.parse.unquote(c).replace("_", " ") for c in cats)
    return title, body


def main():
    max_pages = int(sys.argv[sys.argv.index("--max") + 1]) if "--max" in sys.argv else 300
    cache = sys.argv[sys.argv.index("--cache") + 1] if "--cache" in sys.argv else os.path.join(ROOT, ".wiki-import-cache")
    os.makedirs(cache, exist_ok=True)
    os.makedirs(os.path.join(OUT, "pages"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "images"), exist_ok=True)

    # --pages A,B,C: just those pages, no crawling (for filling gaps later)
    only = sys.argv[sys.argv.index("--pages") + 1].split(",") if "--pages" in sys.argv else None
    seeds = only or SEEDS
    queue = [(s, 0) for s in seeds]
    seen = set(seeds)
    titles = {}
    images = {}
    done = 0
    while queue and done < max_pages:
        name, depth = queue.pop(0)
        doc = fetch("%s/wiki/%s" % (BASE, urllib.parse.quote(name)), cache)
        if not doc:
            continue
        # redirects: the wayback copy is the target page, the canonical link says its real name
        canon = re.search(r'<link rel="canonical" href="[^"]*/wiki/([^"]+)"', doc)
        real = urllib.parse.unquote(canon.group(1)) if canon else name
        title, body = extract(doc)
        if not body:
            continue
        if real != name:
            titles[name] = {"redirect": real}
            if real in seen:
                continue
            seen.add(real)
            name = real
        done += 1
        print("[%d] %s" % (done, name))
        titles[name] = {"title": title or name.replace("_", " ")}

        # links to more pages: crawl one level past the seeds (the navigation hubs go two)
        hub = name in seeds
        for href in re.findall(r'href="([^"]+)"', body):
            target = page_name(html.unescape(href))
            if not only and target and target not in seen and (depth < 1 or (hub and depth < 2)):
                seen.add(target)
                queue.append((target, depth + 1))

        # images: download the 2019 originals (a few at a time) and point at our copy
        def local(src):
            url = src if src.startswith("http") else BASE + src
            url = re.sub(r"^https?://web\.archive\.org/web/\d+(?:im_|id_)?/", "", url)
            return url, re.sub(r"[^\w.\-]", "_", urllib.parse.unquote(url.rsplit("/", 1)[-1]))
        wanted = {}
        for src in re.findall(r'src="([^"]+\.(?:png|gif|jpg|jpeg|PNG|GIF|JPG))"', body):
            url, fn = local(html.unescape(src))
            if fn not in images:
                wanted[fn] = url

        for fn, url in wanted.items():
            images[fn] = url
        body = re.sub(r'src="([^"]+\.(?:png|gif|jpg|jpeg|PNG|GIF|JPG))"', lambda m: 'src="/wiki/images/%s"' % local(html.unescape(m.group(1)))[1], body)
        body = re.sub(r'\s(srcset|data-file-width|data-file-height)="[^"]*"', "", body)
        # links: keep /wiki/Name, drop the tg host, file pages go to the image
        body = re.sub(r'href="(?:https?://tgstation13\.org)?/wiki/+File:([^"]+)"', lambda m: 'href="/wiki/images/%s"' % re.sub(r"[^\w.\-]", "_", urllib.parse.unquote(m.group(1))), body)
        body = re.sub(r'href="https?://tgstation13\.org/wiki/+', 'href="/wiki/', body)
        body = re.sub(r'href="/wiki//index\.php\?title=([^&"]+)&amp;action=edit&amp;redlink=1"', r'href="/wiki/\1" class="new"', body)
        body = body.replace('href="/wiki//', 'href="/wiki/')
        dest = os.path.join(OUT, "pages", name.replace("/", "_") + ".html")
        if os.path.exists(dest) and "--force" not in sys.argv:
            print("keeping %s, it's been edited since (--force to replace it)" % name)
            continue
        with open(dest, "w") as f:
            f.write("<!-- imported from %s/wiki/%s (wayback %s). CC BY-SA 3.0, /tg/station 13 wiki contributors -->\n" % (BASE, name, SNAPSHOT))
            f.write(body)
        save_index(titles, images)
    save_index(titles, images)
    print("imported %d pages, %d images referenced" % (done, len(images)))


def save_index(titles, images):
    old_titles = {}
    if os.path.exists(os.path.join(OUT, "index.json")):
        with open(os.path.join(OUT, "index.json")) as f:
            old_titles = json.load(f)
    old_titles.update(titles)
    with open(os.path.join(OUT, "index.json"), "w") as f:
        json.dump(old_titles, f, indent=1, sort_keys=True)
    # images get downloaded separately (archive.org is slow and grumpy), the builder links the archived
    # copy for anything we don't have locally yet
    old = {}
    if os.path.exists(os.path.join(OUT, "images.json")):
        with open(os.path.join(OUT, "images.json")) as f:
            old = json.load(f)
    old.update(images)
    with open(os.path.join(OUT, "images.json"), "w") as f:
        json.dump(old, f, indent=1, sort_keys=True)


MAX_LOCAL_IMAGE = 150_000


def download_images(cache):
    """python3 import_tgwiki.py --images: fetch every referenced image we don't have yet, slowly"""
    with open(os.path.join(OUT, "images.json")) as f:
        images = json.load(f)
    got = 0
    for fn, url in sorted(images.items()):
        dst = os.path.join(OUT, "images", fn)
        if os.path.exists(dst):
            continue
        data = fetch(url, cache, binary=True)
        # big screenshots stay on the archive (the builder links them), the repo only keeps the small stuff
        if data and not data.lstrip().startswith(b"<") and len(data) <= MAX_LOCAL_IMAGE:
            with open(dst, "wb") as f:
                f.write(data)
            got += 1
            time.sleep(1.5)
    print("downloaded %d images" % got)


# ---- the live wiki ----
# A page the archive never saved is still in the wiki's own history: the API gives the revision that stood on the
# snapshot's date, rendered by today's mediawiki, and modernize() puts its markup back the way 2019's was (headings,
# pictures, tabs, links, the contents box) so the page sits with the archived ones.
LIVE = "https://wiki.tgstation13.org"
SNAPSHOT_ISO = "%s-%s-%sT00:00:00Z" % (SNAPSHOT[:4], SNAPSHOT[4:6], SNAPSHOT[6:8])


def live(path, cache, binary=False):
    key = re.sub(r"[^\w.-]", "_", "live_" + path)[-180:]
    file = os.path.join(cache, key)
    if os.path.exists(file):
        with open(file, "rb") as f:
            data = f.read()
    else:
        req = urllib.request.Request(LIVE + path, headers={"User-Agent": "wiki-importer/1.0"})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
        with open(file, "wb") as f:
            f.write(data)
        time.sleep(1.5)
    return data if binary else data.decode("utf-8", "replace")


def image_name(src):
    return re.sub(r"[^\w.\-]", "_", urllib.parse.unquote(src.rsplit("/", 1)[-1]))


def contents_box(body):
    """mediawiki's contents box for the page's headings, as 2019 wrote it"""
    root = {"kids": []}
    stack = [(0, root)]
    section = 0
    for m in re.finditer(r'<h([1-4])>\s*<span class="mw-headline" id="([^"]+)">(.*?)</span>\s*</h\1>', body, flags=re.S):
        level = int(m.group(1))
        section += 1
        while stack[-1][0] >= level:
            stack.pop()
        node = {"id": m.group(2), "text": re.sub(r"<[^>]+>", "", m.group(3)).strip(), "section": section, "kids": []}
        stack[-1][1]["kids"].append(node)
        stack.append((level, node))

    def ul(kids, depth, prefix):
        out = ["<ul>"]
        for i, k in enumerate(kids, 1):
            number = prefix + [i]
            out.append('<li class="toclevel-%d tocsection-%d"><a href="#%s"><span class="tocnumber">%s</span> <span class="toctext">%s</span></a>' % (depth, k["section"], k["id"], ".".join(map(str, number)), k["text"]))
            if k["kids"]:
                out.append(ul(k["kids"], depth + 1, number))
            out.append("</li>")
        out.append("</ul>")
        return "\n".join(out)
    return '<div id="toc" class="toc"><div id="toctitle"><h2>Contents</h2></div>\n%s\n</div>' % ul(root["kids"], 1, [])


def element_end(body, start, tag="div"):
    """where the element opening at start closes"""
    depth = 0
    for m in re.finditer(r"<%s\b|</%s>" % (tag, tag), body[start:]):
        depth += 1 if m.group(0).startswith("<" + tag) else -1
        if depth == 0:
            return start + m.end()
    return len(body)


def loose_fonts(body):
    """A <font> the page never closed gets closed and opened again around every paragraph and box after it by
    today's mediawiki, which puts the boxes inside it and breaks the tabs. 2019's left it alone: so do we,
    by dropping any <font> that holds nothing, or that wraps whole blocks"""
    block = re.compile(r"</?(p|div|table|h\d|ul|ol|tr|td)\b")
    while True:
        tags = [(m.start(), m.end(), m.group(0).startswith("</")) for m in re.finditer(r"<font\b[^>]*>|</font>", body)]
        stack = []
        drop = None
        for start, end, closing in tags:
            if not closing:
                stack.append((start, end))
            elif stack:
                a, b = stack.pop()
                inner = body[b:start]
                if block.search(inner) or not re.sub(r"<br ?/?>|\s", "", inner):
                    drop = (a, b, start, end)
                    break
            else:  # closes nothing
                drop = (start, start, start, end)
                break
        if not drop and stack:  # never closed
            a, b = stack[-1]
            drop = (a, b, b, b)
        if not drop:
            return body
        a, b, c, d = drop
        body = body[:a] + body[b:c] + body[d:]


def modernize(body, images):
    body = re.sub(r"<!--.*?-->", "", body, flags=re.S).strip()
    m = re.match(r'<div class="[^"]*mw-parser-output[^"]*"[^>]*>', body)
    if m:
        body = body[m.end():body.rindex("</div>")]
    body = re.sub(r"<script.*?</script>|<style.*?</style>|<link [^>]*>", "", body, flags=re.S)
    # the tabs extension
    body = re.sub(r'<form id="tabs-inputform"[^>]*></form>', "", body)
    body = body.replace(' form="tabs-inputform"', "").replace("<wbr />", "").replace("<wbr>", "").replace(' checked=""', " checked")
    body = re.sub(r'name="tabs-(\d+)"', r'name="\1"', body)
    body = re.sub(r"</?tbody>\n?", "", body)
    body = loose_fonts(body)
    # headings
    body = re.sub(r'<div class="mw-heading mw-heading\d">\s*<h(\d) id="([^"]+)"[^>]*>(.*?)</h\1>\s*</div>', r'<h\1><span class="mw-headline" id="\2">\3</span></h\1>', body, flags=re.S)
    body = re.sub(r'<span class="mw-editsection">.*?</span>\s*</span>', "", body, flags=re.S)

    # pictures
    def img(tag, cls=""):
        src = re.search(r'src="([^"]+)"', tag).group(1)
        fn = image_name(src)
        images[fn] = "https://tgstation13.org/wiki/" + src
        size = "".join(' %s="%s"' % (a, v) for a, v in re.findall(r'\b(width|height)="(\d+)"', tag))
        alt = re.search(r'alt="([^"]*)"', tag)
        original = image_name(re.sub(r"/thumb/(.*)/[^/]+$", r"/\1", src)) if "/thumb/" in src else fn
        return original, '<img alt="%s" src="/wiki/images/%s"%s%s />' % (alt.group(1) if alt and alt.group(1) else original.replace("_", " "), fn, size, cls)

    def linked(inner, cls=""):
        tag = re.search(r"<img [^>]*>", inner)
        if not tag:
            return inner
        original, picture = img(tag.group(0), cls)
        a = re.search(r'<a href="([^"]+)"', inner)
        if not a:
            return picture
        href = a.group(1)
        if re.match(r"^/(File:)?[^/]+\.(png|gif|jpe?g)$", href, flags=re.I):
            return '<a href="/wiki/images/%s" class="image">%s</a>' % (original, picture)
        return '<a href="%s">%s</a>' % (href, picture)

    def figure(m):
        cls, kind, inner = m.group(1) or "", m.group(2), m.group(3)
        caption = re.search(r"<figcaption>(.*?)</figcaption>", inner, flags=re.S)
        caption = caption.group(1).strip() if caption else ""
        side = "left" if "mw-halign-left" in cls else "center" if "mw-halign-center" in cls else "none" if "mw-halign-none" in cls else "right"
        if kind in ("Thumb", "Frame"):
            width = re.search(r'\bwidth="(\d+)"', inner)
            box = '<div class="thumb t%s"><div class="thumbinner" style="width:%dpx;">%s  <div class="thumbcaption">%s</div></div></div>' % ("none" if side == "center" else side, int(width.group(1)) + 2 if width else 182, linked(inner, ' class="thumbimage"'), caption)
            return '<div class="center">%s</div>' % box if side == "center" else box
        picture = linked(inner)
        if side == "center":
            return '<div class="center"><div class="floatnone">%s</div></div>' % picture
        if "mw-halign-" in cls and side != "none":
            return '<div class="float%s">%s</div>' % (side, picture)
        return picture
    body = re.sub(r'<figure(?: class="([^"]*)")? typeof="mw:File/(\w+)"[^>]*>(.*?)</figure>', figure, body, flags=re.S)
    body = re.sub(r'<figure(?: class="([^"]*)")? typeof="mw:File()"[^>]*>(.*?)</figure>', figure, body, flags=re.S)
    body = re.sub(r'<span(?: class="[^"]*")? typeof="mw:File[^"]*"[^>]*>(.*?</a>|<span[^>]*>.*?</span>)</span>', lambda m: linked(m.group(1)), body, flags=re.S)
    body = re.sub(r'<img (?![^>]*src="/wiki/images/)[^>]*>', lambda m: img(m.group(0))[1], body)
    # links: the live wiki serves its pages from the root
    body = re.sub(r'href="/index\.php\?title=([^&"]+)&amp;action=edit&amp;redlink=1"', r'href="/wiki/\1"', body)
    body = re.sub(r'href="(?:https?://(?:wiki\.)?tgstation13\.org)?/(?:wiki/+)?File:([^"]+)"', lambda m: 'href="/wiki/images/%s"' % image_name(m.group(1)), body)
    body = re.sub(r'href="https?://(?:wiki\.tgstation13\.org|tgstation13\.org/wiki)/+(?!images/|index\.php)', 'href="/wiki/', body)
    body = re.sub(r'href="/(?!wiki/|images/|index\.php|/)', 'href="/wiki/', body)
    # the contents box
    toc = body.find('<div id="toc"')
    if toc >= 0:
        body = body[:toc] + contents_box(body) + body[element_end(body, toc):]
    return body.strip() + "\n"


def import_live(names, cache):
    """--live A,B,C: those pages as they stood on the snapshot's date, from the wiki's own history"""
    os.makedirs(cache, exist_ok=True)
    titles = {}
    images = {}
    for name in names:
        dest = os.path.join(OUT, "pages", name.replace("/", "_") + ".html")
        if os.path.exists(dest) and "--force" not in sys.argv:
            print("keeping %s, it's been edited since (--force to replace it)" % name)
            continue
        found = json.loads(live("/api.php?action=query&prop=revisions&rvlimit=1&rvstart=%s&rvdir=older&rvprop=ids|timestamp&redirects=1&format=json&titles=%s" % (SNAPSHOT_ISO, urllib.parse.quote(name)), cache))["query"]
        page = list(found["pages"].values())[0]
        if not page.get("revisions"):
            print("   warning: %s: no revision on %s" % (name, SNAPSHOT_ISO[:10]))
            continue
        revision = page["revisions"][0]
        parsed = json.loads(live("/api.php?action=parse&oldid=%d&prop=text|categories&disableeditsection=1&format=json" % revision["revid"], cache))["parse"]
        body = modernize(parsed["text"]["*"], images)
        cats = [c["*"].replace("_", " ") for c in parsed.get("categories", []) if "hidden" not in c]
        if cats:
            body += "<!-- categories: %s -->\n" % "|".join(cats)
        with open(dest, "w") as f:
            f.write("<!-- imported from %s/wiki/%s (revision %d of %s, from the wiki's history). CC BY-SA 3.0, /tg/station 13 wiki contributors -->\n" % (BASE, urllib.parse.quote(page["title"].replace(" ", "_")), revision["revid"], revision["timestamp"][:10]))
            f.write(body)
        titles[name] = {"title": page["title"]}
        print("%s: revision %d of %s" % (name, revision["revid"], revision["timestamp"][:10]))
        # its pictures, the small ones
        for fn, url in images.items():
            file = os.path.join(OUT, "images", fn)
            if os.path.exists(file):
                continue
            try:
                data = live(url[len("https://tgstation13.org/wiki/"):], cache, binary=True)
            except Exception as e:
                print("   warning: %s: %s" % (fn, e))
                continue
            if not data.lstrip().startswith(b"<") and len(data) <= MAX_LOCAL_IMAGE:
                with open(file, "wb") as f:
                    f.write(data)
    save_index(titles, images)


def missing_links():
    """Every page the wiki links to but doesn't have, most linked first"""
    with open(os.path.join(OUT, "index.json")) as f:
        index = json.load(f)
    have = {n.lower() for n in index} | {p[:-5].lower() for p in os.listdir(os.path.join(OUT, "pages"))}
    count = {}
    for p in os.listdir(os.path.join(OUT, "pages")):
        with open(os.path.join(OUT, "pages", p)) as f:
            for m in re.finditer(r'href="/wiki/([^"#?]+)', f.read()):
                name = urllib.parse.unquote(m.group(1)).replace(" ", "_")
                if name.startswith("images/") or ":" in name or name == "index.php" or name.lower() in have:
                    continue
                count[name] = count.get(name, 0) + 1
    return sorted(count, key=lambda n: -count[n])


def import_redirects(cache):
    """--redirects: asks the wiki where the links to pages we don't have lead. Redirects to pages we do have go in
    index.json (with their section, if they point at one); what's left is listed, to fetch with --live"""
    os.makedirs(cache, exist_ok=True)
    with open(os.path.join(OUT, "index.json")) as f:
        index = json.load(f)
    have = {n.lower(): n for n in index if "redirect" not in index[n]}
    for p in os.listdir(os.path.join(OUT, "pages")):
        have.setdefault(p[:-5].lower(), p[:-5])
    # a redirect to a redirect leads where that one does
    for n in index:
        if "redirect" in index[n] and index[n]["redirect"].split("#")[0].lower() in have:
            have.setdefault(n.lower(), have[index[n]["redirect"].split("#")[0].lower()])
    names = missing_links()
    found = {}
    real = []
    for i in range(0, len(names), 50):
        batch = names[i:i + 50]
        answer = json.loads(live("/api.php?action=query&redirects=1&format=json&titles=%s" % urllib.parse.quote("|".join(batch)), cache)).get("query", {})
        asked = {n: n.replace("_", " ") for n in batch}
        for n in answer.get("normalized", []):
            for name, title in asked.items():
                if title == n["from"] or name == n["from"]:
                    asked[name] = n["to"]
        leads = {r["from"]: r for r in answer.get("redirects", [])}
        exists = {p["title"] for p in answer.get("pages", {}).values() if "missing" not in p and "invalid" not in p}
        for name, title in asked.items():
            r = leads.get(title)
            if not r:
                if title in exists:
                    real.append(name)
                continue
            target = have.get(r["to"].replace(" ", "_").lower())
            if target:
                found[name] = {"redirect": target + ("#" + r["tofragment"].replace(" ", "_") if r.get("tofragment") else "")}
            elif r["to"] in exists:
                real.append(r["to"].replace(" ", "_"))
    # the rest as they stood on the snapshot's date: some were redirects then and are pages now
    pages = []
    for name in sorted(set(real)):
        answer = json.loads(live("/api.php?action=query&prop=revisions&rvlimit=1&rvstart=%s&rvdir=older&rvprop=content&rvslots=main&format=json&titles=%s" % (SNAPSHOT_ISO, urllib.parse.quote(name)), cache))
        page = list(answer["query"]["pages"].values())[0]
        if not page.get("revisions"):
            continue
        text = page["revisions"][0]["slots"]["main"]["*"]
        m = re.match(r"\s*#REDIRECT\s*\[\[([^\]|#]*)(?:#([^\]|]*))?", text, re.I)
        if not m:
            pages.append(name)
            continue
        target = have.get(m.group(1).strip().replace(" ", "_").lower())
        if target:
            found[name] = {"redirect": target + ("#" + m.group(2).strip().replace(" ", "_") if m.group(2) else "")}
    save_index(found, {})
    print("%d redirects added, of %d links with no page" % (len(found), len(names)))
    print("pages the wiki had on %s and this copy doesn't: %s" % (SNAPSHOT_ISO[:10], ",".join(pages)))


if __name__ == "__main__":
    cache = sys.argv[sys.argv.index("--cache") + 1] if "--cache" in sys.argv else os.path.join(ROOT, ".wiki-import-cache")
    if "--redirects" in sys.argv:
        import_redirects(cache)
    elif "--live" in sys.argv:
        import_live(sys.argv[sys.argv.index("--live") + 1].split(","), cache)
    elif "--images" in sys.argv:
        download_images(cache)
    else:
        main()
