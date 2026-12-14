// builds the wiki. wiki/pages/*.md -> wiki/dist/*.html, wearing a 2019 mediawiki-ish skin.
// no dependencies on purpose: its a tiny markdown dialect with a couple of wiki extras.
//
//   [[Page]] [[Page|text]] [[Page#Section|text]]   wiki links (spaces become underscores)
//   {{icon|icons/obj/storage|toolbox_blue}}         a real game sprite (first frame, south)
//   {{note|text}} {{warning|text}}                  the coloured boxes everybody ignored
//   [[File:name.png|caption]] [[File:name.png|left|300px|caption]]   a thumbnail on its own line, from wiki/images
//                                                    (screenshots taken for this wiki) or the 2019 wiki's images
//   [[Category:Guides]]                              puts the page in a category
//   | a | b |  pipe tables (first row is the header)
//
// edits go through the git repo, no community editing. thats the whole permissions system lol
import fs from "node:fs";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson } from "../server/src/util/json.ts";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PAGES = path.join(ROOT, "pages");
const OUT = path.join(ROOT, "dist");
const ICONS = path.join(ROOT, "..", "client", "public", "assets");

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slug = (s) => s.trim().replace(/ /g, "_");
const anchor = (s) => s.trim().replace(/<[^>]+>/g, "").replace(/ /g, "_").replace(/[^\w\-.]/g, "");

const iconMeta = new Map();
function sprite(icon, state, scale = 1) {
  icon = icon.replace(/\.dmi$/, "");
  let meta = iconMeta.get(icon);
  if (meta === undefined) {
    const f = path.join(ICONS, `${icon}.json`);
    meta = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
    iconMeta.set(icon, meta);
  }
  const st = meta?.states?.[state];
  if (!st) return `<span class="missing-icon" title="${esc(icon)}:${esc(state)}">?</span>`;
  const col = st.offset % meta.columns;
  const row = Math.floor(st.offset / meta.columns);
  const w = meta.width * scale;
  const h = meta.height * scale;
  return `<span class="sprite" title="${esc(state)}" style="width:${w}px;height:${h}px;background-image:url(/assets/${esc(icon)}.png);background-position:-${col * w}px -${row * h}px;background-size:${meta.columns * w}px auto"></span>`;
}

// ---- generated tables, straight from the game's typetree so the wiki never goes out of date ----
let types = null;
function typetree() {
  if (types) return types;
  types = new Map();
  const dir = path.join(ROOT, "..", "server", "data", "types");
  for (const f of fs.readdirSync(dir)) if (f.endsWith(".json") && !f.startsWith("_")) for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")))) types.set(k, v);
  return types;
}
function vars(p) {
  const chain = [];
  for (let cur = p; cur; cur = typetree().get(cur)?.parent ?? null) chain.unshift(cur);
  return Object.assign({}, ...chain.map((c) => typetree().get(c)?.vars ?? {}));
}
const subtypes = (base) => [...typetree().keys()].filter((k) => k.startsWith(base + "/"));
const reagentName = (p) => String(vars(p).name ?? p.split("/").pop());
const str = (v) => (typeof v === "string" ? v.replace(/[|\n]/g, " ") : "");

