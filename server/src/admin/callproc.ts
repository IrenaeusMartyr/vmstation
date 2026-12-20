// callproc/callproc.dm: Advanced ProcCall and Atom ProcCall. A proc on a datum is its method; a global proc is an
// exported function of the server's modules, found by name. The arguments are chosen as View Variables chooses values,
// and what comes back is printed.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { escapeHtml as e } from "../engine/atom";
import { Mob } from "../engine/mob";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { ROOT } from "../config";
import { prompts } from "../game/input";
import { addVerb } from "../game/verbs";
import { world } from "../engine/world";
import { messageAdmins } from "../game/announce";
import { keyName } from "../game/investigate";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { adminTicketLog } from "./ahelp";
import { R_DEBUG } from "./rights";
import { sealed, textOf, typeOf, vvGetValue, VV } from "./view_variables";
import { sleep } from "../engine/datum";

const SRC = path.join(ROOT, "server", "src");

/** GLOB.AdminProcCaller, AdminProcCallCount and AdminProcCallSpamPrevention */
let adminProcCaller: string | null = null;
let adminProcCallCount = 0;
const adminProcCallSpamPrevention = new Set<string>();
export let lastAdminCalledProc: string | null = null;
export let lastAdminCalledTargetRef: string | null = null;

/** usr in an admin-called proc: the mob of the admin whose procs are running */
export function adminProcUsr(): Mob | null {
  if (!adminProcCaller) return null;
  for (const P of world.players) if (P.userkey === adminProcCaller) return P.mob ?? null;
  return null;
}

/** IsAdminAdvancedProcCall() */
export function isAdminAdvancedProcCall(p: Player | null): boolean {
  return !!p && adminProcCaller === p.userkey;
}

/**
 * Where an admin-called proc may not reach: sign-in and sessions, the console (its commands carry no rights check of
 * their own), the settings and their secrets, the database, and the helpers that read and write any path on the disk
 */
const NO_PROCCALL = [/^auth\//, /^console\//, /^database\//, /^config\.ts$/, /^log\.ts$/, /^util\/json\.ts$/, /^game\/twitterize\.ts$/];
export const procCallRefused = (file: string) => {
  const rel = path.relative(SRC, file).split(path.sep).join("/");
  return rel.startsWith("..") || NO_PROCCALL.some((r) => r.test(rel));
};

/** The modules exporting a function of this name: "/proc/name" in the original */
export function findGlobalProc(procname: string): string | null {
  const pattern = new RegExp(`^export (?:async )?function ${procname.replace(/[^A-Za-z0-9_$]/g, "")}\\b`, "m");
  const walk = (dir: string): string | null => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        const found = walk(full);
        if (found) return found;
      } else if (ent.name.endsWith(".ts") && !procCallRefused(full) && pattern.test(fs.readFileSync(full, "utf8"))) return full;
    }
    return null;
  };
  return walk(SRC);
}

/** hascall() */
const hascall = (target: object, procname: string) => typeof (target as Record<string, unknown>)[procname] === "function";

/** list2params() */
const list2params = (lst: unknown[]) => lst.map((x) => encodeURIComponent(x !== null && typeof x === "object" ? textOf(x) : String(x))).join("&");

