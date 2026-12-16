/** Talking to server/index.ts */
import type { Look } from "../core/looks";
import type { Atom } from "../core/map";
import type { TypeDef } from "../core/types";
import type { Sheet } from "../server/files";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, query: Record<string, string> = {}, body?: string): Promise<T> {
  const q = new URLSearchParams(query).toString();
  let res: Response;
  try {
    res = await fetch(`/api/${path}${q ? `?${q}` : ""}`, { method, body, headers: { "x-map-editor": "1" } });
  } catch {
    throw new ApiError(0, "The editor's server isn't answering. Start build/map-editor.sh again; nothing you've done here is lost.");
  }
  const out = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, out.error ?? res.statusText);
  return out;
}

export interface FileInfo {
  path: string;
  mtime: number;
  bytes: number;
}
export interface ServerEvent {
  state?: "starting" | "ready" | "failed";
  error?: string;
  types?: boolean;
}

const files = (what: "map" | "stamp") => ({
  list: () => call<FileInfo[]>("GET", `${what}s`),
  read: (path: string) => call<{ text: string; mtime: number }>("GET", what, { path }),
  mtime: (path: string) => call<{ mtime: number | null }>("GET", `${what}/mtime`, { path }),
  write: (path: string, text: string, expect: number | null | "any") => call<{ mtime: number }>("PUT", what, { path, ...(expect === null ? {} : { expect: String(expect) }) }, text),
});

export const api = {
  start: () => call<{ types: Record<string, TypeDef>; sheets: Record<string, Sheet> }>("GET", "start"),
  types: () => call<Record<string, TypeDef>>("GET", "types"),
  looks: (atoms: Atom[]) => call<Record<string, Look | null>>("POST", "looks", {}, JSON.stringify(atoms)),
  reload: () => call("POST", "reload"),
  maps: files("map"),
  stamps: { ...files("stamp"), remove: (path: string) => call("DELETE", "stamp", { path }) },
  events(hear: (e: ServerEvent) => void) {
    const source = new EventSource("/api/events");
    source.onmessage = (m) => hear(JSON.parse(m.data as string) as ServerEvent);
  },
};