function generated(kind, arg) {
  if (kind === "reactions") {
    const rows = [];
    for (const r of subtypes("/datum/chemical_reaction")) {
      const v = vars(r);
      const results = v.results && typeof v.results === "object" ? Object.entries(v.results) : [];
      const req = v.requiredReagents && typeof v.requiredReagents === "object" ? Object.entries(v.requiredReagents) : [];
      if (!results.length || !req.length || !results[0][0].startsWith(`/datum/reagent/${arg}`)) continue;
      const [res, amt] = results[0];
      if (!/[a-z]/i.test(reagentName(res))) continue; // secret chems with ???? names stay secret
      const cat = v.requiredCatalysts && typeof v.requiredCatalysts === "object" ? Object.keys(v.requiredCatalysts).filter((k) => k.startsWith("/")).map(reagentName) : [];
      rows.push(`| **${reagentName(res)}** | ${req.map(([p, n]) => `${n} ${reagentName(p)}`).join(", ")}${cat.length ? ` (catalyst: ${cat.join(", ")})` : ""}${v.requiredTemp ? `, heat to ${v.requiredTemp}K` : ""} | ${amt} | ${str(vars(res).description)} |`);
    }
    rows.sort();
    return `| Reagent | Recipe | Makes | Description |\n|---|---|---|---|\n${rows.join("\n")}`;
  }
  if (kind === "supplypacks") {
    const groups = new Map();
    for (const p of subtypes("/datum/supply_pack")) {
      const v = vars(p);
      if (!Array.isArray(v.contains) || !v.contains.length || v.special || v.hidden || v.adminSpawned) continue;
      const g = str(v.group) || "Misc";
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(`| ${str(v.name) || p} | ${Number(v.cost ?? 1000)} | ${v.contraband ? "contraband" : ""}${v.access ? " access needed" : ""} | ${str(v.desc)} |`);
    }
    return [...groups].sort().map(([g, rows]) => `### ${g}\n| Pack | Cost | Notes | Description |\n|---|---|---|---|\n${rows.sort().join("\n")}`).join("\n\n");
  }
  if (kind === "research") {
    const rows = [];
    for (const p of subtypes("/datum/techweb_node")) {
      const v = vars(p);
      if (typeof v.id !== "string" || v.hidden) continue;
      const cost = v.researchCosts && typeof v.researchCosts === "object" ? Object.values(v.researchCosts).reduce((a, b) => a + Number(b), 0) : 0;
      rows.push(`| **${str(v.displayName) || v.id}** | ${(Array.isArray(v.prereqIds) ? v.prereqIds : []).join(", ") || "-"} | ${cost} | ${str(v.description)} |`);
    }
    return `| Node | Needs | Cost | Description |\n|---|---|---|---|\n${rows.sort().join("\n")}`;
  }
  return `{{note|unknown generated table ${kind}}}`;
}

function inline(s, known) {
  s = esc(s);
  s = s.replace(/\{\{icon\|([^|}]+)\|([^|}]+)(?:\|(\d))?\}\}/g, (_, i, st, sc) => sprite(i, st, Number(sc ?? 1)));
  s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, "$1<i>$2</i>");
  s = s.replace(/\[\[([^\]|#]*)(#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, page, hash, text) => {
    const target = slug(page || "");
    const label = text ?? (page || (hash ?? "").slice(1));
    const cls = target && !known.has(target) ? ' class="new"' : "";
    return `<a href="${target ? `/wiki/${target}` : ""}${hash ? `#${anchor(hash.slice(1))}` : ""}"${cls}>${label}</a>`;
  });
  s = s.replace(/\[(https?:\/\/[^\s\]]+) ([^\]]+)\]/g, '<a class="external" href="$1" rel="noopener" target="_blank">$2</a>');
  return s;
}

/** split a table row on | but not the ones inside {{...}} or [[...]] */
function splitCells(row) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < row.length; i++) {
    const two = row.slice(i, i + 2);
    if (two === "{{" || two === "[[") depth++;
    if (two === "}}" || two === "]]") depth = Math.max(0, depth - 1);
    if (row[i] === "|" && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += row[i];
  }
  out.push(cur.trim());
  return out;
}

