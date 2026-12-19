/**
 * The map editor's server: hands the browser the page, the sprites and the types, and reads and writes the maps. It only
 * listens on this machine, and only answers its own page: another site open in the same browser can't reach it.
 *
 *   build/map-editor.sh [map.json] [--port 8420] [--no-open] [--in-place]
 *
 * What's saved goes to a folder of the editor's own, so the game's maps stay as they are. --in-place saves over them.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import type { Atom } from "../core/map";
import { ASSETS, CopiedMaps, HERE, jsonTypes, MapFolder, MAPS, Refusal, ROOT, SAVED_MAPS, sheets, STAMPS } from "./files";
import { LooksProcess } from "./looks_process";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 8420;
const PORTS_TRIED = 20;
const MAX_BODY = 64 * 1024 * 1024;
/** A header only the editor's own page sends: a form or an image on another site can't */
const OWN_HEADER = "x-map-editor";

const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: "string" }, "no-open": { type: "boolean" }, "in-place": { type: "boolean" } } });

const maps = flags["in-place"] ? new MapFolder(MAPS) : new CopiedMaps(new MapFolder(SAVED_MAPS), new MapFolder(MAPS));
const stamps = new MapFolder(STAMPS);
const looks = new LooksProcess();
const listening = new Set<http.ServerResponse>();

let start = "";
function readGame() {
  start = JSON.stringify({ types: jsonTypes(), sheets: sheets() });
}

async function bundle(): Promise<string> {
  const out = await build({
    entryPoints: [path.join(HERE, "web/main.ts")],
    bundle: true,
    format: "esm",
    target: "es2022",
    write: false,
    sourcemap: "inline",
    logLevel: "warning",
    alias: { "@vmstation/shared": path.join(ROOT, "shared/src/index.ts") },
  });
  return out.outputFiles[0].text;
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

async function bodyOf(req: http.IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY) throw new Refusal(413, "That is too big for a map");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

async function answer(req: http.IncomingMessage, res: http.ServerResponse, port: number) {
  // A page on another site could point its own name at 127.0.0.1; it would still send that name here
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? "")) throw new Refusal(403, "Not from this machine");
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  const send = (body: string | Buffer, type = ".json", extra: http.OutgoingHttpHeaders = {}) => {
    res.writeHead(200, { "content-type": TYPES[type], "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra });
    res.end(body);
  };
  const json = (v: unknown) => send(JSON.stringify(v));
  const name = () => url.searchParams.get("path") ?? "";
  const route = `${req.method} ${url.pathname}`;

  if (url.pathname.startsWith("/assets/") && req.method === "GET") {
    const file = path.resolve(ASSETS, `.${path.posix.normalize(decodeURIComponent(url.pathname.slice("/assets".length)))}`);
    if (!file.startsWith(ASSETS + path.sep) || path.extname(file) !== ".png" || !fs.existsSync(file)) throw new Refusal(404, "No such sprite sheet");
    const tag = `"${fs.statSync(file).mtimeMs}"`;
    if (req.headers["if-none-match"] === tag) return void res.writeHead(304).end();
    return send(fs.readFileSync(file), ".png", { "cache-control": "no-cache", etag: tag });
  }
  if (route === "GET /") return send(fs.readFileSync(path.join(HERE, "web/index.html")), ".html", { "content-security-policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
  if (route === "GET /style.css") return send(fs.readFileSync(path.join(HERE, "web/style.css")), ".css");
  if (route === "GET /app.js") return send(await bundle(), ".js");
  if (!url.pathname.startsWith("/api/")) throw new Refusal(404, "Nothing here");

  // EventSource can't send headers; what it's told is no secret
  if (route === "GET /api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    res.write(`data: ${JSON.stringify(looks.status)}\n\n`);
    listening.add(res);
    res.on("close", () => listening.delete(res));
    return;
  }
  if (req.headers[OWN_HEADER] !== "1") throw new Refusal(403, "Only the map editor's own page can ask for that");

  switch (route) {
    case "GET /api/start":
      return send(start);
    case "GET /api/types":
      return json(looks.types);
    case "POST /api/reload":
      readGame();
      looks.start();
      return json({});
    case "POST /api/looks": {
      const atoms = JSON.parse(await bodyOf(req)) as Atom[];
      // null is an answer (draw it as its type says); what isn't known yet is left out
      const found = await looks.ask(atoms);
      return json(Object.fromEntries(found.map((l, i) => [i, l] as const).filter(([, l]) => l !== undefined)));
    }
  }
  const folder: Pick<MapFolder, "list" | "read" | "mtime" | "write"> = url.pathname.startsWith("/api/stamp") ? stamps : maps;
  switch (route.replace("/api/stamp", "/api/map")) {
    case "GET /api/maps":
      return json(folder.list());
    case "GET /api/map":
      return json(folder.read(name()));
    case "GET /api/map/mtime":
      return json({ mtime: folder.mtime(name()) });
    case "PUT /api/map": {
      const expect = url.searchParams.get("expect");
      return json({ mtime: folder.write(name(), await bodyOf(req), expect === "any" ? "any" : expect ? Number(expect) : null) });
    }
  }
  // Only a stamp is ever deleted from here, never a map
  if (route === "DELETE /api/stamp") {
    stamps.remove(name());
    return json({});
  }
  throw new Refusal(404, "Nothing here");
}

function tell(event: unknown) {
  for (const res of listening) res.write(`data: ${JSON.stringify(event)}\n\n`);
}
looks.on("state", tell);
looks.on("types", () => tell({ types: true }));

function listen(port: number, tries: number): Promise<{ server: http.Server; port: number }> {
  return new Promise((done, fail) => {
    const server = http.createServer((req, res) => {
      answer(req, res, port).catch((e: Error) => {
        const status = e instanceof Refusal ? e.status : 500;
        if (status === 500) console.error(e);
        if (!res.headersSent) res.writeHead(status, { "content-type": TYPES[".json"] });
        res.end(JSON.stringify({ error: e.message }));
      });
    });
    server.once("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "EADDRINUSE" && tries > 1) listen(port + 1, tries - 1).then(done, fail);
      else fail(e);
    });
    server.listen(port, HOST, () => done({ server, port }));
  });
}

/** The map named on the command line, as the editor knows it */
function wanted(arg: string | undefined): string {
  if (!arg) return "";
  const full = path.resolve(process.env.INIT_CWD ?? process.cwd(), arg);
  const inside = path.relative(MAPS, full);
  return `#${encodeURI((inside.startsWith("..") ? arg : inside).split(path.sep).join("/"))}`;
}

readGame();
const port = Number(flags.port ?? process.env.MAP_EDITOR_PORT ?? DEFAULT_PORT);
const at = await listen(port, flags.port ? 1 : PORTS_TRIED);
const address = `http://localhost:${at.port}/${wanted(positionals[0])}`;
console.log(`The map editor is at ${address}  (Ctrl+C stops it)`);
console.log(flags["in-place"] ? `Saving over the game's maps in ${path.relative(ROOT, MAPS)}` : `Saved maps go to ${path.relative(ROOT, SAVED_MAPS)}. The game's own stay as they are (--in-place saves over them)`);
looks.start();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    looks.stop();
    process.exit(0);
  });
if (!flags["no-open"]) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawn(opener, [address], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}
