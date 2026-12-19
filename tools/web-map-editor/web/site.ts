/**
 * What web/api.ts is on the website (server/site.ts makes it): the website only hands over files. They go into the
 * browser's storage, the page itself among them, and once all of it is there the editor runs from there, without the
 * website (web/worker.ts). What is saved stays in the browser too: nothing is ever sent.
 */
import { atomSignature, type Atom } from "../core/map";
import { type LookList, lookFor } from "../core/looks";
import type { TypeDef } from "../core/types";
import type { Sheet } from "../server/files";
import { CACHE, LIST, PAGE, WORKER, type SiteFile } from "./site_files";
import { ApiError, type Api, type FileInfo, type ServerEvent } from "./api_types";

export { ApiError, type FileInfo, type ServerEvent };

interface Kept {
  path: string;
  text: string;
  mtime: number;
}

// ---- what comes from the website ----
const AT_ONCE = 6;

/** The browser's storage for pages. Only there over https and on this computer itself; without it, the browser's own
 *  cache has to do */
const storage = (): Promise<Cache | null> => ("caches" in window ? caches.open(CACHE).catch(() => null) : Promise.resolve(null));

async function get(url: string): Promise<Response> {
  const answer = await fetch(url).catch(() => null);
  if (!answer) throw new ApiError(0, "The website isn't answering. Nothing you've done here is lost.");
  if (!answer.ok) throw new ApiError(answer.status, "The website has a newer map editor by now. Save, and reload the page.");
  return answer;
}

/** The list of everything the editor is made of. It's only in the browser's storage once everything on it is, and the
 *  editor goes by that one until it's told to take the website's */
const keptList = async () => (await (await storage())?.match(LIST))?.text();
const websiteList = async () => (await get(LIST)).text();
const filesOn = (list: string) => JSON.parse(list) as SiteFile[];
let listing: Promise<Map<string, SiteFile>> | null = null;
const siteFiles = () => (listing ??= (async () => new Map(filesOn((await keptList()) ?? (await websiteList())).map((f) => [f.name, f])))());

const fetching = new Map<string, Promise<Response>>();
/** A file of the website's, from the browser's storage if it's there, and put there if it isn't */
async function take({ url }: SiteFile): Promise<Response> {
  const store = await storage();
  const kept = await store?.match(url);
  if (kept) return kept;
  let coming = fetching.get(url);
  if (!coming) {
    coming = get(url).then(async (answer) => {
      // No room: it's used now and fetched again another time
      await store?.put(url, answer.clone()).catch(() => {});
      return answer;
    });
    fetching.set(url, coming);
    const end = () => void fetching.delete(url);
    coming.then(end, end);
  }
  return (await coming).clone();
}
async function file(name: string): Promise<Response> {
  const entry = (await siteFiles()).get(name);
  if (!entry) throw new ApiError(404, `The editor has no ${name}`);
  return take(entry);
}
const opened = new Map<string, Promise<unknown>>();
/** Read once and held on to */
function held<T>(name: string): Promise<T> {
  let found = opened.get(name) as Promise<T> | undefined;
  if (!found) {
    found = file(name).then((r) => r.json() as Promise<T>);
    opened.set(name, found);
    found.catch(() => opened.delete(name));
  }
  return found;
}

/** Puts everything on the list in the browser's storage, then the list itself, and takes out what isn't on it. Says
 *  whether all of it is there */
