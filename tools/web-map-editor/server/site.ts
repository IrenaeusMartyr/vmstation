/**
 * Makes the map editor that the website has at /map-editor: the page, and the types, the maps and what each thing looks
 * like, all worked out now. The server only hands the files over (server/src/net/map_editor.ts); the editor runs in the
 * visitor's browser, which keeps them (web/site.ts).
 *
 *   build/map-editor.sh --site [--force]
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import type { Look, LookList } from "../core/looks";
import { atomSignature, makeAtom, MapDoc, type Atom } from "../core/map";
import { TypeTree } from "../core/types";
import { ASSETS, gameVersion, HERE, jsonTypes, MapFolder, MAPS, ROOT, sheets } from "./files";
import { PAGE, type SiteFile } from "../web/site_files";
import { LooksProcess } from "./looks_process";

const OUT = path.join(HERE, "dist");
/** What the last one was made of */
const MADE_OF = path.join(OUT, "made-of.txt");
const ASK_AT_ONCE = 500;
/** Every way a pipe, a cable or a machine can be turned, bends included */
const DIRS = [1, 2, 4, 8, 5, 6, 9, 10];

const { values: flags } = parseArgs({ options: { force: { type: "boolean" } } });

function newest(dir: string): string {
  let time = 0;
  let count = 0;
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    count++;
    time = Math.max(time, fs.statSync(path.join(e.parentPath, e.name)).mtimeMs);
  }
  return `${time}/${count}`;
}

/** The page's script, with the website and the browser's storage in the place of the editor's own server, or its worker's */
async function script(from: string): Promise<string> {
  const out = await build({
    entryPoints: [path.join(HERE, "web", from)],
    bundle: true,
    format: "iife",
    target: "es2022",
    minify: true,
    write: false,
    logLevel: "warning",
    alias: { "@vmstation/shared": path.join(ROOT, "shared/src/index.ts") },
    plugins: [{ name: "site", setup: (b) => b.onResolve({ filter: /^\.\/api$/ }, () => ({ path: path.join(HERE, "web/site.ts") })) }],
  });
  return out.outputFiles[0].text;
}

async function gameCode(): Promise<LooksProcess> {
  const looks = new LooksProcess();
  await new Promise<void>((done, fail) => {
    looks.on("state", (s: { state: string; error?: string }) => {
      if (s.state === "ready") done();
      else if (s.state === "failed") fail(new Error(`The game's code didn't start: ${s.error}`));
    });
    looks.start();
  });
  return looks;
}

/** Every atom the maps hold, every type as it is, and everything that turns or joins up in each way it can */
async function everyLook(game: LooksProcess, tree: TypeTree, docs: MapDoc[]): Promise<LookList> {
  const atoms = new Map<string, Atom>();
  const want = (a: Atom) => atoms.set(atomSignature(a), a);
  for (const d of docs) for (const level of d.levels) for (const cell of new Set(level)) cell.atoms.forEach(want);
  for (const type of tree.placeable()) want({ type });

  const looks: Look[] = [];
  const places = new Map<string, number>();
  const by: LookList["by"] = {};
  const askAll = async (list: [string, Atom][]) => {
    for (let i = 0; i < list.length; i += ASK_AT_ONCE) {
      const some = list.slice(i, i + ASK_AT_ONCE);
      const found = await game.ask(some.map(([, a]) => a));
      some.forEach(([signature], n) => {
        const look = found[n];
        if (look === undefined) throw new Error("The game's code stopped halfway");
        if (look === null) return void (by[signature] = null);
        const text = JSON.stringify(look);
        let at = places.get(text);
        if (at === undefined) places.set(text, (at = looks.push(look) - 1));
        by[signature] = at;
      });
    }
  };
  await askAll([...atoms]);
  const turned = new Map<string, Atom>();
  for (const type of tree.placeable()) {
    const i = by[type];
    if (i === null || i === undefined || !(looks[i].pipe || type.startsWith("/obj/structure/disposalpipe"))) continue;
    for (const dir of DIRS) {
      const a = makeAtom(type, { dir });
      if (!atoms.has(atomSignature(a))) turned.set(atomSignature(a), a);
    }
  }
  await askAll([...turned]);
  return { looks, by };
}

async function make() {
  const version = [gameVersion(), newest(MAPS), newest(path.join(HERE, "web")), newest(path.join(HERE, "core")), newest(path.join(ASSETS, "icons"))].join(" ");
  if (!flags.force && fs.existsSync(MADE_OF) && fs.readFileSync(MADE_OF, "utf8") === version) return console.log("the map editor's page is up to date");

  const began = Date.now();
  const folder = new MapFolder(MAPS);
  const files = folder.list();
  const maps = files.map((f) => ({ ...f, text: folder.read(f.path).text }));
  const game = await gameCode();
  // The game's own types over the json's, as the editor lays them over each other
  const types = { ...jsonTypes(), ...game.types };
  const looks = await everyLook(game, new TypeTree(types), maps.map((m) => MapDoc.parse(m.text)));
  game.stop();

  // Made beside the old one and put in its place whole, so the website never has half of it
  const half = `${OUT}.part`;
  fs.rmSync(half, { recursive: true, force: true });
  const hash = (content: string | Buffer) => createHash("sha256").update(content).digest("hex").slice(0, 16);
  const put = (name: string, content: string | Buffer) => {
    const file = path.join(half, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const list: SiteFile[] = [];
  // The address has the content's hash in it: what is kept in a browser is only fetched again once it has changed
  const data = (name: string, content: string) => {
    const packed = gzipSync(content, { level: 9 });
    put(`data/${name}.json.gz`, packed);
    list.push({ name, url: `${PAGE}/data/${encodeURI(name)}.json.gz?v=${hash(content)}`, bytes: packed.length });
  };
  const layout = sheets();
  data("start", JSON.stringify({ types, sheets: layout }));
  data("looks", JSON.stringify(looks));
  data("maps", JSON.stringify(files));
  for (const m of maps) data(`maps/${m.path}`, m.text);
  for (const sheet of Object.keys(layout)) {
    const file = path.join(ASSETS, `${sheet}.png`);
    if (!fs.existsSync(file)) continue;
    const picture = fs.readFileSync(file);
    list.push({ name: `sheets/${sheet}`, url: `/assets/${encodeURI(sheet)}.png?v=${hash(picture)}`, bytes: picture.length });
  }
  const own = (name: string, as: string, address: string, content: string) => {
    put(as, content);
    list.push({ name: `page/${name}`, url: `${address}?v=${hash(content)}`, bytes: Buffer.byteLength(content) });
    return list.at(-1)!.url;
  };
  const style = own("style", "style.css", `${PAGE}/style.css`, fs.readFileSync(path.join(HERE, "web/style.css"), "utf8"));
  const app = own("script", "app.js", `${PAGE}/app.js`, await script("main.ts"));
  own("index", "index.html", PAGE, fs.readFileSync(path.join(HERE, "web/index.html"), "utf8").replace('"/style.css"', `"${style}"`).replace('"/app.js"', `"${app}"`));
  put("worker.js", await script("worker.ts"));
  put("files.json", JSON.stringify(list));
  put(path.basename(MADE_OF), version);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.renameSync(half, OUT);
  const bytes = list.reduce((n, f) => n + f.bytes, 0);
  console.log(`made ${path.relative(ROOT, OUT)}: ${files.length} maps, ${Object.keys(looks.by).length} looks, ${(bytes / 1e6).toFixed(0)} MB for a browser to keep, in ${Math.round((Date.now() - began) / 1000)} s`);
}

await make();
process.exit(0);
