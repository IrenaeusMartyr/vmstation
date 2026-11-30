// builds the wiki. wiki/pages/*.md -> wiki/dist/*.html, wearing a 2019 mediawiki-ish skin.
// no dependencies on purpose: its a tiny markdown dialect with a couple of wiki extras.
//
//   [[Page]] [[Page|text]] [[Page#Section|text]]   wiki links (spaces become underscores)
//   {{icon|icons/obj/storage|toolbox_blue}}         a real game sprite (first frame, south)
//   {{note|text}} {{warning|text}}                  the coloured boxes everybody ignored
//   [[Category:Guides]]                              puts the page in a category
//   | a | b |  pipe tables (first row is the header)
//
// edits go through the git repo, no community editing. thats the whole permissions system lol
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

function page(title, name, body, cats) {
  const nice = title.replace(/_/g, " ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(nice)} - /vm/station 13 Wiki</title>
<link rel="icon" href="/favicon.png">
<link rel="stylesheet" href="/wiki/wiki.css">
</head>
<body>
<div id="globalWrapper">
  <div id="column-one">
    <div class="portlet" id="p-logo"><a href="/wiki/Main_Page" title="Visit the main page"><img src="/favicon.png" alt=""><span>/vm/station 13</span></a></div>
    <div class="portlet"><h3>Navigation</h3><ul>
      <li><a href="/wiki/Main_Page">Main page</a></li>
      <li><a href="/wiki/Rules">Rules</a></li>
      <li><a href="/wiki/New_Player_Guide">New player guide</a></li>
      <li><a href="/wiki/Jobs">Jobs</a></li>
      <li><a href="/wiki/Antagonists">Antagonists</a></li>
      <li><a href="/wiki/Books">Books</a></li>
      <li><a href="/wiki/Special:AllPages">All pages</a></li>
      <li><a href="/game">Play!</a></li>
    </ul></div>
    <div class="portlet"><h3>Toolbox</h3><ul>
      <li><a href="/wiki/Changelog">Changelog</a></li>
      <li><a href="https://github.com/IrenaeusMartyr/vmstation/tree/port/wiki/pages/${esc(name)}.md" target="_blank" rel="noopener">Edit this page (git)</a></li>
    </ul></div>
  </div>
  <div id="column-content">
    <div id="p-cactions"><ul><li class="selected"><a href="/wiki/${esc(name)}">Page</a></li><li><a class="new">Discussion</a></li><li><a href="https://github.com/IrenaeusMartyr/vmstation/tree/port/wiki/pages/${esc(name)}.md" target="_blank" rel="noopener">View source</a></li><li><a href="https://github.com/IrenaeusMartyr/vmstation/commits/port/wiki/pages/${esc(name)}.md" target="_blank" rel="noopener">History</a></li></ul></div>
    <div id="content">
      <h1 class="firstHeading">${esc(nice)}</h1>
      <div id="siteSub">From /vm/station 13 Wiki</div>
      <div id="bodyContent">
${body}
      </div>
      ${cats.length ? `<div class="catlinks">Categories: ${cats.map((c) => `<a href="/wiki/Category:${esc(slug(c))}">${esc(c)}</a>`).join(" | ")}</div>` : ""}
    </div>
    <div id="footer">This page lives in the git repo. Content is AGPLv3 like the rest of the code unless it says otherwise. Sprites are from /tg/station (CC BY-SA 3.0).</div>
  </div>
</div>
</body>
</html>
`;
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
// the player changelog doubles as a wiki page
fs.writeFileSync(path.join(PAGES, "Changelog.md"), "# Changelog\n\n" + fs.readFileSync(path.join(ROOT, "..", "docs", "CHANGELOG.md"), "utf8").replace(/^# .*\n/, "").replace(/^(#{1,2}) /gm, "## ") + "\n[[Category:Meta]]\n");
const files = fs.readdirSync(PAGES).filter((f) => f.endsWith(".md"));
const known = new Set(files.map((f) => f.replace(/\.md$/, "")));
known.add("Special:AllPages");
const byCat = new Map();
const titles = new Map();
for (const f of files) {
  const name = f.replace(/\.md$/, "");
  let md = fs.readFileSync(path.join(PAGES, f), "utf8");
  // an optional "# Title" first line overrides the file name
  let title = name;
  const m = md.match(/^# (.+)\n/);
  if (m) {
    title = m[1].trim();
    md = md.slice(m[0].length);
  }
  titles.set(name, title);
  const { body, cats } = render(md, known);
  for (const c of cats) {
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c).push(name);
    known.add(`Category:${slug(c)}`);
  }
  fs.writeFileSync(path.join(OUT, `${name}.html`), page(title, name, body, cats));
}
for (const [c, list] of byCat) {
  const body = `<p>Pages in category "${esc(c)}":</p><ul>${list.sort().map((n) => `<li><a href="/wiki/${n}">${esc(titles.get(n).replace(/_/g, " "))}</a></li>`).join("")}</ul>`;
  fs.writeFileSync(path.join(OUT, `Category:${slug(c)}.html`), page(`Category:${c}`, `Category:${slug(c)}`, body, []));
}
const all = `<ul>${[...titles.keys()].sort().map((n) => `<li><a href="/wiki/${n}">${esc(titles.get(n).replace(/_/g, " "))}</a></li>`).join("")}</ul>`;
fs.writeFileSync(path.join(OUT, "Special:AllPages.html"), page("Special:AllPages", "Special:AllPages", all, []));
fs.copyFileSync(path.join(ROOT, "wiki.css"), path.join(OUT, "wiki.css"));
fs.copyFileSync(path.join(OUT, "Main_Page.html"), path.join(OUT, "index.html"));
console.log(`wiki: built ${files.length} pages, ${byCat.size} categories`);