async function keepAll(list: string, hear: (e: ServerEvent) => void): Promise<boolean> {
  const store = await storage();
  if (!store) return false;
  const files = filesOn(list);
  const here = new Set((await store.keys()).map((r) => r.url));
  const address = (url: string) => new URL(url, location.href).href;
  const missing = files.filter((f) => !here.has(address(f.url)));
  const total = missing.reduce((n, f) => n + f.bytes, 0);
  let done = 0;
  let failed = false;
  const worker = async () => {
    for (let f = missing.shift(); f && !failed; f = missing.shift()) {
      try {
        await take(f);
      } catch {
        // Whatever is missing is fetched when it's needed, or the next time the page is opened
        failed = true;
        return;
      }
      done += f.bytes;
      hear({ kept: done / total });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  hear({ kept: 1 });
  const now = new Set((await store.keys()).map((r) => r.url));
  if (failed || files.some((f) => !now.has(address(f.url)))) return false;
  await store.put(LIST, new Response(list, { headers: { "content-type": "application/json" } }));
  const current = new Set([LIST, ...files.map((f) => f.url)].map(address));
  for (const url of now) if (!current.has(url)) await store.delete(url);
  return true;
}

/** Everything into the browser's storage the first time. After that the website is only asked whether it has a newer one */
async function settle(hear: (e: ServerEvent) => void) {
  const kept = await keptList();
  if (kept === undefined) await keepAll(await websiteList(), hear);
  // The page comes out of the storage as well from now on
  await navigator.serviceWorker?.register(WORKER, { scope: PAGE }).catch(() => {});
  if (kept !== undefined && (await websiteList()) !== kept) hear({ newer: true });
}

// ---- what's kept in the browser ----
const STORES = ["map", "stamp"] as const;
let opening: Promise<IDBDatabase> | null = null;
const database = () =>
  (opening ??= new Promise<IDBDatabase>((done, fail) => {
    const open = indexedDB.open("map-editor-files", 1);
    open.onupgradeneeded = () => STORES.forEach((s) => open.result.createObjectStore(s, { keyPath: "path" }));
    open.onsuccess = () => done(open.result);
    open.onerror = () => fail(open.error);
  }));
async function run<T>(store: (typeof STORES)[number], mode: IDBTransactionMode, what: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await database();
  return new Promise((done, fail) => {
    const r = what(d.transaction(store, mode).objectStore(store));
    r.onsuccess = () => done(r.result);
    r.onerror = () => fail(r.error);
  });
}
const keptOnes = (store: (typeof STORES)[number]) => run<Kept[]>(store, "readonly", (s) => s.getAll() as IDBRequest<Kept[]>).catch(() => []);
const keptOne = (store: (typeof STORES)[number], path: string) => run<Kept | undefined>(store, "readonly", (s) => s.get(path) as IDBRequest<Kept | undefined>).catch(() => undefined);

const NAME = /^[\w][\w .()+-]*(\/[\w][\w .()+-]*)*\.json$/;
const check = (path: string) => {
  if (!NAME.test(path)) throw new ApiError(400, "A map's name is letters, numbers, spaces, dots and dashes, and ends in .json");
};

const shipped = () => held<FileInfo[]>("maps");
const looks = () => held<LookList>("looks");

export const api: Api = {
  hosted: true,
  start: async () => (await file("start")).json() as Promise<{ types: Record<string, TypeDef>; sheets: Record<string, Sheet> }>,
  types: async () => ({}),
  looks: async (atoms: Atom[]) => {
    const known = await looks();
    return Object.fromEntries(atoms.map((a, i) => [i, lookFor(known, a, atomSignature(a))]));
  },
  sheet: async (path: string) => URL.createObjectURL(await (await file(`sheets/${path}`)).blob()),
  reload: async () => {},
  maps: {
    list: async () => {
      const mine = new Map((await keptOnes("map")).map((k) => [k.path, k]));
      const info = (k: Kept, station?: boolean): FileInfo => ({ path: k.path, mtime: k.mtime, bytes: k.text.length, yours: true, ...(station ? { station } : {}) });
      const all = (await shipped()).map((f) => {
        const k = mine.get(f.path);
        mine.delete(f.path);
        return k ? info(k, f.station) : f;
      });
      return [...[...mine.values()].map((k) => info(k)), ...all];
    },
    read: async (path: string) => {
      const k = await keptOne("map", path);
      if (k) return { text: k.text, mtime: k.mtime };
      const f = (await shipped()).find((m) => m.path === path);
      if (!f) throw new ApiError(404, `There is no ${path}`);
      return { text: await (await file(`maps/${path}`)).text(), mtime: f.mtime };
    },
    mtime: async (path: string) => ({ mtime: (await keptOne("map", path))?.mtime ?? (await shipped()).find((m) => m.path === path)?.mtime ?? null }),
    write: async (path: string, text: string, expect: number | null | "any") => {
      check(path);
      const { mtime: now } = await api.maps.mtime(path);
      if (expect !== "any" && now !== expect) throw new ApiError(409, expect === null ? `${path} exists already` : `${path} was changed in another tab since it was opened`);
      const mtime = Date.now();
      await run("map", "readwrite", (s) => s.put({ path, text, mtime } satisfies Kept)).catch(() => {
        throw new ApiError(0, "The browser has no room for it, or doesn't let pages keep anything. File > Download to this computer saves it as a file.");
      });
      // Asked for once there is something of theirs to lose: the browser clears a page's storage when the disk fills up otherwise
      void navigator.storage?.persist?.().catch(() => false);
      return { mtime };
    },
  },
  stamps: {
    list: async () => (await keptOnes("stamp")).map((k) => ({ path: k.path, mtime: k.mtime, bytes: k.text.length })),
    read: async (path: string) => {
      const k = await keptOne("stamp", path);
      if (!k) throw new ApiError(404, `There is no ${path}`);
      return k;
    },
    mtime: async (path: string) => ({ mtime: (await keptOne("stamp", path))?.mtime ?? null }),
    write: async (path: string, text: string, expect: number | null | "any") => {
      check(path);
      if (expect !== "any" && ((await keptOne("stamp", path))?.mtime ?? null) !== expect) throw new ApiError(409, `${path} exists already`);
      const mtime = Date.now();
      await run("stamp", "readwrite", (s) => s.put({ path, text, mtime } satisfies Kept));
      return { mtime };
    },
    remove: (path: string) => run("stamp", "readwrite", (s) => s.delete(path)),
  },
  events: (hear) => {
    hear({ state: "ready" });
    void settle(hear).catch(() => {});
    api.update = async () => {
      if (!(await keepAll(await websiteList(), hear))) throw new ApiError(0, "The newer editor couldn't be downloaded whole. This one is still here.");
    };
  },
  bring: async (name: string, text: string) => {
    // Never over a map that's here already: one of the same name that differs gets a number
    const clean = name.replace(/\.json$/i, "").replace(/[^\w .()+-]+/g, "_").replace(/^\W+/, "") || "map";
    for (let n = 1; ; n++) {
      const path = `${clean}${n > 1 ? ` (${n})` : ""}.json`;
      const there = await api.maps.read(path).catch(() => null);
      if (there && there.text !== text) continue;
      if (!there) await run("map", "readwrite", (s) => s.put({ path, text, mtime: Date.now() } satisfies Kept));
      return path;
    }
  },
  original: async (path: string) => {
    if (!(await shipped()).some((m) => m.path === path)) throw new ApiError(404, `${path} didn't come with the editor`);
    await run("map", "readwrite", (s) => s.delete(path));
  },
};