/** WrapAdminProcCall(): one admin's procs at a time; Del() and the world's procs refused */
export async function wrapAdminProcCall(p: Player, target: object | null, procname: string, args: unknown[]): Promise<unknown> {
  if (target && (procname === "Del" || procname === "qdel")) {
    p.toChat("Calling Del() is not allowed");
    return null;
  }
  if (sealed(target)) {
    p.toChat("<span class='danger'>The database and the settings can't be called into.</span>");
    return null;
  }
  const userkey = p.userkey;
  if (adminProcCaller && adminProcCaller !== userkey) {
    if (!adminProcCallSpamPrevention.has(userkey)) {
      p.toChat("<span class='adminnotice'>Another set of admin called procs are still running, your proc will be run after theirs finish.</span>");
      adminProcCallSpamPrevention.add(userkey);
      while (adminProcCaller) await sleep(100);
      p.toChat("<span class='adminnotice'>Running your proc</span>");
      adminProcCallSpamPrevention.delete(userkey);
    } else while (adminProcCaller) await sleep(100);
  }
  lastAdminCalledProc = procname;
  if (target) {
    const { REF } = await import("./view_variables");
    lastAdminCalledTargetRef = REF(target);
  }
  // if this runtimes, too bad for you
  adminProcCaller = userkey;
  ++adminProcCallCount;
  try {
    if (!target) {
      const file = findGlobalProc(procname);
      if (!file) return null;
      const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      const fn = mod[procname];
      return typeof fn === "function" ? await (fn as (...a: unknown[]) => unknown)(...args) : null;
    }
    if (target === world) {
      log(LogCategory.Admin, `${p.mob ? keyName(p.mob) : userkey} attempted to call world/proc/${procname} with arguments: ${args.map(String).join(", ")}`);
      return null;
    }
    return await ((target as Record<string, unknown>)[procname] as (...a: unknown[]) => unknown).apply(target, args);
  } catch (err) {
    p.toChat(`<span class='danger'>Runtime in ${e(procname)}(): ${e(String((err as Error).message ?? err))}</span>`);
    return null;
  } finally {
    if (--adminProcCallCount === 0) adminProcCaller = null;
  }
}

/** get_callproc_args(): positional arguments, then the named ones as a list at the end */
async function getCallprocArgs(p: Player): Promise<unknown[] | null> {
  if (!p.mob) return null;
  let argnum = await prompts.num(p.mob, "Number:", "Number of arguments", 0);
  if (argnum === null) return null;
  const out: unknown[] = [];
  const namedArgs: Record<string, unknown> = {};
  let anyNamed = false;
  while (argnum-- > 0) {
    const namedArg = await prompts.text(p.mob, "Named argument", "Leave blank for positional argument. Positional arguments will be considered as if they were added first.", 256);
    const value = await vvGetValue(p, { restrictedClasses: [VV.RestoreDefault] });
    if (!value.class) return null;
    if (namedArg) {
      namedArgs[namedArg] = value.value;
      anyNamed = true;
    } else out.push(value.value);
  }
  if (anyNamed) out.push(namedArgs);
  return out;
}

/** get_callproc_returnval() */
function getCallprocReturnval(returnval: unknown, procname: string): string {
  if (Array.isArray(returnval) || returnval instanceof Map || returnval instanceof Set) {
    let out = "<font color='blue'>";
    const entries = returnval instanceof Map ? [...returnval.entries()] : null;
    const list = Array.isArray(returnval) ? returnval : [...(returnval as Set<unknown> | Map<unknown, unknown>).keys()];
    if (list.length) {
      if (entries && typeof entries[0][0] === "string" && entries[0][1] !== null && entries[0][1] !== undefined) {
        out += `${procname} returned an associative list:`;
        for (const [k, v] of entries) out += `\n${e(String(k))} = ${e(String(v))}`;
      } else {
        out += `${procname} returned a list:`;
        for (const elem of list) out += `\n${e(elem !== null && typeof elem === "object" ? textOf(elem) : String(elem))}`;
      }
    } else out = `${procname} returned an empty list`;
    return `${out}</font>`;
  }
  const shown = returnval === null || returnval === undefined ? "null" : typeof returnval === "object" ? textOf(returnval) : String(returnval);
  return `<font color='blue'>${procname} returned: ${e(shown)}</font>`;
}

