// SDQL_2.dm: Structured Datum Query Language. SELECT, UPDATE, CALL and DELETE over the world's objects, as written:
//
//	SELECT /mob FROM world WHERE z == 1
//	UPDATE /obj/machinery/power/apc SET cell.charge = cell.maxcharge
//	CALL qdel() ON /obj/item/toy WHERE name == "toy sword"
//	USING PROCCALL = BLOCKING, SELECT = FORCE_NULLS, PRIORITY = HIGH SELECT /mob FROM world WHERE z == 1
//
// Each query runs as a datum the admins can halt, rerun or delete from the SDQL2 stat panel. A proc is a method of the
// object; a global proc or global var is an export of the server's modules, found by name
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Player } from "../../net/player";
import { Datum } from "../../engine/datum";
import { Atom, escapeHtml as e } from "../../engine/atom";
import { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { Master } from "../../controllers/master";
import { ROOT, settings } from "../../config";
import { log, LogCategory, info } from "../../log";
import { messageAdmins, messageAdminsHtml } from "../../game/announce";
import { displayTimeText } from "../../game/util";
import { keyName } from "../../game/investigate";
import { adminJmp } from "../../game/admin_links";
import { prompts } from "../../game/input";
import { addVerb, clientStatTabs } from "../../game/verbs";
import { registerUI } from "../../game/ui";
import { SSblackbox, FeedbackType } from "../../game/blackbox";
import { isSubtype } from "../../engine/typetree";
import { R_DEBUG } from "../rights";
import { keyNameOf } from "../ahelp";
import { REF, locate, markedDatumOf, sealed, vvEditVar, viewVariablesOf } from "../view_variables";
import { isAdminAdvancedProcCall, procCallRefused, wrapAdminProcCall } from "../callproc";
import { DMList, SdqlPath } from "./dmlist";
import { SdqlParser, sdql2Tokenize } from "./parser";
import type { StatTab } from "@vmstation/shared";
import { hrefToken } from "../holder";

export const enum Sdql2State {
  Error = 0,
  Idle = 1,
  Presearch = 2,
  Searching = 3,
  Executing = 4,
  Switching = 5,
  Halting = 6,
}

export const enum Sdql2Option {
  SelectOutputSkipNulls = 1 << 0,
  BlockingCalls = 1 << 1,
  /** High priority SDQL query, allow using almost all of the tick */
  HighPriority = 1 << 2,
  DoNotAutogc = 1 << 3,
  Sequential = 1 << 4,
}
const SDQL2_OPTIONS_DEFAULT = Sdql2Option.SelectOutputSkipNulls;

/** CHECK_TICK's TICK_LIMIT_RUNNING, and CHECK_TICK_HIGH_PRIORITY's limit, as parts of a tick */
const TICK_LIMIT_RUNNING = 0.8;
const TICK_LIMIT_HIGH_PRIORITY = 0.95;
/** REALTIMEOFDAY, in deciseconds */
const realtimeofday = () => Date.now() / 100;

/** The SDQL2_STAGE_SWITCH_CHECK's CRASH(): the query stops where it is */
class Sdql2Crash extends Error {}
/** SDQL2_HALT_CHECK's early return */
class Sdql2Halt extends Error {}

/** GLOB: the global vars and procs, each an export of some module */
class GlobalVars {
  readonly type = "/datum/controller/global_vars";
  readonly name = "GLOB";
}
export const GLOB = new GlobalVars();

const SRC = path.join(ROOT, "server", "src");
const globalFiles = new Map<string, string | null>();
/** The module exporting a global of this name, if any: not one of those admin-called procs may not reach (the
 * database, the settings, sign-in and the console) */
function findGlobal(name: string): string | null {
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) return null;
  if (globalFiles.has(name)) return globalFiles.get(name)!;
  const pattern = new RegExp(`^export (?:const|let|var|class|function|async function) ${name.replace(/\$/g, "\\$")}\\b`, "m");
  const walk = (dir: string): string | null => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        const found = walk(full);
        if (found) return found;
      } else if (ent.name.endsWith(".ts") && !ent.name.endsWith(".test.ts") && !procCallRefused(full) && pattern.test(fs.readFileSync(full, "utf8"))) return full;
    }
    return null;
  };
  const file = walk(SRC);
  globalFiles.set(name, file);
  return file;
}
/** GLOB.vars[name], or undefined if there's no such global var */
async function globalVar(name: string): Promise<unknown> {
  const file = findGlobal(name);
  if (!file) return undefined;
  const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  return name in mod && typeof mod[name] !== "function" ? mod[name] : undefined;
}

