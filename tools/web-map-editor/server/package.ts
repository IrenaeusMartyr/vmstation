/**
 * Makes the map editor people download from /map-editor: a zip with the page, the sprites, the types, the maps and what
 * each thing looks like, all worked out now. It's unpacked and opened on their own computer, where it runs without a
 * server and without a connection (web/offline.ts).
 *
 *   build/map-editor.sh --package [--force]
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import type { Look, LookList } from "../core/looks";
import { atomSignature, makeAtom, MapDoc, type Atom } from "../core/map";
import { TypeTree } from "../core/types";
import { ASSETS, gameVersion, HERE, jsonTypes, MapFolder, MAPS, ROOT, sheets } from "./files";
import { LooksProcess } from "./looks_process";
import { ZipFile } from "./zip";

const OUT = path.join(HERE, "dist");
const ZIP = path.join(OUT, "vmstation-map-editor.zip");
/** What the last one was made of */
const MADE_OF = path.join(OUT, "made-of.txt");
const FOLDER = "vmstation-map-editor";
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

/** The page's script, with the files beside it in the place of the server */
async function page(): Promise<string> {
  const out = await build({
    entryPoints: [path.join(HERE, "web/main.ts")],
    bundle: true,
    format: "iife",
    target: "es2022",
    minify: true,
    write: false,
    logLevel: "warning",
    alias: { "@vmstation/shared": path.join(ROOT, "shared/src/index.ts") },
    plugins: [{ name: "offline", setup: (b) => b.onResolve({ filter: /^\.\/api$/ }, () => ({ path: path.join(HERE, "web/offline.ts") })) }],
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

const README = `The /vm/station map editor
=========================

Unpack the whole download and open index.html in a browser. There is nothing to
install, and it works without a connection.

Open a map (Ctrl+O), change it and save it (Ctrl+S). Saving writes the map to a
file on your computer. The editor also remembers it in the browser, so it opens
as you left it. "Open a file from this computer" in the File menu takes a map
you saved before, or got from somebody else. "Back to the original" in the Map
menu puts a map back as it came.

To play on a map you made, put its file in server/data/maps of the game's source
code, in the folder it came from. The wiki's Guide to mapping has the rest.

F1 in the editor lists every key.

The code is AGPLv3. The sprites and the maps are CC BY-SA 3.0, from /tg/station
and friends.
`;

async function make() {
  const version = [gameVersion(), newest(MAPS), newest(path.join(HERE, "web")), newest(path.join(HERE, "core")), newest(path.join(ASSETS, "icons"))].join(" ");
  if (!flags.force && fs.existsSync(ZIP) && fs.existsSync(MADE_OF) && fs.readFileSync(MADE_OF, "utf8") === version) return console.log("the map editor's download is up to date");

  const began = Date.now();
  const folder = new MapFolder(MAPS);
  const files = folder.list();
  const maps = files.map((f) => ({ ...f, text: folder.read(f.path).text }));
  const game = await gameCode();
  // The game's own types over the json's, as the editor lays them over each other
  const types = { ...jsonTypes(), ...game.types };
  const looks = await everyLook(game, new TypeTree(types), maps.map((m) => MapDoc.parse(m.text)));
  game.stop();

  fs.mkdirSync(OUT, { recursive: true });
  const half = `${ZIP}.part`;
  const zip = new ZipFile(half);
  const put = (name: string, content: string | Buffer) => zip.add(`${FOLDER}/${name}`, content);
  const data = (name: string, value: unknown) => put(`data/${name}.js`, `mapEditorFile(${JSON.stringify(name)},${JSON.stringify(value)})`);
  const layout = sheets();
  put("README.txt", README.replaceAll("\n", "\r\n"));
  put("index.html", fs.readFileSync(path.join(HERE, "web/index.html"), "utf8").replace("/style.css", "style.css").replace('<script type="module" src="/app.js"></script>', '<script defer src="app.js"></script>'));
  put("style.css", fs.readFileSync(path.join(HERE, "web/style.css")));
  put("app.js", await page());
  data("start", { types, sheets: layout });
  data("looks", looks);
  data("maps", files);
  for (const m of maps) data(`maps/${m.path}`, m.text);
  for (const sheet of Object.keys(layout)) {
    const file = path.join(ASSETS, `${sheet}.png`);
    if (fs.existsSync(file)) data(`sheets/${sheet}`, `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`);
  }
  zip.close();
  fs.renameSync(half, ZIP);
  fs.writeFileSync(MADE_OF, version);
  console.log(`made ${path.relative(ROOT, ZIP)}: ${(fs.statSync(ZIP).size / 1e6).toFixed(0)} MB, ${files.length} maps, ${Object.keys(looks.by).length} looks, in ${Math.round((Date.now() - began) / 1000)} s`);
}

await make();
process.exit(0);