function render(md, known) {
  md = md.replace(/^\{\{generated\|(\w+)(?:\|([^}]*))?\}\}\s*$/gm, (_, kind, arg) => generated(kind, arg ?? ""));
  const lines = md.replace(/\r/g, "").split("\n");
  const out = [];
  const toc = [];
  const cats = [];
  let i = 0;
  let para = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "), known)}</p>`);
    para = [];
  };
  while (i < lines.length) {
    const line = lines[i];
    const cat = line.match(/^\[\[Category:([^\]]+)\]\]\s*$/);
    if (cat) {
      cats.push(cat[1].trim());
      i++;
      continue;
    }
    const hd = line.match(/^(#{2,4})\s+(.*)$/);
    if (hd) {
      flush();
      const lvl = hd[1].length;
      const id = anchor(hd[2]);
      toc.push({ lvl, id, text: hd[2] });
      out.push(`<h${lvl} id="${id}">${inline(hd[2], known)}</h${lvl}>`);
      i++;
      continue;
    }
    const file = line.match(/^\[\[File:([^|\]]+)((?:\|[^\]]*)*)\]\]\s*$/);
    if (file) {
      flush();
      const opts = file[2].split("|").slice(1);
      const side = opts.includes("left") ? "tleft" : "tright";
      const width = Number(opts.find((o) => /^\d+px$/.test(o))?.slice(0, -2) ?? 300);
      const caption = opts.filter((o) => o !== "left" && o !== "right" && !/^\d+px$/.test(o)).join("|");
      const src = `/wiki/images/${encodeURIComponent(file[1].trim().replace(/ /g, "_"))}`;
      out.push(`<div class="thumb ${side}"><div class="thumbinner" style="width:${width + 2}px;"><a href="${src}"><img alt="${esc(caption)}" src="${src}" width="${width}" class="thumbimage"></a><div class="thumbcaption">${inline(caption, known)}</div></div></div>`);
      i++;
      continue;
    }
    const box = line.match(/^\{\{(note|warning|quote)\|(.*)\}\}\s*$/);
    if (box) {
      flush();
      out.push(`<div class="box ${box[1]}">${inline(box[2], known)}</div>`);
      i++;
      continue;
    }
    if (/^\s*\|/.test(line)) {
      flush();
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        if (!/^\s*\|[\s\-:|]+\|\s*$/.test(lines[i])) rows.push(splitCells(lines[i].trim().replace(/^\||\|$/g, "")));
        i++;
      }
      const [head, ...body] = rows;
      out.push(`<table class="wikitable"><tr>${head.map((c) => `<th>${inline(c, known)}</th>`).join("")}</tr>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c, known)}</td>`).join("")}</tr>`).join("")}</table>`);
      continue;
    }
    if (/^\s*([*-]|\d+\.)\s+/.test(line)) {
      flush();
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([*-]|\d+\.)\s+/.test(lines[i])) {
        const depth = lines[i].match(/^\s*/)[0].length >= 2 ? 1 : 0;
        items.push({ depth, text: lines[i].replace(/^\s*([*-]|\d+\.)\s+/, "") });
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      let html = `<${tag}>`;
      let open = false;
      for (const it of items) {
        if (it.depth && !open) {
          html = html.replace(/<\/li>$/, "") + "<ul>";
          open = true;
        } else if (!it.depth && open) {
          html += "</ul></li>";
          open = false;
        }
        html += `<li>${inline(it.text, known)}</li>`;
      }
      if (open) html += "</ul></li>";
      out.push(html + `</${tag}>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const q = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${inline(q.join(" "), known)}</blockquote>`);
      continue;
    }
    if (/^----+\s*$/.test(line)) {
      flush();
      out.push("<hr>");
      i++;
      continue;
    }
    if (!line.trim()) {
      flush();
      i++;
      continue;
    }
    para.push(line.trim());
    i++;
  }
  flush();
  // the contents box shows up once a page has 3+ headings, like mediawiki
  let body = out.join("\n");
  if (toc.length >= 3) {
    const n = [0, 0, 0];
    const items = toc.map((t) => {
      const d = t.lvl - 2;
      n[d]++;
      for (let k = d + 1; k < n.length; k++) n[k] = 0;
      const num = n.slice(0, d + 1).join(".");
      return `<li class="toclevel-${d + 1}"><a href="#${t.id}"><span class="tocnumber">${num}</span> ${inline(t.text, known)}</a></li>`;
    });
    const tocHtml = `<div id="toc" class="toc"><div class="toctitle">Contents</div><ul>${items.join("")}</ul></div>`;
    const first = body.indexOf("<h2");
    body = first >= 0 ? body.slice(0, first) + tocHtml + body.slice(first) : tocHtml + body;
  }
  return { body, cats };
}

// ---------------------------------------------------------------- the skin ----
// mediawiki vector, 2019 style, same sidebar as the /tg/station wiki had (pointing at our pages)
// The link bar settings from the .env files (base, then local overrides)
const ENV = {};
for (const f of [".env", ".env.local"]) {
  const file = path.join(ROOT, "..", f);
  if (fs.existsSync(file)) Object.assign(ENV, parseEnv(fs.readFileSync(file, "utf8")));
}
const LINKS = { sourceCode: process.env.VMSTATION_LINK_SOURCE_CODE ?? ENV.VMSTATION_LINK_SOURCE_CODE, bugReport: process.env.VMSTATION_LINK_BUG_REPORT ?? ENV.VMSTATION_LINK_BUG_REPORT };
const SIDEBAR = [
  ["/vm/station 13", [["Wiki home page", "/wiki/Main_Page"], ["Play!", "/game"], ["Tutorial", "/wiki/New_Players"], ["Jobs", "/wiki/Jobs"], ["Guides", "/wiki/Guides"], ["Objects", "/wiki/Objects"], ["Locations", "/wiki/Locations"], ["Maps", "/wiki/Maps"], ["Game modes", "/wiki/Game_Mode"], ["Rules", "/wiki/Rules"], ["Changelog", "/wiki/Changelog"]]],
  ["Contribution", [["Code (github)", LINKS.sourceCode || "#"], ["Report a bug", LINKS.bugReport || "#"], ["Contributing to the wiki", "/wiki/Guide_to_contributing_to_the_wiki"], ["Map editor", "/wiki/Guide_to_mapping"]]],
  ["Wiki", [["Recent changes", `${LINKS.sourceCode || ""}/commits/port/wiki`], ["Random page", "/wiki/Special:Random"], ["All pages", "/wiki/Special:AllPages"]]],
];
const BUILT = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