const isList = (x: unknown): x is unknown[] | Map<unknown, unknown> | Set<unknown> | DMList => Array.isArray(x) || x instanceof Map || x instanceof Set || x instanceof DMList;
const listItems = (x: unknown[] | Map<unknown, unknown> | Set<unknown> | DMList): unknown[] => (x instanceof Map ? [...x.keys()] : x instanceof Set ? [...x] : x instanceof DMList ? x.items : x);
/** is_proper_datum(): istype(thing, /datum) || istype(thing, /client) */
function isProperDatum(thing: unknown): thing is object {
  return !!thing && typeof thing === "object" && !isList(thing) && !(thing instanceof SdqlPath) && thing !== world;
}
/** D.vars.Find(name): a field of the object, not a proc; nothing of the database or the settings */
const hasVar = (D: object, name: unknown) => typeof name === "string" && !sealed(D) && name in D && typeof (D as Record<string, unknown>)[name] !== "function";
/** hascall(); nothing of the database or the settings */
const hascall = (D: object, name: unknown) => typeof name === "string" && !sealed(D) && typeof (D as Record<string, unknown>)[name] === "function";
/** "[x]" */
function textOf(x: unknown): string {
  if (x === null || x === undefined) return "";
  if (typeof x === "object") {
    if (isList(x)) return "/list";
    const name = (x as { name?: unknown }).name;
    return typeof name === "string" ? name : String((x as { type?: unknown }).type ?? "/datum");
  }
  return String(x);
}
/** istype(D, type) and typecacheof(type)[D.type] */
function isOfType(D: unknown, type: string): boolean {
  if (!D || typeof D !== "object") return false;
  if (D instanceof Datum) return D.isType(type);
  const t = (D as { type?: unknown }).type;
  return typeof t === "string" && (t === type || isSubtype(t, type));
}
/** for(var/datum/d in world): the world's atoms, turfs and areas */
function worldContents(): Atom[] {
  const out: Atom[] = [...world.areas.values()];
  for (const lvl of world.levels) for (const T of lvl.turfs) if (T) out.push(T);
  for (const a of world.atoms.values()) out.push(a);
  return out;
}
const num = (x: unknown) => (typeof x === "number" ? x : x === null || x === undefined ? 0 : Number(x) || 0);
/** DM's == : the same value, or the same object */
const dmEquals = (a: unknown, b: unknown) => (a === undefined ? null : a) === (b === undefined ? null : b);
const dmCompare = (a: unknown, b: unknown) => (typeof a === "string" && typeof b === "string" ? (a < b ? -1 : a > b ? 1 : 0) : num(a) - num(b));

type Sdql2Count = number | unknown[] | Map<unknown, boolean> | null;

/** GLOB.sdql2_queries */
export const sdql2Queries: Sdql2Query[] = [];
let idAssign = 1;
let resultOffset = 0;

/** /datum/SDQL2_query */
export class Sdql2Query extends Datum {
  queryTree: DMList | null;
  state = Sdql2State.Idle;
  options: number = SDQL2_OPTIONS_DEFAULT;
  /** Run things like proccalls without using admin protections */
  superuser = false;
  /** Allow admins to do things to this excluding varedit these two vars */
  allowAdminInteract = true;
  /** id: the query's number, Datum's own id being the network's */
  queryId = 0;
  qdelOnFinish = false;

  // Last run
  finished = false;
  startTime = 0;
  endTime = 0;
  whereSwitched = false;
  showNextToUserkey: string | null = null;
  // Select query only
  selectRefs: Map<unknown, boolean> | null = null;
  selectText: string[] | null = null;
  // Runtime tracked: a number except while the search or execution is changing them, when they're the list being built
  objCountAll: Sdql2Count = null;
  objCountEligible: Sdql2Count = null;
  objCountFinished: Sdql2Count = null;

  /** The usr of the run: the admin who started or restarted it */
  usr: Player | null = null;
  private lastYield = Date.now();

  constructor(tree: DMList | null, usr: Player | null, SU = false, adminInteract = true, options: number = SDQL2_OPTIONS_DEFAULT, finishedQdel = false) {
    super();
    this.type = "/datum/SDQL2_query";
    this.queryTree = tree;
    this.usr = usr;
    if (isAdminAdvancedProcCall(usr) || !tree?.len) {
      this.qdel();
      return;
    }
    sdql2Queries.push(this);
    this.superuser = SU;
    this.allowAdminInteract = adminInteract;
    this.options = options;
    this.queryId = idAssign++;
    this.qdelOnFinish = finishedQdel;
  }

  get name() {
    return `SDQL2 query #${this.queryId}`;
  }

  override destroy() {
    this.state = Sdql2State.Halting;
    this.queryTree = null;
    this.objCountAll = null;
    this.objCountEligible = null;
    this.objCountFinished = null;
    this.selectText = null;
    this.selectRefs = null;
    const i = sdql2Queries.indexOf(this);
    if (i >= 0) sdql2Queries.splice(i, 1);
    super.destroy();
  }

  /** vv_edit_var(): the protections can't be edited */
  vvEditVar(varName: string): boolean {
    if (!this.allowAdminInteract) return false;
    return !(varName === "superuser" || varName === "allowAdminInteract" || varName === "queryTree");
  }

  /** CanProcCall() */
  canProcCall(): boolean {
    return this.allowAdminInteract;
  }

  get isRunning() {
    return this.state === Sdql2State.Executing || this.state === Sdql2State.Searching || this.state === Sdql2State.Switching || this.state === Sdql2State.Presearch;
  }

  private selectedText(): string[] | null {
    return this.selectText;
  }

  /** SDQL2_HALT_CHECK */
  private haltCheck() {
    if (!this.isRunning) {
      this.state = Sdql2State.Halting;
      throw new Sdql2Halt();
    }
  }

  /** SDQL2_TICK_CHECK: CHECK_TICK, or CHECK_TICK_HIGH_PRIORITY */
  private async tickCheck() {
    const limit = Master.tickMs * (this.options & Sdql2Option.HighPriority ? TICK_LIMIT_HIGH_PRIORITY : TICK_LIMIT_RUNNING);
    if (Date.now() - this.lastYield < limit) return;
    await new Promise((r) => setImmediate(r));
    this.lastYield = Date.now();
  }

  /** SDQL2_STAGE_SWITCH_CHECK */
  private stageSwitchCheck(): boolean {
    if (this.state !== Sdql2State.Switching) {
      if (this.state === Sdql2State.Halting) {
        this.state = Sdql2State.Idle;
        return false;
      }
      this.state = Sdql2State.Error;
      throw new Sdql2Crash("SDQL2 fatal error");
    }
    return true;
  }

