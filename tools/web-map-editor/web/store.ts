/** What's kept in the browser: how the editor was left, and work that isn't saved yet, for when it ends badly */

export function load<T>(key: string, otherwise: T): T {
  try {
    return (JSON.parse(localStorage.getItem(`map-editor.${key}`) ?? "null") as T) ?? otherwise;
  } catch {
    return otherwise;
  }
}
export function keep(key: string, value: unknown) {
  try {
    localStorage.setItem(`map-editor.${key}`, JSON.stringify(value));
  } catch {
    // No room, or not allowed: it just won't be remembered
  }
}

/** A map with changes that aren't in its file */
export interface Unsaved {
  id: string;
  path: string | null;
  mtime: number | null;
  text: string;
  when: number;
}

const DB = "map-editor";
const STORE = "unsaved";
function db(): Promise<IDBDatabase> {
  return new Promise((done, fail) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
    open.onsuccess = () => done(open.result);
    open.onerror = () => fail(open.error);
  });
}
async function run<T>(mode: IDBTransactionMode, what: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const d = await db();
    return await new Promise((done, fail) => {
      const r = what(d.transaction(STORE, mode).objectStore(STORE));
      r.onsuccess = () => done(r.result);
      r.onerror = () => fail(r.error);
    });
  } catch {
    return null;
  }
}
export const unsaved = {
  all: async () => (await run<Unsaved[]>("readonly", (s) => s.getAll())) ?? [],
  put: (u: Unsaved) => run("readwrite", (s) => s.put(u)),
  remove: (id: string) => run("readwrite", (s) => s.delete(id)),
};
