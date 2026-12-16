/** What the editor asks of whatever is behind it: server/index.ts (web/api.ts), or the files of a download (web/offline.ts) */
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
  /** In a download: changed or brought in by whoever is using it */
  yours?: boolean;
}
export interface ServerEvent {
  state?: "starting" | "ready" | "failed";
  error?: string;
  types?: boolean;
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
  /** A download, with no game and no server behind it */
  offline: boolean;
  start(): Promise<{ types: Record<string, TypeDef>; sheets: Record<string, Sheet> }>;
  types(): Promise<Record<string, TypeDef>>;
  looks(atoms: Atom[]): Promise<Record<string, Look | null>>;
  /** Where an icon sheet's picture is */
  sheet(path: string): string | Promise<string>;
  reload(): Promise<unknown>;
  maps: Files;
  stamps: Files & { remove(path: string): Promise<unknown> };
  events(hear: (e: ServerEvent) => void): void;
  /** Offline: takes in a map file from the computer, and says what it's called here */
  bring?(name: string, text: string): Promise<string>;
  /** Offline: forgets what was saved of a map that came with the editor */
  original?(path: string): Promise<void>;
}