  getQueryText(): string {
    const out: string[] = [];
    if (this.queryTree) recursiveListPrint(out, this.queryTree);
    return out.join("");
  }

  textState(): string {
    switch (this.state) {
      case Sdql2State.Error:
        return "###ERROR";
      case Sdql2State.Idle:
        return "####IDLE";
      case Sdql2State.Presearch:
        return "PRESEARCH";
      case Sdql2State.Searching:
        return "SEARCHING";
      case Sdql2State.Executing:
        return "EXECUTING";
      case Sdql2State.Switching:
        return "SWITCHING";
      case Sdql2State.Halting:
        return "##HALTING";
    }
  }

  /** generate_stat(): the two statclick lines of the query */
  generateStat(lines: [string, string][], clicks: NonNullable<StatTab["clicks"]>) {
    if (!this.allowAdminInteract) return;
    const count = (c: Sdql2Count) => (c instanceof Map ? c.size : Array.isArray(c) ? c.length : c === null ? "0" : c);
    clicks[lines.length] = { ui: "sdql2", act: "delete", params: { id: this.queryId } };
    lines.push([`${this.queryId}\t\t`, `DELETE QUERY | STATE : ${this.textState()} | ALL/ELIG/FIN ${count(this.objCountAll)}/${count(this.objCountEligible)}/${count(this.objCountFinished)} - ${this.getQueryText()}`]);
    clicks[lines.length] = { ui: "sdql2", act: "action", params: { id: this.queryId } };
    lines.push(["\t\t\t", this.isRunning ? "HALT" : "RUN"]);
  }

  deleteClick(usr: Player) {
    this.adminDel(usr);
  }

  actionClick(usr: Player) {
    if (this.isRunning) this.adminHalt(usr);
    else this.adminRun(usr);
  }

  adminHalt(user: Player) {
    if (!this.isRunning) return;
    const msg = `${keyNameOf(user)} has halted query #${this.queryId}`;
    messageAdmins(msg);
    log(LogCategory.Admin, msg);
    this.state = Sdql2State.Halting;
  }

  adminRun(user: Player) {
    if (this.isRunning) return;
    const msg = `${keyNameOf(user)} has (re)started query #${this.queryId}`;
    messageAdmins(msg);
    log(LogCategory.Admin, msg);
    this.showNextToUserkey = user.userkey;
    this.usr = user;
    this.aRun();
  }

  adminDel(user: Player) {
    const msg = `${keyNameOf(user)} has stopped + deleted query #${this.queryId}`;
    messageAdmins(msg);
    log(LogCategory.Admin, msg);
    this.qdel();
  }

  setOption(name: unknown, value: unknown) {
    switch (name) {
      case "select":
        if (value === "force_nulls") this.options &= ~Sdql2Option.SelectOutputSkipNulls;
        break;
      case "proccall":
        if (value === "blocking") this.options |= Sdql2Option.BlockingCalls;
        break;
      case "priority":
        if (value === "high") this.options |= Sdql2Option.HighPriority;
        break;
      case "autogc":
        if (value === "keep_alive") this.options |= Sdql2Option.DoNotAutogc;
        break;
      case "sequential":
        if (value === "true") this.options |= Sdql2Option.Sequential;
        break;
    }
  }

  /** ARun(): INVOKE_ASYNC(src, PROC_REF(Run)) */
  aRun() {
    void this.run().catch((err: unknown) => {
      if (err instanceof Sdql2Halt) return;
      if (!(err instanceof Sdql2Crash)) this.usr?.toChat(`<span class='danger'>Runtime in SDQL2 query #${this.queryId}: ${e(String((err as Error).message ?? err))}</span>`);
      if (!this.destroyed) this.state = Sdql2State.Error;
    });
  }

  async run(): Promise<boolean> {
    if (this.isRunning || !this.queryTree) return false;
    const options = this.queryTree.get("options");
    if (options instanceof DMList) for (const name of options.items) this.setOption(name, options.get(name));
    this.selectRefs = new Map();
    this.selectText = null;
    this.objCountAll = 0;
    this.objCountEligible = 0;
    this.objCountFinished = 0;
    this.startTime = realtimeofday();
    this.lastYield = Date.now();

    this.state = Sdql2State.Presearch;
    const searchTree = await this.preSearch();
    if (!this.stageSwitchCheck()) return false;

    this.state = Sdql2State.Searching;
    const found = await this.search(searchTree as DMList);
    if (!this.stageSwitchCheck()) return false;

    this.state = Sdql2State.Executing;
    await this.execute(found);
    if (!this.stageSwitchCheck()) return false;

    this.endTime = realtimeofday();
    this.state = Sdql2State.Idle;
    this.finished = true;
    if (this.showNextToUserkey) {
      const C = [...world.players].find((P) => P.userkey === this.showNextToUserkey);
      if (C) {
        const count = (c: Sdql2Count) => (c instanceof Map ? c.size : Array.isArray(c) ? c.length : c);
        C.toChat(`<span class='admin'>SDQL query results: ${e(this.getQueryText())}<br>SDQL query completed: ${count(this.objCountAll)} objects selected by path, and ${this.whereSwitched ? `${count(this.objCountEligible)} objects executed on after WHERE keyword selection.` : ""}<br>SDQL query took ${displayTimeText(this.endTime - this.startTime)} to complete.</span>`);
        const selectText = this.selectedText();
        if (selectText?.length) {
          const text = selectText.join("");
          C.openWindow({ id: `SDQL-result-${resultOffset++}`, kind: "browse", title: "", width: 480, height: 480, data: { html: text } });
        }
      }
    }
    this.showNextToUserkey = null;
    if (this.qdelOnFinish) this.qdel();
    return true;
  }

