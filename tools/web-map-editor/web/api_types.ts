/** What the editor asks of whatever is behind it: server/index.ts (web/api.ts), or the website and the browser's storage (web/site.ts) */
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

export interface FileInfo {
  path: string;
  mtime: number;
  bytes: number;
  /** On the website: changed or brought in by whoever is using it */
  yours?: boolean;
  /** A station the game plays: a station config beside the maps names it */
  station?: boolean;
}
export interface ServerEvent {
  state?: "starting" | "ready" | "failed";
  error?: string;
  types?: boolean;
  /** On the website: how much of the editor is in the browser's storage by now, 0 to 1 */
  kept?: number;
  /** On the website: there is a newer editor than the one in the browser's storage */
  newer?: boolean;
}

/** A folder of maps or stamps */
export interface Files {
  list(): Promise<FileInfo[]>;
  read(path: string): Promise<{ text: string; mtime: number }>;
  mtime(path: string): Promise<{ mtime: number | null }>;
  /** Writes a file if it's still the one that was last seen: `expect` is when it was changed, null for a new one */
  write(path: string, text: string, expect: number | null | "any"): Promise<{ mtime: number }>;
}

export interface Api {
  /** On the website: no game behind it, and what's saved stays in the browser */
  hosted: boolean;
  start(): Promise<{ types: Record<string, TypeDef>; sheets: Record<string, Sheet> }>;
  types(): Promise<Record<string, TypeDef>>;
  looks(atoms: Atom[]): Promise<Record<string, Look | null>>;
  /** Where an icon sheet's picture is */
  sheet(path: string): string | Promise<string>;
  reload(): Promise<unknown>;
  maps: Files;
  stamps: Files & { remove(path: string): Promise<unknown> };
  events(hear: (e: ServerEvent) => void): void;
  /** On the website: takes in a map file from the computer, and says what it's called here */
  bring?(name: string, text: string): Promise<string>;
  /** On the website: takes the newer editor into the browser's storage, saying how far it is */
  update?(): Promise<void>;
  /** On the website: forgets what was saved of a map that came with the editor */
  original?(path: string): Promise<void>;
}
