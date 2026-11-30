#!/usr/bin/env python3
"""
imports the 2019 /tg/station wiki (from the wayback machine) into wiki/tg2019/.

  python3 tools/scripts/wiki/import_tgwiki.py [--max 300] [--cache DIR]

the original wiki text is CC BY-SA 3.0 (tgstation13.org wiki contributors), so the imported pages keep that
license and say where they came from. images are the 2019 sprites the wiki used, downloaded once.
our own changes go in wiki/pages/*.md and get merged on top by wiki/build.mjs. this script only
needs to run again if u want to re-import from scratch. be nice to archive.org, it sleeps between requests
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
        with open(os.path.join(OUT, "pages", name.replace("/", "_") + ".html"), "w") as f:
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


if __name__ == "__main__":
    if "--images" in sys.argv:
        download_images(sys.argv[sys.argv.index("--cache") + 1] if "--cache" in sys.argv else os.path.join(ROOT, ".wiki-import-cache"))
    else:
        main()