  async preSearch(): Promise<unknown> {
    this.haltCheck();
    const tree = this.queryTree!;
    let out: unknown = null;
    switch (tree.at(1)) {
      case "explain":
        sdqlTestout(this.usr, tree.get("explain") as DMList);
        this.state = Sdql2State.Halting;
        return null;
      case "call":
        out = tree.get("on");
        break;
      case "select":
      case "delete":
      case "update":
        out = tree.get(tree.at(1));
        break;
    }
    this.state = Sdql2State.Switching;
    return out;
  }

  async search(tree: DMList): Promise<unknown[]> {
    this.haltCheck();
    const type = tree.at(1);
    const from = tree.at(2) as DMList;
    let objs: unknown[] = await this.sdqlGetAll(type, await this.sdqlFromObjs(from));
    await this.tickCheck();
    this.haltCheck();

    // 1 and 2 are type and FROM.
    let i = 3;
    while (i <= tree.len) {
      const key = tree.at(i++);
      const expression = tree.at(i++) as DMList;
      switch (key) {
        case "map":
          for (let j = 0; j < objs.length; j++) {
            objs[j] = await this.sdqlExpression(objs[j], expression);
            await this.tickCheck();
            this.haltCheck();
          }
          break;
        case "where": {
          this.whereSwitched = true;
          const out: unknown[] = [];
          this.objCountEligible = out;
          for (const x of objs) {
            // out += x: a list adds its items
            if (await this.sdqlExpression(x, expression)) {
              if (isList(x)) out.push(...listItems(x));
              else out.push(x);
            }
            await this.tickCheck();
            this.haltCheck();
          }
          objs = out;
          break;
        }
      }
    }
    if (isList(this.objCountEligible)) this.objCountEligible = objs.length;
    else this.objCountEligible = this.objCountAll;
    this.state = Sdql2State.Switching;
    return objs;
  }

  async sdqlFromObjs(tree: DMList): Promise<unknown> {
    if (isAdminAdvancedProcCall(this.usr) && tree.has("world")) {
      const text = `${keyNameOf(this.usr)} attempted to grab world with a procedure call to a SDQL datum.`;
      messageAdmins(text);
      log(LogCategory.Admin, text);
      return null;
    }
    if (tree.has("world")) return world;
    return this.sdqlExpression(world, tree);
  }

  async sdqlGetAll(type: unknown, location: unknown): Promise<unknown[]> {
    const out: unknown[] = [];
    this.objCountAll = out;
    // If only a single object got returned, wrap it into a list so the for loops run on it.
    const items: unknown[] = location === world ? worldContents() : isList(location) ? listItems(location) : [location];
    if (type === "*") {
      for (const d of items) {
        // d.can_vv_get(): every datum's vars can be read
        out.push(d);
        await this.tickCheck();
        this.haltCheck();
      }
      return out;
    }
    const typePath = type instanceof SdqlPath ? type.path : String(type);
    // for(var/datum/d) from the world: the original's byond shortcut, every datum that isn't an atom, which there is no
    // way to enumerate here; only atoms are walked
    for (const d of items) {
      if (isOfType(d, typePath)) out.push(d);
      await this.tickCheck();
      this.haltCheck();
    }
    this.objCountAll = out.length;
    return out;
  }

  async execute(found: unknown[]): Promise<void> {
    this.haltCheck();
    const tree = this.queryTree!;
    this.selectRefs = new Map();
    this.selectText = [];
    switch (tree.at(1)) {
      case "call":
        for (const i of found) {
          if (!isProperDatum(i)) continue;
          await sdqlVar(i, (tree.get("call") as DMList).at(1) as DMList, 1, i, this.superuser, this);
          this.objCountFinished = (this.objCountFinished as number) + 1;
          await this.tickCheck();
          this.haltCheck();
        }
        break;
      case "delete":
        for (const d of found) {
          if (!(d instanceof Datum)) continue;
          // SDQL_qdel_datum(d)
          d.qdel();
          this.objCountFinished = (this.objCountFinished as number) + 1;
          await this.tickCheck();
          this.haltCheck();
        }
        break;
      case "select": {
        const textList: string[] = [];
        const printNulls = !(this.options & Sdql2Option.SelectOutputSkipNulls);
        this.objCountFinished = this.selectRefs;
        for (const i of found) {
          this.sdqlPrint(i, textList, printNulls);
          this.selectRefs.set(i !== null && typeof i === "object" ? REF(i) : i, true);
          await this.tickCheck();
          this.haltCheck();
        }
        this.selectText = textList;
        break;
      }
      case "update":
        if (tree.has("set")) {
          const setList = tree.get("set") as DMList;
          for (const d of found) {
            if (!isProperDatum(d)) continue;
            await this.sdqlInternalVv(d, setList);
            this.objCountFinished = (this.objCountFinished as number) + 1;
            await this.tickCheck();
            this.haltCheck();
          }
        }
        break;
    }
    if (isList(this.objCountFinished)) this.objCountFinished = this.objCountFinished instanceof Map ? this.objCountFinished.size : this.objCountFinished.length;
    this.state = Sdql2State.Switching;
  }

