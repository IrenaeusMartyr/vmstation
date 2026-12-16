/** Keeps the process that runs the game's code (looks.ts), asks it things and remembers the answers between runs */
import { fork, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import type { Look, LooksReply, LooksRequest } from "../core/looks";
import { atomSignature, type Atom } from "../core/map";
import type { TypeDef } from "../core/types";
import { gameVersion, HERE, ROOT } from "./files";

const CACHE = path.join(HERE, ".cache");
const KEPT_LOOKS = path.join(CACHE, "looks.json");
const KEPT_TYPES = path.join(CACHE, "types.json");
const SAVE_AFTER_MS = 3000;
const LOG_KEPT = 4000;

export type State = { state: "starting" | "ready" | "failed"; error?: string };
/** Emits "state" when the game's code is ready or won't load, and "types" when it has told its types */
export class LooksProcess extends EventEmitter {
  status: State = { state: "starting" };
  /** The types as the game has them, code-made ones included: from the last run until this one's are in */
  types: Record<string, TypeDef> = {};
  private child: ChildProcess | null = null;
  private looks = new Map<string, Look | null>();
  private version = "";
  private waiting = new Map<number, (looks: (Look | null)[] | null) => void>();
  private next = 1;
  private log = "";
  private saving: NodeJS.Timeout | null = null;

  start() {
    this.stop();
    this.version = gameVersion();
    this.looks.clear();
    this.types = read<Record<string, TypeDef>>(KEPT_TYPES) ?? {};
    const kept = read<{ version: string; looks: [string, Look | null][] }>(KEPT_LOOKS);
    if (kept?.version === this.version) for (const [k, v] of kept.looks) this.looks.set(k, v);
    this.log = "";
    this.set({ state: "starting" });
    const child = fork(path.join(HERE, "server/looks.ts"), {
      cwd: path.join(ROOT, "server"),
      execArgv: ["--import", "tsx"],
      env: { ...process.env, VMSTATION_ENV: "testing", TSX_TSCONFIG_PATH: path.join(HERE, "tsconfig.json") },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    this.child = child;
    const listen = (d: Buffer) => (this.log = (this.log + d.toString()).slice(-LOG_KEPT));
    child.stdout!.on("data", listen);
    child.stderr!.on("data", listen);
    child.on("message", (m: LooksReply) => child === this.child && this.hear(m));
    child.on("error", (e) => child === this.child && this.set({ state: "failed", error: e.message }));
    child.on("exit", () => {
      if (child !== this.child) return;
      this.child = null;
      this.giveUp();
      if (this.status.state !== "failed") this.set({ state: "failed", error: readable(this.log) || "The game's code stopped" });
    });
  }

  stop() {
    const child = this.child;
    this.child = null;
    child?.kill();
    this.giveUp();
    this.save();
  }

  private giveUp() {
    for (const done of this.waiting.values()) done(null);
    this.waiting.clear();
  }

  private set(s: State) {
    this.status = s;
    this.emit("state", s);
  }

  private hear(m: LooksReply) {
    if (m.kind === "types") {
      this.types = m.types;
      write(KEPT_TYPES, m.types);
      this.emit("types");
    } else if (m.kind === "ready") this.set({ state: "ready" });
    else if (m.kind === "failed") this.set({ state: "failed", error: m.error });
    else {
      this.waiting.get(m.id)?.(m.looks);
      this.waiting.delete(m.id);
    }
  }

  /** What these atoms look like, null for one that's best drawn as its type says. Undefined for the ones it can't say
   *  yet, as the game's code isn't running */
  async ask(atoms: Atom[]): Promise<(Look | null | undefined)[]> {
    const keys = atoms.map(atomSignature);
    const missing = [...new Map(keys.map((k, i) => [k, atoms[i]])).entries()].filter(([k]) => !this.looks.has(k));
    if (missing.length && this.status.state === "ready" && this.child) {
      const request: LooksRequest = { id: this.next++, atoms: missing.map(([, a]) => a) };
      const version = this.version;
      const looks = await new Promise<(Look | null)[] | null>((done) => {
        this.waiting.set(request.id, done);
        this.child!.send(request);
      });
      if (looks && version === this.version) {
        missing.forEach(([k], i) => this.looks.set(k, looks[i]));
        this.saving ??= setTimeout(() => this.save(), SAVE_AFTER_MS);
      }
    }
    return keys.map((k) => this.looks.get(k));
  }

  private save() {
    if (!this.saving) return;
    clearTimeout(this.saving);
    this.saving = null;
    write(KEPT_LOOKS, { version: this.version, looks: [...this.looks] });
  }
}

/** The end of what it printed, without the lines of packed code node quotes */
const readable = (log: string) => log.split("\n").filter((l) => l.trim() && l.length < 300).slice(-15).join("\n");

function read<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}
function write(file: string, what: unknown) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(what));
  } catch (e) {
    console.warn(`could not write ${file}: ${(e as Error).message}`);
  }
}