/** callproc_blocking() */
export async function callprocBlocking(p: Player, getRetval: unknown[] | null = null): Promise<void> {
  if (!p.checkRights(R_DEBUG) || !p.mob) return;
  let target: object | null = null;
  let targetselected = false;
  switch (await prompts.alert(p.mob, "Proc owned by something?", "", ["Yes", "No"])) {
    case "Yes": {
      targetselected = true;
      const value = await vvGetValue(p, { defaultClass: VV.AtomReference, restrictedClasses: [VV.Num, VV.Text, VV.Message, VV.Icon, VV.AtomType, VV.DatumType, VV.Type, VV.File, VV.NewAtom, VV.NewDatum, VV.NewType, VV.NewList, VV.Null, VV.RestoreDefault] });
      if (!value.class || !value.value) return;
      target = value.value as object;
      if (typeof target !== "object") return p.toChat("<span class='danger'>Invalid target.</span>");
      break;
    }
    case "No":
      break;
    default:
      return;
  }
  let procpath = await prompts.text(p.mob, "Path:", "Proc path, eg: /proc/fake_blood", 256);
  if (!procpath) return;
  // strip away everything but the proc name
  const proclist = procpath.split("/").filter((x) => x !== "");
  if (!proclist.length) return;
  const procname = proclist[proclist.length - 1];
  const proctype = proclist.includes("verb") ? "verb" : "proc";
  if (targetselected) {
    if (!hascall(target!, procname)) return p.toChat(`<span class='warning'>Error: callproc(): type ${e(typeOf(target!))} has no ${proctype} named ${e(procpath)}.</span>`);
  } else {
    procpath = `/${proctype}/${procname}`;
    if (!findGlobalProc(procname)) return p.toChat(`<span class='warning'>Error: callproc(): ${e(procpath)} does not exist.</span>`);
  }
  const lst = await getCallprocArgs(p);
  if (!lst) return;
  const argText = lst.length ? `the arguments ${list2params(lst)}` : "no arguments";
  let returnval: unknown;
  if (targetselected) {
    if (!target || (target as { destroyed?: boolean }).destroyed) return p.toChat("<font color='red'>Error: callproc(): owner of proc no longer exists.</font>");
    const msg = `${keyName(p.mob)} called ${textOf(target)}'s ${procname}() with ${argText}.`;
    log(LogCategory.Admin, msg);
    messageAdmins(e(msg));
    if (target instanceof Mob && target.userkey) adminTicketLog(target.userkey, e(msg));
    returnval = await wrapAdminProcCall(p, target, procname, lst);
  } else {
    // this currently has no hascall protection. wasn't able to get it working.
    log(LogCategory.Admin, `${keyName(p.mob)} called ${procname}() with ${argText}.`);
    messageAdmins(e(`${keyName(p.mob)} called ${procname}() with ${argText}.`));
    returnval = await wrapAdminProcCall(p, null, procname, lst);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Advanced ProcCall");
  if (getRetval) getRetval.push(returnval);
  const out = getCallprocReturnval(returnval, procname);
  if (out) p.toChat(out);
}

/** callproc_datum(): Atom ProcCall */
export async function callprocDatum(p: Player, A: object): Promise<void> {
  if (!p.checkRights(R_DEBUG) || !p.mob) return;
  const procname = await prompts.text(p.mob, "Proc:", "Proc name, eg: fake_blood", 256);
  if (!procname) return;
  if (!hascall(A, procname)) return p.toChat(`<font color='red'>Error: callproc_datum(): type ${e(typeOf(A))} has no proc named ${e(procname)}.</font>`);
  const lst = await getCallprocArgs(p);
  if (!lst) return;
  if (!A || (A as { destroyed?: boolean }).destroyed) return p.toChat("<span class='warning'>Error: callproc_datum(): owner of proc no longer exists.</span>");
  const msg = `${keyName(p.mob)} called ${textOf(A)}'s ${procname}() with ${lst.length ? `the arguments ${list2params(lst)}` : "no arguments"}.`;
  log(LogCategory.Admin, msg);
  messageAdmins(e(msg));
  if (A instanceof Mob && A.userkey) adminTicketLog(A.userkey, e(msg));
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Atom ProcCall");
  const returnval = await wrapAdminProcCall(p, A, procname, lst);
  const out = getCallprocReturnval(returnval, procname);
  if (out) p.toChat(out);
}

addVerb({ name: "callproc", label: "Advanced ProcCall", category: "Debug", rights: R_DEBUG, run: (p) => void callprocBlocking(p) });
addVerb({ name: "callproc_datum", label: "Atom ProcCall", category: "Debug", rights: R_DEBUG, run: (p, a) => {
  const A = a.id !== undefined ? world.get(Number(a.id)) : null;
  if (A) void callprocDatum(p, A);
} });