  sdqlPrint(object: unknown, textList: string[], printNulls = true) {
    if (isProperDatum(object)) {
      const ref = REF(object);
      textList.push(`<a href='#' data-action='ui' data-ui='vv' data-act='topic' data-p='${e(JSON.stringify(hrefToken({ Vars: ref })))}'>${ref}</a> : ${e(textOf(object))}`);
      if (object instanceof Atom) {
        const T = object.loc;
        let a: Atom | null = null;
        if (T instanceof Turf) {
          textList.push(` <font color='gray'>at</font> ${e(T.name)} ${adminCoordJmp(T)}`);
          a = T.area;
        } else {
          const final = T?.getTurf() ?? null;
          if (final) {
            textList.push(` <font color='gray'>at</font> ${e(final.name)} ${adminCoordJmp(final)}`);
            a = final.area;
          } else textList.push(" <font color='gray'>at</font> nonexistant location");
        }
        if (a) {
          textList.push(` <font color='gray'>in</font> area ${e(a.name)}`);
          if (T && !(T instanceof Turf) && T.loc !== a) textList.push(` <font color='gray'>inside</font> ${e(T.name)}`);
        }
      }
      textList.push("<br>");
    } else if (isList(object)) {
      let first = true;
      textList.push("[");
      const L = object;
      const assocOf = (k: unknown) => (L instanceof Map ? L.get(k) ?? null : L instanceof DMList ? L.get(k) : null);
      for (const x of listItems(L)) {
        if (!first) textList.push(", ");
        first = false;
        this.sdqlPrint(x, textList);
        if (x !== null && x !== undefined && typeof x !== "number" && assocOf(x) !== null) {
          textList.push(" -> ");
          // SDQL_print(L[L[x]]): as written, the value's own associated value, printed to a list of its own
          this.sdqlPrint(assocOf(assocOf(x)), []);
        }
      }
      textList.push("]<br>");
    } else if (object === null || object === undefined) {
      if (printNulls) textList.push("NULL<br>");
    } else textList.push(`${e(textOf(object))}<br>`);
  }

  async sdqlInternalVv(d: object, setList: DMList) {
    for (const sets of setList.items) {
      if (!(sets instanceof DMList)) continue;
      let temp: object = d;
      let i = 0;
      for (const v of sets.items) {
        if (++i === sets.len) {
          if (this.superuser) {
            if (hasVar(temp, v)) (temp as Record<string, unknown>)[v as string] = await this.sdqlExpression(d, setList.get(sets) as DMList);
          } else {
            const value = await this.sdqlExpression(d, setList.get(sets) as DMList);
            if (!(temp instanceof Sdql2Query) || temp.vvEditVar(String(v))) vvEditVar(temp, String(v), value);
          }
          break;
        }
        const next = hasVar(temp, v) ? (temp as Record<string, unknown>)[v as string] : null;
        if (isProperDatum(next)) temp = next;
        else break;
      }
    }
  }

  async sdqlFunctionBlocking(object: unknown, procname: unknown, args: DMList, source: unknown): Promise<unknown> {
    const newArgs: unknown[] = [];
    for (const arg of args.items) newArgs.push(await this.sdqlExpression(source, arg as DMList));
    if (object === GLOB) {
      // Global proc.
      if (this.superuser) {
        const file = typeof procname === "string" ? findGlobal(procname) : null;
        const fn = file ? ((await import(pathToFileURL(file).href)) as Record<string, unknown>)[procname as string] : null;
        // call(procname)(new_args): as written, the arguments go in as one list
        return typeof fn === "function" ? await (fn as (...a: unknown[]) => unknown)(newArgs) : null;
      }
      return this.usr ? wrapAdminProcCall(this.usr, null, String(procname), newArgs) : null;
    }
    if (this.superuser) return await ((object as Record<string, unknown>)[procname as string] as (...a: unknown[]) => unknown).call(object, newArgs);
    if (object instanceof Sdql2Query && !object.canProcCall()) return null;
    return this.usr ? wrapAdminProcCall(this.usr, object as object, String(procname), newArgs) : null;
  }

  /** SDQL_function_async(): set waitfor = FALSE, so the caller gets null back at once */
  sdqlFunctionAsync(object: unknown, procname: unknown, args: DMList, source: unknown): null {
    void this.sdqlFunctionBlocking(object, procname, args, source).catch(() => undefined);
    return null;
  }

  async sdqlExpression(object: unknown, expression: DMList, start = 1): Promise<unknown> {
    let result: unknown = 0;
    let val: unknown;
    for (let i = start; i <= expression.len; i++) {
      let op: unknown = "";
      if (i > start) {
        op = expression.at(i);
        i++;
      }
      const ret = await this.sdqlValue(object, expression, i);
      val = ret.val;
      i = ret.i;
      if (op !== "") {
        switch (op) {
          case "+":
            if (isList(result)) result = [...listItems(result), ...(isList(val) ? listItems(val) : [val])];
            else if (typeof result === "string" || typeof val === "string") result = `${result ?? ""}${val ?? ""}`;
            else result = num(result) + num(val);
            break;
          case "-":
            if (isList(result)) {
              const remove = isList(val) ? listItems(val) : [val];
              result = listItems(result).filter((x) => !remove.includes(x));
            } else result = num(result) - num(val);
            break;
          case "*":
            result = num(result) * num(val);
            break;
          case "/":
            result = num(result) / num(val);
            break;
          case "&":
            result = num(result) & num(val);
            break;
          case "|":
            result = num(result) | num(val);
            break;
          case "^":
            result = num(result) ^ num(val);
            break;
          case "%":
            result = Math.trunc(num(result)) % Math.trunc(num(val));
            break;
          case "=":
          case "==":
            result = dmEquals(result, val) ? 1 : 0;
            break;
          case "!=":
          case "<>":
            result = dmEquals(result, val) ? 0 : 1;
            break;
          case "<":
            result = dmCompare(result, val) < 0 ? 1 : 0;
            break;
          case "<=":
            result = dmCompare(result, val) <= 0 ? 1 : 0;
            break;
          case ">":
            result = dmCompare(result, val) > 0 ? 1 : 0;
            break;
          case ">=":
            result = dmCompare(result, val) >= 0 ? 1 : 0;
            break;
          case "and":
          case "&&":
            result = result && val;
            break;
          case "or":
          case "||":
            result = result || val;
            break;
          default:
            this.usr?.toChat(`<span class='danger'>SDQL2: Unknown op ${e(String(op))}</span>`);
            result = null;
        }
      } else result = val;
    }
    return result;
  }

