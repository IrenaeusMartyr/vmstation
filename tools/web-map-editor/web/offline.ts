/**
 * What web/api.ts is in the copy people download (server/package.ts makes it): no server, only the files beside
 * index.html. A page opened from the disk can't fetch those, so each is a script that hands over what it holds. What is
 * saved goes to a file on the computer and stays in the browser too, so the map opens again as it was left.
 */
import { atomSignature, type Atom } from "../core/map";
import { type LookList, lookFor } from "../core/looks";
import type { TypeDef } from "../core/types";
import type { Sheet } from "../server/files";
import { ApiError, type Api, type FileInfo, type ServerEvent } from "./api_types";

export { ApiError, type FileInfo, type ServerEvent };

interface Kept {
  path: string;
  text: string;
  mtime: number;
}
/** The File System Access API, which not every browser has */
interface FileHandle {
  createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void> }>;
}
type SavePicker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle>;

// ---- the files beside the page ----
const waiting = new Map<string, (v: unknown) => void>();
Object.assign(window, { mapEditorFile: (name: string, value: unknown) => waiting.get(name)?.(value) });

const opened = new Map<string, Promise<unknown>>();
function file<T>(name: string, kept = true): Promise<T> {
  const known = opened.get(name);
  if (known) return known as Promise<T>;
  const found = new Promise<T>((done, fail) => {
    const script = document.createElement("script");
    const end = () => {
      waiting.delete(name);
      script.remove();
    };
    waiting.set(name, (v) => (end(), done(v as T)));
    script.onerror = () => (end(), opened.delete(name), fail(new ApiError(404, `data/${name}.js is missing. Unpack the whole download, and open the index.html in it.`)));
    script.src = `data/${name.split("/").map(encodeURIComponent).join("/")}.js`;
    document.head.append(script);
  });
  if (kept) opened.set(name, found);
  return found;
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

// ---- saving to the computer ----
/** Where a map was saved since the page was opened, to save there again without asking */
const places = new Map<string, FileHandle>();

async function toDisk(path: string, text: string) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const pick = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (pick) {
    let place = places.get(path);
    try {
      place ??= await pick.call(window, { suggestedName: name, types: [{ description: "Map", accept: { "application/json": [".json"] } }] });
      const out = await place.createWritable();
      await out.write(text);
      await out.close();
      places.set(path, place);
      return;
    } catch (e) {
      places.delete(path);
      if ((e as Error).name === "AbortError") throw new ApiError(0, "Not saved");
      // Not allowed to write there, or not from a page like this one: handed over as a download instead
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

const NAME = /^[\w][\w .()+-]*(\/[\w][\w .()+-]*)*\.json$/;
const check = (path: string) => {
  if (!NAME.test(path)) throw new ApiError(400, "A map's name is letters, numbers, spaces, dots and dashes, and ends in .json");
};

const shipped = () => file<FileInfo[]>("maps");
const looks = () => file<LookList>("looks");

export const api: Api = {
  offline: true,
  start: () => file<{ types: Record<string, TypeDef>; sheets: Record<string, Sheet> }>("start", false),
  types: async () => ({}),
  looks: async (atoms: Atom[]) => {
    const known = await looks();
    return Object.fromEntries(atoms.map((a, i) => [i, lookFor(known, a, atomSignature(a))]));
  },
  sheet: (path: string) => file<string>(`sheets/${path}`, false),
  reload: async () => {},
  maps: {
    list: async () => {
      const mine = new Map((await keptOnes("map")).map((k) => [k.path, k]));
      const info = (k: Kept): FileInfo => ({ path: k.path, mtime: k.mtime, bytes: k.text.length, yours: true });
      const all = (await shipped()).map((f) => {
        const k = mine.get(f.path);
        mine.delete(f.path);
        return k ? info(k) : f;
      });
      return [...[...mine.values()].map(info), ...all];
    },
    read: async (path: string) => {
      const k = await keptOne("map", path);
      if (k) return { text: k.text, mtime: k.mtime };
      const f = (await shipped()).find((m) => m.path === path);
      if (!f) throw new ApiError(404, `There is no ${path}`);
      return { text: await file<string>(`maps/${path}`, false), mtime: f.mtime };
    },
    mtime: async (path: string) => ({ mtime: (await keptOne("map", path))?.mtime ?? (await shipped()).find((m) => m.path === path)?.mtime ?? null }),
    write: async (path: string, text: string, expect: number | null | "any") => {
      check(path);
      const { mtime: now } = await api.maps.mtime(path);
      if (expect !== "any" && now !== expect) throw new ApiError(409, expect === null ? `${path} exists already` : `${path} was changed in another tab since it was opened`);
      await toDisk(path, text);
      const mtime = Date.now();
      // No room, or not allowed to: the file on the computer is what counts
      await run("map", "readwrite", (s) => s.put({ path, text, mtime } satisfies Kept)).catch(() => {});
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
  events: (hear) => hear({ state: "ready" }),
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