function page(title, name, body, cats, extra = {}) {
  const nice = title.replace(/_/g, " ");
  const src = extra.imported ? `wiki/tg2019/pages/${name}.html` : `wiki/pages/${name}.md`;
  const gh = LINKS.sourceCode || "";
  return `<!DOCTYPE html>
<html lang="en" dir="ltr" class="client-nojs">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(nice)} - /vm/station 13 Wiki</title>
<link rel="icon" href="/favicon.png">
<link rel="stylesheet" href="/wiki/wiki.css">
</head>
<body class="mediawiki ltr sitedir-ltr skin-vector action-view page-${esc(name)}">
<div id="mw-page-base" class="noprint"></div>
<div id="mw-head-base" class="noprint"></div>
<div id="content" class="mw-body" role="main">
  <a id="top"></a>
  <h1 id="firstHeading" class="firstHeading" lang="en">${esc(nice)}</h1>
  <div id="bodyContent" class="mw-body-content">
    <div id="siteSub">From /vm/station 13 Wiki</div>
    <div id="contentSub">${extra.redirectedFrom ? `(Redirected from <a href="/wiki/${esc(extra.redirectedFrom)}">${esc(extra.redirectedFrom.replace(/_/g, " "))}</a>)` : ""}</div>
    <div id="mw-content-text" lang="en" dir="ltr" class="mw-content-ltr">
${body}
    </div>
    ${cats.length ? `<div id="catlinks" class="catlinks"><a href="/wiki/Special:AllPages">Categories</a>: <ul>${cats.map((c) => `<li><a href="/wiki/Category:${esc(slug(c))}">${esc(c)}</a></li>`).join("")}</ul></div>` : ""}
  </div>
</div>
<div id="mw-navigation">
  <div id="mw-head">
    <div id="p-personal" role="navigation"><ul><li id="pt-play"><a href="/game">Play</a></li><li id="pt-login"><a href="/signin">Log in</a></li></ul></div>
    <div id="left-navigation">
      <div id="p-namespaces" class="vectorTabs"><ul><li class="selected"><span><a href="/wiki/${esc(name)}">${name.startsWith("Category:") ? "Category" : name.startsWith("Special:") ? "Special page" : "Page"}</a></span></li>${name.startsWith("Special:") ? "" : `<li class="new"><span><a href="${gh}/issues" target="_blank" rel="noopener">Discussion</a></span></li>`}</ul></div>
    </div>
    <div id="right-navigation">
      <div id="p-views" class="vectorTabs"><ul><li class="selected"><span><a href="/wiki/${esc(name)}">Read</a></span></li>${name.includes(":") ? "" : `<li><span><a href="${gh}/blob/port/${src}" target="_blank" rel="noopener">View source</a></span></li><li><span><a href="${gh}/commits/port/${src}" target="_blank" rel="noopener">View history</a></span></li>`}</ul></div>
      <div id="p-search" role="search"><h3><label for="searchInput">Search</label></h3>
        <div id="simpleSearch"><input type="search" name="search" placeholder="Search /vm/station 13 Wiki" id="searchInput" autocomplete="off"><div id="searchResults"></div></div>
      </div>
    </div>
  </div>
  <div id="mw-panel">
    <div id="p-logo" role="banner"><a href="/wiki/Main_Page" title="Visit the main page" style="background-image: url(/vm-logo.png);"></a></div>
${SIDEBAR.map(([h, links], i) => `    <div class="portal${i === 0 ? " first" : ""}" role="navigation"><h3>${esc(h)}</h3><div class="body"><ul>${links.map(([t, u]) => `<li><a href="${esc(u)}"${u.startsWith("http") ? ' target="_blank" rel="noopener"' : ""}>${esc(t)}</a></li>`).join("")}</ul></div></div>`).join("\n")}
  </div>
</div>
<div id="footer" role="contentinfo">
  <ul id="footer-info"><li id="footer-info-lastmod"> This page was last built on ${BUILT}.</li><li>${extra.imported ? 'Content is from the 2019 /tg/station 13 wiki (<a class="external" href="https://tgstation13.org/wiki/' + esc(name) + '" rel="noopener">original page</a>), available under <a class="external" href="https://creativecommons.org/licenses/by-sa/3.0/" rel="noopener">CC BY-SA 3.0</a>, with /vm/station changes.' : 'Content is available under <a class="external" href="https://creativecommons.org/licenses/by-sa/3.0/" rel="noopener">CC BY-SA 3.0</a> unless otherwise noted.'} Sprites are from /tg/station (CC BY-SA 3.0).</li></ul>
  <ul id="footer-places"><li><a href="/wiki/Rules">Rules</a></li><li><a href="/wiki/Main_Page">About /vm/station 13 Wiki</a></li><li><a href="${esc(gh)}" rel="noopener">Source code</a></li></ul>
</div>
<script src="/wiki/wiki.js"></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- build ----
const TG = path.join(ROOT, "tg2019");
const norm = (n) => {
  n = decodeURIComponent(n).replace(/ /g, "_");
  return n.charAt(0).toUpperCase() + n.slice(1); // mediawiki titles dont care about the first letter
};
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
// the player changelog doubles as a wiki page
fs.writeFileSync(path.join(PAGES, "Changelog.md"), "<!-- mode: replace -->\n# Changelog\n\n" + fs.readFileSync(path.join(ROOT, "..", "docs", "CHANGELOG.md"), "utf8").replace(/^# .*\n/, "").replace(/^(#{1,2}) /gm, "## ") + "\n[[Category:Meta]]\n");

/** name -> { title, html?, imported, cats } */
const pages = new Map();
const redirects = new Map();
const tgIndex = fs.existsSync(path.join(TG, "index.json")) ? JSON.parse(fs.readFileSync(path.join(TG, "index.json"), "utf8")) : {};
if (fs.existsSync(path.join(TG, "pages"))) {
  for (const f of fs.readdirSync(path.join(TG, "pages"))) {
    if (!f.endsWith(".html")) continue;
    const name = f.slice(0, -5);
    let html = fs.readFileSync(path.join(TG, "pages", f), "utf8");
    const cm = html.match(/<!-- categories: (.*?) -->/);
    const cats = cm ? cm[1].split("|").filter((c) => c !== "SS13") : [];
    html = html.replace(/<!-- .*? -->\n?/g, "");
    pages.set(name, { title: tgIndex[name]?.title ?? name, html, imported: true, cats });
  }
  for (const [from, v] of Object.entries(tgIndex)) if (v.redirect) redirects.set(norm(from), norm(v.redirect));
}
// our pages: new pages, or changes on top of an imported one.
// <!-- mode: append --> (the default) adds a "/vm/station" box at the end, prepend puts it at the top,
// replace throws the imported page away (server specific stuff like the main page)
const ours = fs.readdirSync(PAGES).filter((f) => f.endsWith(".md") || f.endsWith(".html"));
const known = new Set([...pages.keys(), ...ours.map((f) => f.replace(/\.(md|html)$/, "")), ...redirects.keys(), "Special:AllPages", "Special:Random"]);
for (const f of ours) {
  const isHtml = f.endsWith(".html");
  const name = f.replace(/\.(md|html)$/, "");
  let md = fs.readFileSync(path.join(PAGES, f), "utf8");
  const mode = md.match(/^<!-- mode: (\w+) -->\n/)?.[1] ?? "append";
  md = md.replace(/^<!-- mode: \w+ -->\n/, "");
  let title = name;
  const m = md.match(/^# (.+)\n/);
  if (m) {
    title = m[1].trim();
    md = md.slice(m[0].length);
  }
  // .html pages are raw mediawiki-ish html (the main page), categories in a <!-- categories: a|b --> comment
  const { body, cats } = isHtml ? { body: md.replace(/<!-- categories: .*? -->/, ""), cats: (md.match(/<!-- categories: (.*?) -->/)?.[1] ?? "").split("|").filter(Boolean) } : render(md, known);
  const existing = pages.get(name);
  if (!existing || mode === "replace") {
    pages.set(name, { title: existing && mode !== "replace" ? existing.title : title, html: body, imported: false, cats: [...new Set([...(existing && mode !== "replace" ? existing.cats : []), ...cats])] });
    continue;
  }
  const box = `<div class="vm-changes">${body}</div>`;
  existing.html = mode === "prepend" ? box + existing.html : existing.html + box;
  existing.cats = [...new Set([...existing.cats, ...cats])];
}

// links to pages that dont exist go red, like the original wiki full of red links
const exists = (n) => pages.has(n) || redirects.has(n) || n.startsWith("Category:") || n.startsWith("Special:");
const imageUrls = fs.existsSync(path.join(TG, "images.json")) ? JSON.parse(fs.readFileSync(path.join(TG, "images.json"), "utf8")) : {};
const haveImage = (fn) => fs.existsSync(path.join(TG, "images", fn));
function fixLinks(html) {
  // 2019 images we havent downloaded yet come straight from the archived wiki
  html = html.replace(/(src|href)="\/wiki\/images\/([^"]+)"/g, (all, attr, fn) => (haveImage(fn) || !imageUrls[fn] ? all : `${attr}="https://web.archive.org/web/2019im_/${imageUrls[fn]}"`));
  return html.replace(/<a ([^>]*?)href="\/wiki\/([^"#?]*)([^"]*)"([^>]*)>/g, (all, pre, target, rest, post) => {
    if (!target || target.startsWith("images/") || /\.(css|js)$/.test(target)) return all;
    const n = norm(target);
    if (exists(n)) return `<a ${pre.replace(/class="new"\s*/, "")}href="/wiki/${n}${rest}"${post.replace(/\s*class="new"/, "")}>`;
    return /class="new"/.test(pre + post) ? all : `<a ${pre}href="/wiki/${n}${rest}" class="new"${post}>`;
  });
}

const byCat = new Map();
for (const [name, p] of pages) {
  for (const c of p.cats) {
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c).push(name);
  }
  fs.writeFileSync(path.join(OUT, `${name}.html`), page(p.title, name, fixLinks(p.html), p.cats, { imported: p.imported }));
}
// redirects: a copy of the target page with "(Redirected from ...)", same as mediawiki
for (const [from, to] of redirects) {
  if (pages.has(from) || !pages.has(to)) continue;
  const p = pages.get(to);
  fs.writeFileSync(path.join(OUT, `${from}.html`), page(p.title, to, fixLinks(p.html), p.cats, { imported: p.imported, redirectedFrom: from }));
}
const li = (n) => `<li><a href="/wiki/${n}">${esc((pages.get(n)?.title ?? n).replace(/_/g, " "))}</a></li>`;
for (const [c, list] of byCat) {
  const body = `<p>The following ${list.length} pages are in this category.</p><ul>${list.sort().map(li).join("")}</ul>`;
  fs.writeFileSync(path.join(OUT, `Category:${slug(c)}.html`), page(`Category:${c}`, `Category:${slug(c)}`, body, []));
}
const names = [...pages.keys()].sort();
fs.writeFileSync(path.join(OUT, "Special:AllPages.html"), page("All pages", "Special:AllPages", `<ul>${names.map(li).join("")}</ul>`, []));
fs.writeFileSync(path.join(OUT, "Special:Random.html"), page("Random page", "Special:Random", "<p>Picking a page...</p><script>fetch('/wiki/search.json').then(r=>r.json()).then(l=>location.replace('/wiki/'+l[Math.floor(Math.random()*l.length)][0]))</script>", []));
// search index for the search box: [name, title]
fs.writeFileSync(path.join(OUT, "search.json"), JSON.stringify(names.map((n) => [n, pages.get(n).title])));
fs.copyFileSync(path.join(ROOT, "wiki.css"), path.join(OUT, "wiki.css"));
fs.copyFileSync(path.join(ROOT, "wiki.js"), path.join(OUT, "wiki.js"));
if (fs.existsSync(path.join(TG, "images"))) fs.cpSync(path.join(TG, "images"), path.join(OUT, "images"), { recursive: true });
// our own screenshots and pictures, beside the 2019 ones
if (fs.existsSync(path.join(ROOT, "images"))) fs.cpSync(path.join(ROOT, "images"), path.join(OUT, "images"), { recursive: true });
fs.copyFileSync(path.join(OUT, "Main_Page.html"), path.join(OUT, "index.html"));
console.log(`wiki: built ${pages.size} pages (${[...pages.values()].filter((p) => p.imported).length} from the 2019 /tg/ wiki), ${redirects.size} redirects, ${byCat.size} categories`);