  async sdqlValue(object: unknown, expression: DMList, start = 1): Promise<{ val: unknown; i: number }> {
    let i = start;
    let val: unknown = null;
    if (i > expression.len) return { val: null, i };
    const x = expression.at(i);
    if (x instanceof DMList) val = await this.sdqlExpression(object, x);
    else if (x === "TRUE") val = 1;
    else if (x === "FALSE") val = 0;
    else if (x === "!") {
      const ret = await this.sdqlValue(object, expression, i + 1);
      val = ret.val ? 0 : 1;
      i = ret.i;
    } else if (x === "~") {
      const ret = await this.sdqlValue(object, expression, i + 1);
      val = ~num(ret.val) & 0xffffff;
      i = ret.i;
    } else if (x === "-") {
      const ret = await this.sdqlValue(object, expression, i + 1);
      val = -num(ret.val);
      i = ret.i;
    } else if (x === "null") val = null;
    else if (typeof x === "number") val = x;
    else if (x instanceof SdqlPath) val = x.path;
    else if (typeof x === "string" && (x[0] === "'" || x[0] === '"')) val = x.slice(1, -1);
    else if (x === "[") {
      const expressionsList = expression.at(++i) as DMList;
      const entries: [unknown, unknown][] = [];
      let anyAssoc = false;
      for (const expressionList of expressionsList.items) {
        if (!(expressionList instanceof DMList)) continue;
        const result = await this.sdqlExpression(object, expressionList);
        let assoc: unknown = null;
        const assocExpr = expressionsList.get(expressionList);
        if (assocExpr !== null) assoc = await this.sdqlExpression(object, assocExpr as DMList);
        if (assoc !== null && assoc !== undefined) {
          // Need to insert the key like this to prevent duplicate keys fucking up.
          anyAssoc = true;
          entries.push([result, assoc]);
        } else if (isList(result)) {
          // val += result: a list adds its items
          for (const item of listItems(result)) entries.push([item, result instanceof Map ? result.get(item) ?? null : null]);
        } else entries.push([result, null]);
      }
      val = anyAssoc ? new Map(entries) : entries.map(([k]) => k);
    } else if (x === "@[") {
      const searchTree = expression.at(++i) as DMList;
      // In case we nest, don't want to break out of the searching state until we're all done.
      const alreadySearching = this.state === Sdql2State.Searching;
      if (!alreadySearching) this.state = Sdql2State.Searching;
      val = await this.search(searchTree);
      if (!this.stageSwitchCheck()) throw new Sdql2Halt();
      this.state = alreadySearching ? Sdql2State.Searching : Sdql2State.Executing;
    } else {
      val = await sdqlVar(object, expression, i, object, this.superuser, this);
      i = expression.len;
    }
    return { val, i };
  }
}

/** ADMIN_COORDJMP() */
function adminCoordJmp(T: Atom): string {
  return `(${T.x},${T.y},${T.z}) ${adminJmp(T)}`;
}

/** recursive_list_print() */
function recursiveListPrint(output: string[], input: DMList) {
  output.push("[ ");
  for (let i = 1; i <= input.len; i++) {
    const final = i === input.len;
    const key = input.at(i);
    // print the key
    if (key instanceof DMList) recursiveListPrint(output, key);
    else output.push(String(key));
    // print the value
    const value = typeof key === "number" ? null : input.get(key);
    if (value !== null && value !== undefined) {
      if (value instanceof DMList) recursiveListPrint(output, value);
      else output.push(` = ${value}`);
    }
    if (!final) output.push(" , ");
  }
  output.push(" ]");
}

/** SDQL_testout(): EXPLAIN's printout of the parse tree */
function sdqlTestout(usr: Player | null, queryTree: DMList, indent = 0) {
  const whitespace = "&nbsp;&nbsp;&nbsp; ";
  const spaces = whitespace.repeat(indent);
  for (const item of queryTree.items) {
    if (item instanceof DMList) {
      usr?.toChat(`${spaces}(`);
      sdqlTestout(usr, item, indent + 1);
      usr?.toChat(`${spaces})`);
    } else usr?.toChat(`${spaces}${e(String(item))}`);
    const value = typeof item === "number" ? null : queryTree.get(item);
    if (value) {
      if (value instanceof DMList) {
        usr?.toChat(`${spaces}${whitespace}(`);
        sdqlTestout(usr, value, indent + 2);
        usr?.toChat(`${spaces}${whitespace})`);
      } else usr?.toChat(`${spaces}${whitespace}${e(String(value))}`);
    }
  }
}

const EXCLUDE = ["usr", "src", "marked", "global"];
/** The SS switches: the subsystems the original lists, by their names here */
const SUBSYSTEM_SWITCHES: Record<string, string> = {
  SSgarbage: "SSgarbage",
  SSmachines: "SSmachines",
  SSobj: "SSobj",
  SSresearch: "SSresearch",
  SSprojectiles: "SSprojectiles",
  SSfastprocess: "SSfastprocess",
  SSticker: "SSticker",
  SStimer: "SStimer",
  SSradiation: "SSradiation",
  SSnpcpool: "SSnpcpool",
  SSmobs: "SSmobs",
  SSmood: "SSmood",
  SSquirks: "SSquirks",
  SSwet_floors: "SSwetFloors",
  SSshuttle: "SSshuttle",
  SSmapping: "SSmapping",
  SSevents: "SSevents",
  SSeconomy: "SSeconomy",
};

/** world/SDQL_var() */
async function sdqlVar(object: unknown, expression: DMList, start: number | null, source: unknown, superuser: boolean, query: Sdql2Query): Promise<unknown> {
  start ??= 1;
  const usr = query.usr;
  let v: unknown = null;
  let long = start < expression.len;
  const D = isProperDatum(object) ? object : null;
  const name = expression.at(start);
  const next = expression.at(start + 1);

  if (object === world && (!long || next === ".") && !EXCLUDE.includes(name as string)) {
    usr?.toChat("<span class='danger'>World variables are not allowed to be accessed. Use global.</span>");
    return null;
  } else if (name === "{" && long) {
    if (String(next).slice(0, 2).toLowerCase() !== "0x") {
      usr?.toChat(`<span class='danger'>Invalid pointer syntax: ${e(String(next))}</span>`);
      return null;
    }
    v = locate(`[${next}]`) ?? (/^0x[0-9a-f]+$/i.test(String(next)) ? world.get(parseInt(String(next).slice(2), 16)) ?? null : null);
    if (!v) {
      usr?.toChat(`<span class='danger'>Invalid pointer: ${e(String(next))}</span>`);
      return null;
    }
    start++;
    long = start < expression.len;
  } else if (name === "(" && long) {
    v = await query.sdqlExpression(source, next as DMList);
    start++;
    long = start < expression.len;
  } else if (D !== null && (!long || next === ".") && (D === GLOB ? (await globalVar(String(name))) !== undefined : hasVar(D, name))) {
    // D.can_vv_get(): every datum's vars can be read
    v = D === GLOB ? await globalVar(String(name)) : (D as Record<string, unknown>)[name as string];
  } else if (D !== null && long && next === ":" && hascall(D, name)) v = name;
  else if (!long || next === ".") {
    switch (name) {
      case "usr":
        v = usr?.mob ?? null;
        break;
      case "src":
        v = source;
        break;
      case "marked": {
        const marked = usr ? markedDatumOf(usr) : null;
        if (!marked) return null;
        v = marked;
        break;
      }
      case "world":
        v = world;
        break;
      case "global":
        v = GLOB;
        break;
      case "MC":
        v = Master;
        break;
      case "CFG":
        v = settings;
        break;
      default: {
        // the subsystem switches; FS (the Failsafe) and any subsystem not here are null
        const ss = SUBSYSTEM_SWITCHES[name as string];
        if (!ss) return null;
        v = (await globalVar(ss)) ?? null;
      }
    }
  } else if (object === GLOB) v = name; // Shitty ass hack kill me.

  if (long) {
    const op = expression.at(start + 1);
    if (op === ".") return sdqlVar(v, expression.at(start + 2) as DMList, null, source, superuser, query);
    else if (op === ":") return query.options & Sdql2Option.BlockingCalls ? query.sdqlFunctionAsync(object, v, expression.at(start + 2) as DMList, source) : query.sdqlFunctionBlocking(object, v, expression.at(start + 2) as DMList, source);
    else if (op === "[" && isList(v)) {
      const index = await query.sdqlExpression(source, expression.at(start + 2) as DMList);
      if (typeof index === "number") {
        const items = listItems(v);
        if (!Number.isInteger(index) || items.length < index) {
          usr?.toChat(`<span class='danger'>Invalid list index: ${index}</span>`);
          return null;
        }
        return items[index - 1] ?? null;
      }
      return v instanceof Map ? v.get(index) ?? null : v instanceof DMList ? v.get(index) : null;
    }
  }
  return v;
}

/** SDQL_parse(): the tokens split into queries on ";", each parsed; nothing runs if any doesn't parse */
export function sdqlParse(usr: Player | null, queryList: string[]): DMList[] {
  const parser = new SdqlParser(usr);
  const querys: DMList[] = [];
  let queryTree: string[] = [];
  let pos = 1;
  let querysPos = 1;
  let doParse = false;
  for (const val of queryList) {
    if (val === ";") doParse = true;
    else if (pos >= queryList.length) {
      queryTree.push(val);
      doParse = true;
    }
    if (doParse) {
      parser.query = new DMList(queryTree);
      parser.error = false;
      const parsedTree = parser.parse();
      if (parsedTree.len > 0) {
        querys[querysPos - 1] = parsedTree;
        querysPos++;
      } else {
        // There was an error so don't run anything, and tell the user which query has errored.
        usr?.toChat(`<span class='danger'>Parsing error on ${querysPos}\th query. Nothing was executed.</span>`);
        return [];
      }
      queryTree = [];
      doParse = false;
    } else queryTree.push(val);
    pos++;
  }
  return querys;
}

/** world/SDQL2_query(): runs the queries, then the three lines of combined results followed by every selected ref */
export async function sdql2QueryWorld(usr: Player | null, queryText: string, logEntry1: string, logEntry2: string): Promise<unknown[] | null> {
  let queryLog = `executed SDQL query(s): "${queryText}".`;
  messageAdmins(`${logEntry1} ${queryLog}`);
  queryLog = `${logEntry2} ${queryLog}`;
  log(LogCategory.Game, queryLog);
  info(queryLog);

  const startTimeTotal = realtimeofday();
  let sequential = false;
  if (!queryText.length) return null;
  const queryList = sdql2Tokenize(usr, queryText);
  if (!queryList?.length) return null;
  const querys = sdqlParse(usr, queryList);
  if (!querys.length) return null;
  const running: Sdql2Query[] = [];
  // Sequential queries queue.
  const waitingQueue: Sdql2Query[] = [];
  for (const queryTree of querys) {
    const query = new Sdql2Query(queryTree, usr);
    if (query.destroyed) continue;
    if (usr) query.showNextToUserkey = usr.userkey;
    waitingQueue.push(query);
    if (query.options & Sdql2Option.Sequential) sequential = true;
  }
  const start = (query: Sdql2Query) => {
    running.push(query);
    const msg = `Starting query #${query.queryId} - ${query.getQueryText()}.`;
    usr?.toChat(`<span class='admin'>${e(msg)}</span>`);
    log(LogCategory.Admin, msg);
    query.aRun();
  };
  if (sequential) {
    // Start first one
    const query = waitingQueue.shift();
    if (query) start(query);
  } else for (const query of waitingQueue) start(query);

  let finished = false;
  let objsAll = 0;
  let objsEligible = 0;
  let selectorsUsed = false;
  const combinedRefs = new Set<unknown>();
  const len = (c: unknown) => (c instanceof Map ? c.size : Array.isArray(c) ? c.length : num(c));
  do {
    // CHECK_TICK
    await new Promise((r) => setImmediate(r));
    finished = true;
    for (const query of [...running]) {
      if (query.destroyed) running.splice(running.indexOf(query), 1);
      else if (query.state !== Sdql2State.Idle) {
        finished = false;
        if (query.state === Sdql2State.Error) {
          usr?.toChat(`<span class='admin'>SDQL query ${e(query.getQueryText())} errored. It will NOT be automatically garbage collected. Please remove manually.</span>`);
          running.splice(running.indexOf(query), 1);
        }
      } else if (query.finished) {
        objsAll += len(query.objCountAll);
        objsEligible += len(query.objCountEligible);
        selectorsUsed ||= query.whereSwitched;
        for (const ref of query.selectRefs?.keys() ?? []) combinedRefs.add(ref);
        running.splice(running.indexOf(query), 1);
        if (!(query.options & Sdql2Option.DoNotAutogc)) query.addTimer(() => query.qdel(), 50);
        if (sequential && waitingQueue.length) {
          finished = false;
          start(waitingQueue.shift()!);
        }
      } else {
        usr?.toChat(`<span class='admin'>SDQL query ${e(query.getQueryText())} was halted. It will NOT be automatically garbage collected. Please remove manually.</span>`);
        running.splice(running.indexOf(query), 1);
      }
    }
  } while (!finished);

  const endTimeTotal = realtimeofday() - startTimeTotal;
  return [
    `<span class='admin'>SDQL query combined results: ${e(queryText)}</span>`,
    `<span class='admin'>SDQL query completed: ${objsAll} objects selected by path, and ${selectorsUsed ? objsEligible : objsAll} objects executed on after WHERE filtering/MAPping if applicable.</span>`,
    `<span class='admin'>SDQL combined querys took ${displayTimeText(endTimeTotal)} to complete.</span>`,
    ...combinedRefs,
  ];
}

/** /client/proc/SDQL2_query() */
export async function sdql2Query(p: Player, queryText: string | null) {
  if (!p.checkRights(R_DEBUG)) {
    // Shouldn't happen... but just to be safe.
    messageAdminsHtml(`<span class='danger'>ERROR: Non-admin ${e(keyNameOf(p))} attempted to execute a SDQL query!</span>`);
    log(LogCategory.Admin, `Non-admin ${keyNameOf(p)} attempted to execute a SDQL query!`);
    return false;
  }
  if (queryText === null) return;
  const results = await sdql2QueryWorld(p, queryText, keyNameOf(p, true), p.mob ? keyName(p.mob) : p.userkey);
  if (results?.length === 3) for (let i = 0; i < 3; i++) p.toChat(String(results[i]));
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "SDQL query", 1, [p.userkey, queryText]);
}

addVerb({ name: "SDQL2_query", label: "SDQL2 query", category: "Debug", rights: R_DEBUG, run: async (p) => {
  if (!p.mob) return;
  await sdql2Query(p, await prompts.text(p.mob, "SDQL2 query", "", 8192));
} });

// the SDQL2 statpanel: the global list's VV, then each query's statclicks
clientStatTabs.push((p) => {
  if (!p.rank || !sdql2Queries.length) return [];
  const lines: [string, string][] = [["Access Global SDQL2 List", "VIEW VARIABLES (all)"]];
  const clicks: NonNullable<StatTab["clicks"]> = { 0: { ui: "sdql2", act: "vvall" } };
  for (const Q of sdql2Queries) Q.generateStat(lines, clicks);
  return [{ name: "SDQL2", lines, clicks }];
});

registerUI("sdql2", (p, action, params) => {
  if (!p.isAdmin()) return;
  if (action === "vvall") return viewVariablesOf(p, sdql2Queries);
  const Q = sdql2Queries.find((q) => q.queryId === Number(params.id));
  if (!Q?.allowAdminInteract) return;
  if (action === "delete") Q.deleteClick(p);
  else if (action === "action") Q.actionClick(p);
});
