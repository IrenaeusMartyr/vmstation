// admin/view_variables: View Variables. The page (view_variables.dm) with its header, dropdown and every var
// (debug_variables.dm), the E/C/M links and the list pages (topic.dm, topic_basic.dm, topic_list.dm), choosing a
// new value by class (get_variables.dm), editing vars and lists with their locks (modify_variables.dm), marking a
// datum (mark_datum.dm), deleting (admin_delete.dm), and each type's dropdown entries (datumvars.dm, atoms.dm,
// atoms_movable.dm, objs.dm, mob.dm, carbon.dm, human.dm). Vars are the TypeScript object's fields.
import { ColourPriority, escapeHtml, type Atom } from "../engine/atom";
import { Mob } from "../engine/mob";
import { Obj } from "../engine/obj";
import { Movable } from "../engine/movable";
import { Turf } from "../engine/turf";
import { isSubtype, resolvedVars, subtypesOf, typeExists } from "../engine/typetree";
import { create } from "../engine/registry";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import mysqlCore from "mysql2";
import mysql from "mysql2/promise";
import { log, LogCategory } from "../log";
import { settings } from "../config";
import { db } from "../database/db";
import { prompts } from "../game/input";
import { registerUI } from "../game/ui";
import { addVerb, adminContextItems, runVerb } from "../game/verbs";
import { messageAdmins, messageAdminsHtml } from "../game/announce";
import { keyName } from "../game/investigate";
import { adminLookupFlw } from "../game/admin_links";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { Carbon, Human } from "../game/mobs/human";
import { VineController } from "../game/events/spacevines";
import { Living } from "../game/mobs/living";
import { fullyReplaceCharacterName } from "../game/mobs/naming";
import { adminTicketLog } from "./ahelp";
import { R_ADMIN, R_DEBUG, R_FUN, R_SPAWN, R_VAREDIT, R_SERVER } from "./rights";
import { BITFIELDS } from "./bitfields";
import { dir2text } from "../game/util";
import { Reagents } from "../game/reagents/holder";
import { checkAdminHref, hrefToken } from "./holder";

/** VV_ classes */
export const enum VV {
  Num = "Number",
  Text = "Text",
  Message = "Mutiline Text",
  Icon = "Icon",
  AtomReference = "Atom Reference",
  DatumReference = "Datum Reference",
  MobReference = "Mob Reference",
  Client = "Client",
  AtomType = "Atom Typepath",
  DatumType = "Datum Typepath",
  Type = "Custom Typepath",
  File = "File",
  List = "List",
  NewAtom = "New Atom",
  NewDatum = "New Datum",
  NewType = "New Custom Typepath",
  NewList = "New List",
  Null = "NULL",
  RestoreDefault = "Restore to Default",
  MarkedDatum = "Marked Datum",
  Bitfield = "Bitfield",
  TextLocate = "Custom Reference Locate",
  ProccallRetval = "Return Value of Proccall",
}

const VV_MSG_MARKED = "<br><font size='1' color='red'><b>Marked Object</b></font>";
const VV_MSG_EDITED = "<br><font size='1' color='red'><b>Var Edited</b></font>";
const VV_MSG_DELETED = "<br><font size='1' color='red'><b>Deleted</b></font>";
const VV_NORMAL_LIST_NO_EXPAND_THRESHOLD = 50;
const VV_SPECIAL_LIST_NO_EXPAND_THRESHOLD = 150;

/** GLOB.VVlocked: requires DEBUG */
export const VV_LOCKED = new Set(["vars", "datumFlags", "client", "mob"]);
/** GLOB.VVicon_edit_lock: requires DEBUG or FUN */
export const VV_ICON_EDIT_LOCK = new Set(["icon", "iconState", "overlays", "underlays"]);
/** GLOB.VVuserkey_edit: requires DEBUG or SPAWN */
export const VV_USERKEY_EDIT = new Set(["key", "userkey"]);

// ---- refs: REF() and locate() for anything, atoms or not ----

const refs = new WeakMap<object, string>();
const byRef = new Map<string, WeakRef<object>>();
let nextRef = 1;
/** REF(D) */
export function REF(D: object): string {
  let r = refs.get(D);
  if (!r) {
    r = `[0x${(0x2000000 + nextRef++).toString(16)}]`;
    refs.set(D, r);
    byRef.set(r, new WeakRef(D));
  }
  return r;
}
/** locate(ref) */
export function locate(ref: unknown): object | null {
  if (typeof ref !== "string") return null;
  const D = byRef.get(ref)?.deref() ?? null;
  return D && sealed(D) ? null : D;
}

/** mysql2's classes (Pool, PromisePool, Connection, ConnectionConfig and the rest), of which the typings list few */
const MYSQL_CLASSES = [mysqlCore, mysql].flatMap((m) => Object.entries(m).filter(([k, v]) => /^[A-Z]/.test(k) && typeof v === "function").map(([, v]) => v as abstract new (...args: never[]) => unknown));
/** The database, its pool and connections, and the settings: no admin tool reads, edits or calls into them, as they
 * hold the database's password, run any SQL and carry the secrets and dev login's switch */
export function sealed(D: unknown): boolean {
  if (!D || typeof D !== "object") return false;
  return D === db || D === settings || MYSQL_CLASSES.some((C) => D instanceof C);
}

/** Objects edited by VV: DF_VAR_EDITED */
const varEdited = new WeakMap<object, Set<string>>();
function markEdited(D: object, ...vars: string[]) {
  const edited = varEdited.get(D) ?? new Set<string>();
  for (const name of vars) edited.add(name);
  varEdited.set(D, edited);
}
/** The vars of something that were edited by hand */
export const editedVarsOf = (D: object): string[] => [...(varEdited.get(D) ?? [])];
/** holder.marked_datum, by admin */
const markedDatum = new WeakMap<Player, object>();
export const markedDatumOf = (p: Player) => markedDatum.get(p) ?? null;

const isAtom = (D: unknown): D is Atom => !!D && typeof D === "object" && "isType" in D && "getTurf" in D;
export const typeOf = (D: object): string => (Array.isArray(D) ? "/list" : String((D as { type?: unknown }).type ?? `/datum/${D.constructor?.name ?? "object"}`));
/** "[D]": a datum's name, else its type */
export const textOf = (D: object): string => (Array.isArray(D) ? "/list" : typeof (D as { name?: unknown }).name === "string" ? (D as { name: string }).name : typeOf(D));

/** D.vars: the fields of the object, functions left out */
export function varsOf(D: object): string[] {
  const names = new Set<string>();
  for (const k of Object.keys(D)) if (typeof (D as Record<string, unknown>)[k] !== "function") names.add(k);
  return [...names];
}

// ---- debug_variable() ----

const href = (args: Record<string, unknown>) => `href='#' data-act='topic' data-p='${escapeHtml(JSON.stringify(hrefToken(args)))}'`;
const vvLink = (target: object, key: string, text: string, extra: Record<string, unknown> = {}) => `<a ${href({ [key]: 1, target: REF(target), ...extra })}>${text}</a>`;

/** debug_variable(): one line of the var list, nested for short lists */
export function debugVariable(name: string | number, value: unknown, level: number, D: object | null, sanitize = true): string {
  const enc = (t: unknown) => (sanitize ? escapeHtml(String(t)) : String(t));
  let header: string;
  if (D) {
    if (Array.isArray(D)) {
      const index = name;
      header = `<li style='backgroundColor:white'>(${vvLink(D, "listedit", "E", { targetvar: index })}) (${vvLink(D, "listchange", "C", { targetvar: index })}) (${vvLink(D, "listremove", "-", { targetvar: index })}) `;
    } else header = `<li style='backgroundColor:white'>(${vvLink(D, "datumedit", "E", { targetvar: name })}) (${vvLink(D, "datumchange", "C", { targetvar: name })}) (${vvLink(D, "massedit", "M", { targetvar: name })}) `;
  } else header = "<li>";
  let item: string;
  if (value === null || value === undefined) item = `${enc(name)} = <span class='value'>null</span>`;
  else if (typeof value === "string") item = `${enc(name)} = <span class='value'>"${enc(value)}"</span>`;
  else if (value instanceof Map || value instanceof Set || Array.isArray(value)) {
    const L = Array.isArray(value) ? value : value instanceof Map ? [...value.entries()].map(([k, v]) => ({ k, v })) : [...value];
    const len = L.length;
    if (len > 0 && !(name === "underlays" || name === "overlays" || len > (Array.isArray(value) ? VV_NORMAL_LIST_NO_EXPAND_THRESHOLD : VV_SPECIAL_LIST_NO_EXPAND_THRESHOLD))) {
      const items: string[] = [];
      for (let i = 0; i < len; i++) {
        const entry = L[i] as unknown;
        if (value instanceof Map) {
          const { k, v } = entry as { k: unknown; v: unknown };
          items.push(debugVariable(typeof k === "object" && k ? textOf(k) : String(k), v, level + 1, null, sanitize));
        } else items.push(debugVariable(i + 1, entry, level + 1, null, sanitize));
      }
      item = `<a ${href({ Vars: REF(value) })}>${enc(name)} = /list (${len})</a><ul>${items.join("")}</ul>`;
    } else item = `<a ${href({ Vars: REF(value) })}>${enc(name)} = /list (${len})</a>`;
  } else if (typeof value === "object") {
    const DV = value as object;
    // if the thing has a name var, lets use it
    if (textOf(DV) !== typeOf(DV)) item = `<a ${href({ Vars: REF(DV) })}>${enc(name)} ${REF(DV)}</a> = ${enc(textOf(DV))} ${enc(typeOf(DV))}`;
    else item = `<a ${href({ Vars: REF(DV) })}>${enc(name)} ${REF(DV)}</a> = ${enc(typeOf(DV))}`;
  } else if (typeof name === "string" && BITFIELDS[name] && typeof value === "number") {
    const flags: string[] = [];
    for (const [flag, bit] of Object.entries(BITFIELDS[name])) if (value & bit) flags.push(flag);
    item = `${enc(name)} = ${enc(flags.join(", "))}`;
  } else item = `${enc(name)} = <span class='value'>${enc(value)}</span>`;
  return `${header}${item}</li>`;
}

// ---- the dropdowns: vv_get_dropdown() ----

const option = (D: object, key: string, name: string) => `<option value='${escapeHtml(JSON.stringify(hrefToken({ [key]: 1, target: REF(D) })))}'>${name}</option>`;
const holderOption = (args: Record<string, unknown>, name: string) => `<option value='${escapeHtml(JSON.stringify(hrefToken({ holder: 1, ...args })))}'>${name}</option>`;

function vvGetDropdown(D: object): string[] {
  const o: string[] = [];
  const add = (key: string, name: string) => o.push(key ? option(D, key, name) : `<option value>${name}</option>`);
  // datum
  add("", "---");
  add("proc_call", "Call Proc");
  add("mark", "Mark Object");
  add("delete", "Delete");
  add("expose", "Show VV To Player");
  add("modtraits", "Modify Traits");
  if (D instanceof VineController) add("spacevine_purge", "Delete Vines");
  if (!isAtom(D)) return o;
  // atom
  add("", "---------");
  if (!(D instanceof Movable)) {
    const T = D.getTurf();
    if (T) o.push(holderOption({ adminplayerobservecoodjump: 1, X: T.x, Y: T.y, Z: T.z }, "Jump To"));
  }
  add("atom_transform", "Modify Transform");
  add("addreagent", "Add Reagent");
  add("empulse", "EMP Pulse");
  add("explode", "Explosion");
  // movable
  if (D instanceof Movable) {
    o.push(holderOption({ adminplayerobservefollow: REF(D) }, "Follow"));
    o.push(holderOption({ admingetmovable: REF(D) }, "Get"));
  }
  if (D instanceof Obj) {
    add("", "---");
    add("mass_delete_type", "Delete all of type");
    add("osay", "Object Say");
    add("mod_obj_armor", "Modify armor values");
  }
  if (D instanceof Mob) {
    add("", "---------");
    add("gib", "Gib");
    add("give_spell", "Give Spell");
    add("remove_spell", "Remove Spell");
    add("give_disease", "Give Disease");
    add("godmode", "Toggle Godmode");
    add("dropall", "Drop Everything");
    add("regen_icons", "Regenerate Icons");
    add("player_panel", "Show player panel");
    add("buildmode", "Toggle Buildmode");
    add("direct_control", "Assume Direct Control");
    add("offer_ghosts", "Offer Control to Ghosts");
    if (D.isType("/mob/living/carbon")) {
      add("", "---------");
      add("aiify", "Make AI");
      add("mod_bodypart", "Modify bodypart");
      add("organs_modify", "Modify organs");
      add("force_hallucinate", "Hallucinate");
      add("give_martial_art", "Give Martial Arts");
      add("give_trauma", "Give Brain Trauma");
      add("cure_trauma", "Cure Brain Traumas");
    }
    if (D.isType("/mob/living/carbon/human")) {
      add("", "---------");
      add("copy_outfit", "Copy Outfit");
      add("quirkmod", "Add/Remove Quirks");
      add("monkeyone", "Make Monkey");
      add("makerobot", "Make Cyborg");
      add("makeslime", "Make Slime");
      add("makealien", "Make Alien");
      add("setspecies", "Set Species");
    }
  }
  return o;
}

/** vv_get_header() */
function vvGetHeader(D: object): string[] {
  const out: string[] = [];
  if (!isAtom(D)) {
    if (typeof (D as { name?: unknown }).name === "string") out.push(`<b>${escapeHtml((D as { name: string }).name)}</b><br>`);
    return out;
  }
  const refid = REF(D);
  out.push(`<a ${href({ datumedit: 1, target: refid, targetvar: "name" })}><b id='name'>${escapeHtml(D.name)}</b></a>`);
  out.push(`<br><font size='1'><a ${href({ rotatedatum: refid, rotatedir: "left" })}>&lt;&lt;</a> <a ${href({ datumedit: 1, target: refid, targetvar: "dir" })} id='dir'>${dir2text(D.dir) || D.dir}</a> <a ${href({ rotatedatum: refid, rotatedir: "right" })}>&gt;&gt;</a></font>`);
  if (D instanceof Living) {
    // mob/living/vv_get_header(): the name, userkey and damage links
    out.push(`<br><font size='1'><a ${href({ rename: refid })} id='real_name'>${escapeHtml(D.realName || "No real name")}</a><br>`);
    out.push(`<a ${href({ datumedit: 1, target: refid, targetvar: "userkey" })} id='userkey'>${escapeHtml(D.userkey || "No userkey")}</a></font>`);
    const dmg = (label: string, type: string, v: number) => `<a ${href({ mobToDamage: refid, adjustDamage: type })}>${label}:<font size='1'><span id='${type}'>${v}</span></font></a>`;
    out.push(`<br><font size='1'>${dmg("BRUTE", "brute", D.getBruteLoss())} ${dmg("FIRE", "fire", D.getFireLoss())} ${dmg("TOXIN", "toxin", D.getToxLoss())} ${dmg("OXY", "oxygen", D.getOxyLoss())} ${dmg("CLONE", "clone", D.getCloneLoss())} ${dmg("BRAIN", "brain", D.getOrganLoss?.("brain") ?? 0)} ${dmg("STAMINA", "stamina", D.getStaminaLoss())}</font>`);
  }
  return out;
}


// ---- debug_variables(): the page ----

/** debug_variables(D) */
export function viewVariablesOf(p: Player, D: object | null) {
  if (!p.isAdmin()) return p.toChat("<span class='danger'>You need to be an administrator to access this.</span>");
  if (!D || typeof D !== "object" || sealed(D)) return;
  const islist = Array.isArray(D) || D instanceof Map || D instanceof Set;
  const refid = REF(D);
  const type = islist ? "/list" : typeOf(D);
  const title = `${textOf(D)} (${refid}) = ${type}`;
  const formattedType = type.replace(/\//g, "<wbr>/");
  const header = islist ? ["<b>/list</b>"] : vvGetHeader(D);
  const markedLine = markedDatum.get(p) === D ? VV_MSG_MARKED : "";
  const vareditedLine = !islist && varEdited.has(D) ? VV_MSG_EDITED : "";
  const deletedLine = !islist && (D as { destroyed?: boolean }).destroyed ? VV_MSG_DELETED : "";
  let dropdownoptions: string[];
  if (islist) {
    dropdownoptions = ["<option value>---</option>", option(D, "listadd", "Add Item"), option(D, "listnulls", "Remove Nulls"), option(D, "listdupes", "Remove Dupes"), option(D, "listlen", "Set len"), option(D, "listshuffle", "Shuffle"), option(D, "expose", "Show VV To Player"), "<option value>---</option>"];
  } else dropdownoptions = vvGetDropdown(D);
  const variableHtml: string[] = [];
  if (islist) {
    const L = Array.isArray(D) ? D : D instanceof Map ? [...D.entries()].map(([k, v]) => ({ k, v })) : [...D];
    for (let i = 0; i < L.length; i++) {
      if (D instanceof Map) {
        const { k, v } = L[i] as { k: unknown; v: unknown };
        variableHtml.push(debugVariable(typeof k === "object" && k ? textOf(k) : String(k), v, 0, null));
      } else variableHtml.push(debugVariable(i + 1, L[i], 0, Array.isArray(D) ? D : null));
    }
  } else {
    for (const V of varsOf(D).sort()) variableHtml.push(debugVariable(V, (D as Record<string, unknown>)[V], 0, D));
  }
  const html = `<div align='center'>
	<table width='100%'><tr>
		<td width='50%'>
			<table align='center' width='100%'><tr><td><div align='center'>${header.join("")}</div></td></tr></table>
			<div align='center'>
				<b><font size='1'>${formattedType}</font></b>
				<span id='marked'>${markedLine}</span>
				<span id='varedited'>${vareditedLine}</span>
				<span id='deleted'>${deletedLine}</span>
			</div>
		</td>
		<td width='50%'>
			<div align='center'>
				<a id='refresh_link' ${href({ datumrefresh: refid })}>Refresh</a>
				<form><select name="file" size="1" data-act="topic" data-dropdown="1"><option value selected>Select option</option>${dropdownoptions.join("")}</select></form>
			</div>
		</td>
	</tr></table>
</div>
<hr>
<font size='1'>
	<b>E</b> - Edit, tries to determine the variable type by itself.<br>
	<b>C</b> - Change, asks you for the var type first.<br>
	<b>M</b> - Mass modify: changes this variable for all objects of this type.<br>
</font>
<hr>
<table width='100%'><tr>
	<td width='20%'><div align='center'><b>Search:</b></div></td>
	<td width='80%'><input type='text' id='filter' name='filter_text' value='' style='width:100%;' data-filter='vars'></td>
</tr></table>
<hr>
<ol id='vars'>${variableHtml.join("")}</ol>`;
  let pages = openPages.get(p);
  if (!pages) openPages.set(p, (pages = new Set()));
  pages.add(`vv:variables${refid}`);
  p.openWindow({ id: `vv:variables${refid}`, kind: "browse", title, width: 475, height: 650, data: { html } });
}

/** vv_update_display(): the open page redrawn */
function vvUpdateDisplay(p: Player, D: object) {
  if (openPages.get(p)?.has(`vv:variables${REF(D)}`)) viewVariablesOf(p, D);
}
/** The VV pages each admin has open */
const openPages = new WeakMap<Player, Set<string>>();
world.events.on("uiClosed", (p: Player, id: string) => openPages.get(p)?.delete(id));

// ---- vv_get_class() and vv_get_value() ----

/** vv_get_class() */
export function vvGetClass(varName: string, value: unknown): VV {
  if (value === null || value === undefined) return VV.Null;
  if (typeof value === "number" || typeof value === "boolean") return BITFIELDS[varName] ? VV.Bitfield : VV.Num;
  if (typeof value === "string") {
    if (value.includes("\n")) return VV.Message;
    // a typepath
    if (value.startsWith("/") && typeExists(value)) return isSubtype(value, "/atom") || ["/obj", "/mob", "/turf", "/area"].some((b) => isSubtype(value, b)) ? VV.AtomType : isSubtype(value, "/datum") ? VV.DatumType : VV.Type;
    return VV.Text;
  }
  if (value instanceof Mob) return VV.MobReference;
  if (isAtom(value)) return VV.AtomReference;
  if (Array.isArray(value) || value instanceof Map || value instanceof Set) return VV.List;
  if (typeof value === "object" && "userkey" in value && "openWindow" in value) return VV.Client;
  if (typeof value === "object") return VV.DatumReference;
  return VV.Null;
}

interface VVValue {
  class: string | null;
  value: unknown;
  type?: string;
}

/** pick_closest_path(): a type typed in, or one picked from the matches */
export async function pickClosestPath(p: Player, value: string | null, base: string[] = ["/obj", "/turf", "/mob"]): Promise<string | null> {
  if (!p.mob) return null;
  if (value === null) value = await prompts.text(p.mob, "Type", "Enter type to find (blank for all, cancel to cancel)", 256);
  if (value === null) return null;
  const all = base.flatMap((b) => [b, ...subtypesOf(b)]);
  const matches = value ? all.filter((t) => t.includes(value!)) : all;
  if (!matches.length) return null;
  if (matches.length === 1) return matches[0];
  return prompts.choose(p.mob, "Select a type", matches);
}

/** get_all_of_type(): every atom of the type, or of it and its subtypes */
export function allOfType(type: string, subtypes = true): Atom[] {
  const out: Atom[] = [];
  const matches = (a: Atom) => !a.destroyed && (subtypes ? a.isType(type) : a.type === type);
  if (type === "/turf" || isSubtype(type, "/turf")) {
    for (const lvl of world.levels) for (const T of lvl.turfs) if (T && matches(T)) out.push(T);
    return out;
  }
  for (const a of world.atoms.values()) if (matches(a)) out.push(a);
  return out;
}

/** vv_subtype_prompt(): FALSE strict, TRUE subtypes, null cancelled */
export async function vvSubtypePrompt(p: Player, type: string | null): Promise<boolean | null> {
  if (!type || !p.mob) return null;
  if (!subtypesOf(type).length) return false;
  const a = await prompts.alert(p.mob, "Strict object type detection?", "Type detection", ["Strictly this type", "This type and subtypes", "Cancel"]);
  if (a === "Strictly this type") return false;
  if (a === "This type and subtypes") return true;
  return null;
}

/** vv_reference_list() */
function vvReferenceList(type: string, subtypes: boolean): Map<string, object> {
  const out = new Map<string, object>();
  let i = 0;
  for (const D of allOfType(type, subtypes)) {
    i++;
    let shorttype = typeOf(D).slice(type.length);
    if (!shorttype) shorttype = "/";
    out.set(`${textOf(D)}(${shorttype})${REF(D)}#${i}`, D);
  }
  return out;
}

/** vv_get_value() */
export async function vvGetValue(p: Player, opts: { class?: string | null; defaultClass?: string | null; currentValue?: unknown; restrictedClasses?: string[]; extraClasses?: string[]; varName?: string } = {}): Promise<VVValue> {
  const out: VVValue = { class: opts.class ?? null, value: null };
  if (!p.mob) return { class: null, value: null };
  const usr = p.mob;
  if (!out.class) {
    let classes: string[] = [VV.Num, VV.Text, VV.Message, VV.Icon, VV.AtomReference, VV.DatumReference, VV.MobReference, VV.Client, VV.AtomType, VV.DatumType, VV.Type, VV.File, VV.NewAtom, VV.NewDatum, VV.NewType, VV.NewList, VV.Null, VV.RestoreDefault, VV.TextLocate, VV.ProccallRetval];
    let markstring: string | null = null;
    if (!opts.restrictedClasses?.includes(VV.MarkedDatum)) {
      const marked = markedDatum.get(p);
      markstring = `${VV.MarkedDatum} (CURRENT: ${marked ? typeOf(marked) : "NULL"})`;
      classes.push(markstring);
    }
    if (opts.restrictedClasses) classes = classes.filter((c) => !opts.restrictedClasses!.includes(c));
    if (opts.extraClasses) classes.push(...opts.extraClasses);
    out.class = await prompts.choose(usr, `Variable Type: What kind of data?${opts.defaultClass ? ` (${opts.defaultClass})` : ""}`, classes);
    if (markedDatum.get(p) && out.class === markstring) out.class = VV.MarkedDatum;
  }
  const cur = opts.currentValue;
  const fail = () => ({ class: null, value: null });
  switch (out.class) {
    case VV.Text:
    case VV.Message: {
      const v = await prompts.text(usr, "Text", "Enter new text:", 65536, typeof cur === "string" ? cur : "");
      if (v === null) return fail();
      out.value = v;
      break;
    }
    case VV.Num: {
      const v = await prompts.num(usr, "Num", "Enter new number:", typeof cur === "number" ? cur : undefined);
      if (v === null) return fail();
      out.value = v;
      break;
    }
    case VV.Bitfield: {
      // input_bitfield(): tick the flags
      const flags = BITFIELDS[opts.varName ?? ""] ?? {};
      let result = 0;
      const curNum = Number(cur) || 0;
      for (const [flag, bit] of Object.entries(flags)) {
        const a = await prompts.alert(usr, `${flag}?`, `Editing bitfield: ${opts.varName}`, [curNum & bit ? "On (currently)" : "On", curNum & bit ? "Off" : "Off (currently)", "Cancel"]);
        if (a === null || a === "Cancel") return fail();
        if (a.startsWith("On")) result |= bit;
      }
      out.value = result;
      break;
    }
    case VV.AtomType: {
      const v = await pickClosestPath(p, null);
      if (v === null) return fail();
      out.value = v;
      break;
    }
    case VV.DatumType: {
      const v = await pickClosestPath(p, null, ["/datum"]);
      if (v === null) return fail();
      out.value = v;
      break;
    }
    case VV.Type:
    case VV.NewType: {
      let type: string | null = typeof cur === "string" ? cur : "";
      let error = "";
      for (;;) {
        type = await prompts.text(usr, "Type", `Enter type:${error}`, 256, type ?? "");
        if (!type) break;
        if (typeExists(type)) break;
        error = "\nType not found, Please try again";
      }
      if (!type || !typeExists(type)) return fail();
      if (out.class === VV.Type) out.value = type;
      else {
        out.type = type;
        const newguy = isSubtype(type, "/datum") ? create(type) : world.spawn(type, null);
        markEdited(newguy);
        out.value = newguy;
      }
      break;
    }
    case VV.AtomReference:
    case VV.DatumReference:
    case VV.MobReference: {
      const base = out.class === VV.MobReference ? ["/mob"] : out.class === VV.DatumReference ? ["/datum"] : undefined;
      const type = await pickClosestPath(p, null, base);
      const subtypes = await vvSubtypePrompt(p, type);
      if (subtypes === null) return fail();
      const things = vvReferenceList(type!, subtypes);
      const v = await prompts.choose(usr, "Reference: Select reference:", [...things.keys()]);
      if (!v) return fail();
      out.value = things.get(v);
      break;
    }
    case VV.Client: {
      const clients = [...world.players];
      const v = await prompts.choose(usr, "Reference: Select reference:", clients.map((c) => c.key));
      if (v === null) return fail();
      out.value = clients.find((c) => c.key === v) ?? null;
      break;
    }
    case VV.File:
    case VV.Icon: {
      const v = await prompts.file(usr, out.class === VV.File ? "File" : "Icon", out.class === VV.File ? "Pick file:" : "Pick icon:");
      if (v === null) return fail();
      out.value = v.text;
      break;
    }
    case VV.MarkedDatum: {
      out.value = markedDatum.get(p) ?? null;
      if (out.value === null) return fail();
      break;
    }
    case VV.ProccallRetval: {
      const { callprocBlocking } = await import("./callproc");
      const getRetval: unknown[] = [];
      await callprocBlocking(p, getRetval);
      out.value = getRetval[0];
      if (out.value === null || out.value === undefined) return fail();
      break;
    }
    case VV.NewAtom: {
      const type = await pickClosestPath(p, null);
      if (!type) return fail();
      out.type = type;
      const newguy = world.spawn(type, null);
      markEdited(newguy);
      out.value = newguy;
      break;
    }
    case VV.NewDatum: {
      const type = await pickClosestPath(p, null, ["/datum"]);
      if (!type) return fail();
      out.type = type;
      const newguy = create(type);
      markEdited(newguy);
      out.value = newguy;
      break;
    }
    case VV.NewList:
      out.value = [];
      out.type = "/list";
      break;
    case VV.TextLocate: {
      let D: object | null = null;
      for (;;) {
        const ref = await prompts.text(usr, "Reference", "Enter reference:", 64);
        if (!ref) break;
        D = locate(ref) ?? (Number.isFinite(Number(ref)) ? world.get(Number(ref)) ?? null : null);
        if (!D) {
          await prompts.alert(usr, "Invalid ref!", "", ["OK"]);
          continue;
        }
        break;
      }
      if (!D) return fail();
      out.type = typeOf(D);
      out.value = D;
      break;
    }
  }
  return out;
}

// ---- modify_variables(), mod_list() ----

/** vv_varname_lockcheck() */
export function vvVarnameLockcheck(p: Player, name: string): boolean {
  if (VV_LOCKED.has(name) && !p.checkRights(R_DEBUG)) return false;
  if (VV_USERKEY_EDIT.has(name) && !p.checkRights(R_SPAWN | R_DEBUG)) return false;
  if (VV_ICON_EDIT_LOCK.has(name) && !p.checkRights(R_FUN | R_DEBUG)) return false;
  return true;
}

/** vv_edit_var(): `vars` can't be edited; the rest is set and the datum marked as edited */
export function vvEditVar(D: object, name: string, value: unknown): boolean {
  if (name === "vars" || sealed(D)) return false;
  if (isAtom(D) && name === "userkey" && D instanceof Mob) {
    const { setUserkey } = require("../game/mind") as typeof import("../game/mind");
    setUserkey(D, value === null ? null : String(value));
  } else (D as Record<string, unknown>)[name] = value;
  markEdited(D, name);
  // atom/vv_edit_var(): the colour edit takes the admin colour priority; anything visible is redrawn
  if (isAtom(D)) {
    if (name === "color" && typeof value === "string") D.addAtomColour(value, ColourPriority.Admin);
    D.updateIcon?.();
  }
  return true;
}

/** "If a direction, direction is: ..." */
export function dirHint(p: Player, v: unknown) {
  if (typeof v !== "number" || !(v > 0 && v < 16)) return;
  let t = "";
  if (v & 1) t += "NORTH";
  if (v & 2) t += "SOUTH";
  if (v & 4) t += "EAST";
  if (v & 8) t += "WEST";
  if (t) p.toChat(`If a direction, direction is: ${t}`);
}

const usrKey = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);

/** vv_parse_text(): "[var]" in a string replaced by that var of O */
export async function vvParseText(p: Player, O: object | null, text: string): Promise<string> {
  if (!O || !p.mob || !text.includes("[")) return text;
  if ((await prompts.alert(p.mob, "[] detected in string, process as variables?", "Process Variables?", ["Yes", "No"])) !== "Yes") return text;
  return text.replace(/\[([^\]]+)\]/g, (whole, V: string) => (V in (O as Record<string, unknown>) ? String((O as Record<string, unknown>)[V]) : whole));
}

/** modify_variables() */
export async function modifyVariables(p: Player, O: object, paramVarName: string | null = null, autodetectClass = false): Promise<boolean> {
  if (!p.checkRights(R_VAREDIT) || !p.mob) return false;
  let variable: string | null;
  if (paramVarName) {
    if (!(paramVarName in O)) {
      p.toChat(`A variable with this name (${escapeHtml(paramVarName)}) doesn't exist in this datum (${escapeHtml(textOf(O))})`);
      return false;
    }
    variable = paramVarName;
  } else {
    variable = await prompts.choose(p.mob, "Var: Which var?", varsOf(O).sort());
    if (!variable) return false;
  }
  const varValue = (O as Record<string, unknown>)[variable];
  if (!vvVarnameLockcheck(p, variable)) return false;
  let def = vvGetClass(variable, varValue);
  p.toChat(`Variable appears to be <b>${def.toUpperCase()}</b>.`);
  p.toChat(`Variable contains: ${escapeHtml(String(varValue))}`);
  if (def === VV.Num) dirHint(p, varValue);
  let cls: string | null = null;
  if (autodetectClass && def !== VV.Null) {
    if (def === VV.Text) def = VV.Message;
    cls = def;
  }
  const value = await vvGetValue(p, { class: cls, defaultClass: def, currentValue: varValue, extraClasses: [VV.List], varName: variable });
  cls = value.class;
  if (!cls) return false;
  let varNew = value.value;
  if (cls === VV.Message) cls = VV.Text;
  const originalName = textOf(O);
  switch (cls) {
    case VV.List:
      if (!(Array.isArray(varValue) || varValue instanceof Map || varValue instanceof Set)) await modList(p, [], O, originalName, variable);
      else await modList(p, varValue as unknown[], O, originalName, variable);
      return true;
    case VV.RestoreDefault: {
      const type = typeOf(O);
      varNew = typeExists(type) ? (resolvedVars(type) as Record<string, unknown>)[variable] ?? null : null;
      break;
    }
    case VV.Text:
      varNew = await vvParseText(p, O, String(varNew));
      break;
  }
  if (!vvEditVar(O, variable, varNew)) {
    p.toChat("Your edit was rejected by the object.");
    return false;
  }
  vvUpdateDisplay(p, O);
  log(LogCategory.Admin, `### VarEdit by ${usrKey(p)}: ${typeOf(O)} ${variable}=${String(varValue)} => ${String(varNew)}`);
  log(LogCategory.Admin, `${usrKey(p)} modified ${originalName}'s ${variable} from ${String(varValue)} to ${String(varNew)}`);
  const msg = `${usrKey(p)} modified ${escapeHtml(originalName)}'s ${escapeHtml(variable)} from ${escapeHtml(String(varValue))} to ${escapeHtml(String(varNew))}`;
  messageAdmins(msg);
  if (O instanceof Mob && O.userkey) adminTicketLog(O.userkey, msg);
  return true;
}

/** mod_list_add() */
async function modListAdd(p: Player, L: unknown[], O: object | null, originalName: string, objectvar: string) {
  const LL = await vvGetValue(p, { restrictedClasses: [VV.RestoreDefault] });
  if (!LL.class || !p.mob) return;
  let varValue = LL.value;
  if (LL.class === VV.Text || LL.class === VV.Message) varValue = await vvParseText(p, O, String(varValue));
  if (O) L = [...L];
  L.push(varValue);
  // associating a value: the list becomes a Map of the entries
  if ((await prompts.alert(p.mob, "Would you like to associate a value with the list entry?", "", ["Yes", "No"])) === "Yes") {
    const ass = await vvGetValue(p, { restrictedClasses: [VV.RestoreDefault] });
    if (ass.class && O && objectvar in O && (O as Record<string, unknown>)[objectvar] instanceof Map) ((O as Record<string, unknown>)[objectvar] as Map<unknown, unknown>).set(varValue, ass.value);
  }
  if (O && !vvEditVar(O, objectvar, L)) return p.toChat("Your edit was rejected by the object.");
  log(LogCategory.Admin, `${usrKey(p)} modified ${originalName}'s ${objectvar}: ADDED=${String(varValue)}`);
  messageAdminsHtml(`${escapeHtml(usrKey(p))} modified ${escapeHtml(originalName)}'s ${escapeHtml(objectvar)}: ADDED=${escapeHtml(String(varValue))}`);
}

/** mod_list() */
export async function modList(p: Player, L: unknown[] | Map<unknown, unknown> | Set<unknown>, O: object | null, originalName: string, objectvar: string, index: number | null = null, autodetectClass = false) {
  if (!p.checkRights(R_VAREDIT) || !p.mob) return;
  const usr = p.mob;
  if (!(Array.isArray(L) || L instanceof Map || L instanceof Set)) return p.toChat("Not a List.");
  let list: unknown[] = Array.isArray(L) ? L : L instanceof Map ? [...L.keys()] : [...L];
  if (list.length > 1000 && (await prompts.alert(usr, "The list you're trying to edit is very long, continuing may crash the server.", "Warning", ["Continue", "Abort"])) !== "Continue") return;
  const names = new Map<string, number>();
  list.forEach((key, i) => names.set(`#${i + 1} ${String(key)} = ${L instanceof Map ? String(L.get(key) ?? "null") : "null"}`, i + 1));
  const log1 = (what: string) => {
    log(LogCategory.Admin, `${usrKey(p)} modified ${originalName}'s ${objectvar}: ${what}`);
    messageAdminsHtml(`${escapeHtml(usrKey(p))} modified ${escapeHtml(originalName)}'s list ${escapeHtml(objectvar)}: ${escapeHtml(what)}`);
  };
  const commit = (newList: unknown[]) => {
    const value = L instanceof Map ? new Map(newList.map((k) => [k, L.get(k)])) : L instanceof Set ? new Set(newList) : newList;
    if (O) {
      if (!vvEditVar(O, objectvar, value)) {
        p.toChat("Your edit was rejected by the object.");
        return false;
      }
    } else if (Array.isArray(L)) L.splice(0, L.length, ...newList);
    return true;
  };
  if (!index) {
    const variable = await prompts.choose(usr, "Var: Which var?", [...names.keys(), "(ADD VAR)", "(CLEAR NULLS)", "(CLEAR DUPES)", "(SHUFFLE)"]);
    if (variable === null) return;
    if (variable === "(ADD VAR)") return modListAdd(p, list, O, originalName, objectvar);
    if (variable === "(CLEAR NULLS)") return void (commit(list.filter((x) => x !== null && x !== undefined)) && log1("CLEAR NULLS"));
    if (variable === "(CLEAR DUPES)") return void (commit([...new Set(list)]) && log1("CLEAR DUPES"));
    if (variable === "(SHUFFLE)") {
      const s = [...list];
      for (let i = s.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [s[i], s[j]] = [s[j], s[i]];
      }
      return void (commit(s) && log1("SHUFFLE"));
    }
    index = names.get(variable) ?? null;
  }
  if (index === null) return;
  let assoc = false;
  const prompt = await prompts.alert(usr, "Do you want to edit the key or its assigned value?", "Associated List", ["Key", "Assigned Value", "Cancel"]);
  if (prompt === "Cancel" || prompt === null) return;
  if (prompt === "Assigned Value") assoc = true;
  const key = list[index - 1];
  const variable = assoc && L instanceof Map ? L.get(key) : key;
  let def = vvGetClass(objectvar, variable);
  p.toChat(`Variable appears to be <b>${def.toUpperCase()}</b>.`);
  p.toChat(`Variable contains: ${escapeHtml(String(variable))}`);
  if (def === VV.Num) dirHint(p, variable);
  if (O) list = [...list];
  let cls: string | null = null;
  if (autodetectClass) {
    if (def === VV.Text) def = VV.Message;
    cls = def;
  }
  const LL = await vvGetValue(p, { class: cls, defaultClass: def, currentValue: variable, restrictedClasses: [VV.RestoreDefault], extraClasses: [VV.List, "DELETE FROM LIST"] });
  cls = LL.class;
  if (!cls) return;
  let newVar = LL.value;
  if (cls === VV.Message) cls = VV.Text;
  switch (cls) {
    case VV.List:
      if (Array.isArray(variable) || variable instanceof Map || variable instanceof Set) await modList(p, variable as unknown[], O, originalName, objectvar);
      return;
    case "DELETE FROM LIST":
      list.splice(index - 1, 1);
      // `if (O.vv_edit_var(...))` complains when the edit is accepted, as written
      if (O && commit(list)) return p.toChat("Your edit was rejected by the object.");
      log(LogCategory.Admin, `${usrKey(p)} modified ${originalName}'s ${objectvar}: REMOVED=${String(variable)}`);
      messageAdminsHtml(`${escapeHtml(usrKey(p))} modified ${escapeHtml(originalName)}'s ${escapeHtml(objectvar)}: REMOVED=${escapeHtml(String(variable))}`);
      return;
    case VV.Text:
      newVar = await vvParseText(p, O, String(newVar));
      break;
  }
  if (assoc && L instanceof Map) L.set(key, newVar);
  else {
    list[index - 1] = newVar;
    // EXPERIMENTAL - Keep old associated value while modifying key, if any
    if (L instanceof Map && L.has(key)) {
      const old = L.get(key);
      L.delete(key);
      L.set(newVar, old);
    }
  }
  if (O && !(L instanceof Map) && !commit(list)) return;
  if (!O && Array.isArray(L)) L.splice(0, L.length, ...list);
  log(LogCategory.Admin, `${usrKey(p)} modified ${originalName}'s ${objectvar}: ${String(variable)}=${String(newVar)}`);
  messageAdminsHtml(`${escapeHtml(usrKey(p))} modified ${escapeHtml(originalName)}'s varlist ${escapeHtml(objectvar)}: ${escapeHtml(String(variable))}=${escapeHtml(String(newVar))}`);
}

// ---- mark_datum(), admin_delete() ----

export function markDatum(p: Player, D: object) {
  const old = markedDatum.get(p);
  markedDatum.set(p, D);
  if (old) vvUpdateDisplay(p, old);
  vvUpdateDisplay(p, D);
}

/** admin_delete() */
export async function adminDelete(p: Player, D: object) {
  if (!p.mob) return;
  let coords = "";
  if (isAtom(D)) {
    const T = D.getTurf();
    coords = T ? `at (${T.x},${T.y},${T.z})` : "in nullspace";
  }
  if ((await prompts.alert(p.mob, `Are you sure you want to delete:\n${textOf(D)}\n${coords}?`, "Confirmation", ["Yes", "No"])) !== "Yes") return;
  log(LogCategory.Admin, `${usrKey(p)} deleted ${textOf(D)} ${coords}`);
  messageAdminsHtml(`${escapeHtml(usrKey(p))} deleted ${escapeHtml(textOf(D))} ${escapeHtml(coords)}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Delete");
  if (D instanceof Turf) {
    const below = (D as Turf & { scrapeAway?(): void }).scrapeAway;
    if (below) below.call(D);
    else D.changeTurf("/turf/open/space");
  } else if (isAtom(D)) D.qdel();
  vvUpdateDisplay(p, D);
}

// ---- the Topic: view_var_Topic(), vv_do_basic(), vv_do_list() and each type's vv_do_topic() ----

const targetOf = (params: Record<string, unknown>): object | null => locate(params.target) ?? (typeof params.target === "number" ? world.get(params.target) ?? null : null);

async function vvDoBasic(p: Player, target: object, params: Record<string, unknown>) {
  const targetVar = params.targetvar === undefined ? null : String(params.targetvar);
  if (p.checkRights(R_VAREDIT) && targetVar) {
    if (params.datumedit) await modifyVariables(p, target, targetVar, true);
    if (params.datumchange) await modifyVariables(p, target, targetVar, false);
    if (params.massedit) {
      const { massModifyObjectVariables } = await import("./mass_edit_variables");
      await massModifyObjectVariables(p, target, targetVar);
    }
  }
  if (p.checkRights(R_ADMIN) && params.expose) {
    const value = await vvGetValue(p, { class: VV.Client });
    if (value.class !== VV.Client) return;
    const C = value.value as Player | null;
    if (!C) return;
    messageAdminsHtml(`${escapeHtml(usrKey(p))} Showed ${escapeHtml(C.key)} a VV window`);
    log(LogCategory.Admin, `Admin ${usrKey(p)} Showed ${C.key} a VV window of a ${textOf(target)}`);
    C.toChat(`${p.fakekey ? "an Administrator" : escapeHtml(p.key)} has granted you access to view a View Variables window`);
    viewVariablesOf(C, target);
  }
  if (p.checkRights(R_DEBUG) && params.delete) await adminDelete(p, target);
  if (params.mark) markDatum(p, target);
  if (params.proc_call) {
    const { callprocDatum } = await import("./callproc");
    await callprocDatum(p, target);
  }
}

async function vvDoList(p: Player, target: unknown[], params: Record<string, unknown>) {
  const targetIndex = Number(params.targetvar);
  if (!p.checkRights(R_VAREDIT) || !p.mob) return;
  const logList = (what: string) => {
    log(LogCategory.Admin, `${usrKey(p)} modified list's ${what}`);
    messageAdmins(`${usrKey(p)} modified list's ${what}`);
  };
  if (targetIndex) {
    if (params.listedit) await modList(p, target, null, "list", "contents", targetIndex, true);
    if (params.listchange) await modList(p, target, null, "list", "contents", targetIndex, false);
    if (params.listremove) {
      const variable = target[targetIndex - 1];
      if ((await prompts.alert(p.mob, `Do you want to remove item number ${targetIndex} from list?`, "Confirm", ["Yes", "No"])) !== "Yes") return;
      target.splice(targetIndex - 1, 1);
      logList(`contents: REMOVED=${String(variable)}`);
    }
  }
  if (params.listadd) await modListAdd(p, target, null, "list", "contents");
  if (params.listdupes) {
    const u = [...new Set(target)];
    target.splice(0, target.length, ...u);
    logList("contents: CLEAR DUPES");
  }
  if (params.listnulls) {
    const u = target.filter((x) => x !== null && x !== undefined);
    target.splice(0, target.length, ...u);
    logList("contents: CLEAR NULLS");
  }
  if (params.listlen) {
    const value = await vvGetValue(p, { class: VV.Num });
    // safety - would rather someone not put an extra 0 and erase the server's memory
    if (value.class !== VV.Num || Number(value.value) > Math.max(50000, target.length)) return;
    target.length = Number(value.value);
    logList(`len: ${target.length}`);
  }
  if (params.listshuffle) {
    for (let i = target.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [target[i], target[j]] = [target[j], target[i]];
    }
    logList("contents: SHUFFLE");
  }
}

/** vv_do_topic(): the dropdown's actions, each through the verb or panel that does it */
async function vvDoTopic(p: Player, D: object, params: Record<string, unknown>) {
  const has = (k: string) => !!params[k];
  const id = isAtom(D) ? D.id : null;
  const verb = (name: string) => runVerb(p, name, id !== null ? { id } : {});
  if (has("modtraits")) verb("modify_traits");
  if (D instanceof VineController && has("spacevine_purge") && (await prompts.alert(p, "Are you sure you want to delete this spacevine cluster?", "Delete Vines", ["Yes", "No"])) === "Yes") D.deleteVines();
  if (!isAtom(D)) return;
  if (has("addreagent") && p.checkRights(R_VAREDIT)) await addReagent(p, D);
  if (has("explode") && p.checkRights(R_FUN)) verb("cmd_admin_explosion");
  if (has("empulse") && p.checkRights(R_FUN)) verb("cmd_admin_emp");
  if (has("atom_transform") && p.checkRights(R_VAREDIT) && p.mob) {
    const result = await prompts.choose(p.mob, "Transform Mod: Choose the transformation to apply", ["Scale", "Translate", "Rotate"]);
    const t = D as Atom & { transform?: { scale?: [number, number]; translate?: [number, number]; turn?: number } };
    if (result === "Scale" || result === "Translate") {
      const x = await prompts.num(p.mob, "Transform Mod", "Choose x mod");
      const y = await prompts.num(p.mob, "Transform Mod", "Choose y mod");
      if (x !== null && y !== null) {
        t.transform = { ...(t.transform ?? {}), [result === "Scale" ? "scale" : "translate"]: [x, y] };
        D.updateIcon();
      }
    } else if (result === "Rotate") {
      const angle = await prompts.num(p.mob, "Transform Mod", "Choose angle to rotate");
      if (angle !== null) {
        t.transform = { ...(t.transform ?? {}), turn: (t.transform?.turn ?? 0) + angle };
        D.updateIcon();
      }
    }
  }
  if (D instanceof Obj) {
    if (has("osay") && p.checkRights(R_FUN)) verb("object_say");
    if (has("mod_obj_armor")) await modArmor(p, D);
    if (has("mass_delete_type") && p.checkRights(R_DEBUG | R_SERVER)) await massDeleteType(p, D);
  }
  if (D instanceof Mob) {
    if (has("regen_icons")) D.updateIcon();
    if (has("player_panel")) {
      const { openPlayerPanel } = await import("./admin");
      openPlayerPanel(p, D);
    }
    if (has("godmode") && p.checkRights(R_ADMIN)) verb("cmd_admin_godmode");
    if (has("give_spell")) verb("give_spell");
    if (has("remove_spell")) verb("remove_spell");
    if (has("give_disease")) verb("give_disease");
    if (has("gib") && p.checkRights(R_FUN)) verb("cmd_admin_gib");
    if (has("buildmode")) verb("togglebuildmode");
    if (has("dropall")) verb("cmd_admin_drop_everything");
    if (has("direct_control")) verb("cmd_assume_direct_control");
    const menu = await import("./vv_mob");
    if (has("offer_ghosts")) void menu.offerControl(p, D);
    if (D instanceof Carbon) {
      for (const [k, v] of [["aiify", "makeai"], ["monkeyone", "monkeyone"], ["makerobot", "makerobot"], ["makealien", "makealien"], ["makeslime", "makeslime"]] as const) {
        if (!has(k) || !p.checkRights(R_SPAWN) || !p.mob) continue;
        if ((await prompts.alert(p.mob, "Confirm mob type change?", "", ["Transform", "Cancel"])) !== "Transform") continue;
        const { holderTopic } = await import("./topic");
        await holderTopic(p, { [v]: D.id });
      }
      if (has("mod_bodypart") && p.checkRights(R_SPAWN)) await menu.modifyBodypart(p, D);
      if (has("organs_modify")) verb("manipulate_organs");
      if (has("give_martial_art")) await menu.giveMartialArt(p, D);
      if (has("give_trauma")) await menu.giveTrauma(p, D);
      if (has("cure_trauma")) menu.cureTraumas(p, D);
      if (has("force_hallucinate")) await menu.forceHallucination(p, D);
    }
    if (D instanceof Human) {
      if (has("copy_outfit") && p.checkRights(R_SPAWN)) await menu.copyOutfit(p, D);
      if (has("quirkmod") && p.checkRights(R_SPAWN)) await menu.modifyQuirks(p, D);
      if (has("setspecies") && p.checkRights(R_SPAWN)) await menu.chooseSpecies(p, D);
    }
  }
}

/** atom/vv_do_topic(): VV_HK_ADD_REAGENT */
async function addReagent(p: Player, D: Atom) {
  if (!p.mob) return;
  const A = D as Atom & { reagents?: Reagents | null };
  if (!A.reagents) {
    const amount = await prompts.num(p.mob, "Set Reagent Size", `Specify the reagent size of ${D.name}`, 50);
    if (amount) A.reagents = new Reagents(amount, A);
  }
  if (!A.reagents) return;
  const reagents = subtypesOf("/datum/reagent");
  let chosenId: string | null = null;
  const method = await prompts.alert(p.mob, "Choose a method.", "Add Reagents", ["Search", "Choose from a list", "I'm feeling lucky"]);
  if (method === "Search") {
    for (;;) {
      chosenId = await prompts.text(p.mob, "Search reagents", "Enter the ID of the reagent you want to add.", 256);
      if (chosenId === null) break;
      if (typeExists(chosenId)) break;
      const close = reagents.filter((r) => r.includes(chosenId!));
      chosenId = close.length === 1 ? close[0] : close.length ? await prompts.choose(p.mob, "Select a type", close) : null;
      if (chosenId) break;
      p.toChat("<span class='warning'>A reagent with that ID doesn't exist!</span>");
    }
  } else if (method === "Choose from a list") chosenId = await prompts.choose(p.mob, "Choose a reagent.: Choose a reagent to add.", reagents);
  else if (method === "I'm feeling lucky") chosenId = reagents[Math.floor(Math.random() * reagents.length)];
  if (!chosenId) return;
  const amount = await prompts.num(p.mob, "Choose the amount.", "Choose the amount to add.", A.reagents.maxVolume);
  if (!amount) return;
  A.reagents.add(chosenId, amount);
  log(LogCategory.Admin, `${usrKey(p)} has added ${amount} units of ${chosenId} to ${D.name}`);
  messageAdminsHtml(`<span class='notice'>${escapeHtml(usrKey(p))} has added ${amount} units of ${escapeHtml(chosenId)} to ${escapeHtml(D.name)}</span>`);
}

/** obj/vv_do_topic(): VV_HK_ARMOR_MOD */
async function modArmor(p: Player, O: Obj) {
  if (!p.mob) return;
  const armor = (O as Obj & { armor?: Record<string, number> }).armor ?? {};
  const keys = ["melee", "bullet", "laser", "energy", "bomb", "bio", "rad", "fire", "acid"];
  const result: Record<string, number> = {};
  for (const k of keys) {
    const v = await prompts.num(p.mob, `Modify armor: ${O.name}`, k, armor[k] ?? 0);
    if (v === null) return;
    result[k] = v;
  }
  (O as Obj & { armor?: Record<string, number> }).armor = result;
  const text = keys.map((k) => `${k}: ${result[k]}`).join(", ");
  log(LogCategory.Admin, `${usrKey(p)} modified the armor on ${O.name} (${O.type}) to ${text}`);
  messageAdminsHtml(`<span class='notice'>${escapeHtml(usrKey(p))} modified the armor on ${escapeHtml(O.name)} (${escapeHtml(O.type)}) to ${text}</span>`);
}

/** obj/vv_do_topic(): VV_HK_MASS_DEL_TYPE */
async function massDeleteType(p: Player, O: Obj) {
  if (!p.mob) return;
  const actionType = await prompts.alert(p.mob, `Strict type (${O.type}) or type and all subtypes?`, "", ["Strict type", "Type and subtypes", "Cancel"]);
  if (actionType === "Cancel" || !actionType) return;
  if ((await prompts.alert(p.mob, `Are you really sure you want to delete all objects of type ${O.type}?`, "", ["Yes", "No"])) !== "Yes") return;
  if ((await prompts.alert(p.mob, "Second confirmation required. Delete?", "", ["Yes", "No"])) !== "Yes") return;
  const OType = O.type;
  let i = 0;
  for (const Ob of [...world.instancesOf(Obj)]) {
    if (actionType === "Strict type" ? Ob.type !== OType : !Ob.isType(OType)) continue;
    i++;
    Ob.qdel();
  }
  if (!i) return p.toChat("No objects of this type exist");
  const what = actionType === "Strict type" ? `of type ${OType}` : `of type or subtype of ${OType}`;
  log(LogCategory.Admin, `${usrKey(p)} deleted all objects ${what} (${i} objects deleted) `);
  messageAdminsHtml(`<span class='notice'>${escapeHtml(usrKey(p))} deleted all objects ${what} (${i} objects deleted) </span>`);
}

registerUI("vv", async (p, action, params) => {
  if (action !== "topic" || !p.isAdmin()) return;
  if (!checkAdminHref(p, params)) return;
  // the dropdown's options carry their own params
  if (typeof params.value === "string" && params.value) {
    try {
      params = { ...params, ...JSON.parse(params.value) };
    } catch {
      return;
    }
  }
  if (params.holder) {
    const { holderTopic } = await import("./topic");
    return holderTopic(p, params);
  }
  const target = targetOf(params);
  if (target) {
    await vvDoBasic(p, target, params);
    if (Array.isArray(target)) await vvDoList(p, target, params);
    else await vvDoTopic(p, target, params);
  }
  // a reference, or an object's id (the player panel's and the runtime viewer's links)
  if (params.Vars) viewVariablesOf(p, locate(params.Vars) ?? (typeof params.Vars === "number" ? world.get(params.Vars) ?? null : null));
  if (p.checkRights(R_VAREDIT)) {
    // renaming mobs (their name, real_name, mind.name, ID/PDA and datacore records)
    if (params.rename) {
      const M = locate(params.rename);
      if (!(M instanceof Mob)) return p.toChat("This can only be used on instances of type /mob");
      const newName = p.mob ? await prompts.text(p.mob, "Input a name", "What would you like to name this mob?", 42, M.realName) : null;
      if (!newName || M.destroyed) return;
      messageAdminsHtml(`Admin ${escapeHtml(usrKey(p))} renamed ${escapeHtml(keyName(M))} to ${escapeHtml(newName)}.`);
      fullyReplaceCharacterName(M, M.realName, newName);
      vvUpdateDisplay(p, M);
    } else if (params.rotatedatum) {
      const A = locate(params.rotatedatum);
      if (!isAtom(A)) return p.toChat("This can only be done to instances of type /atom");
      const turn = (d: number, angle: number) => {
        const order = [1, 5, 4, 6, 2, 10, 8, 9];
        const i = order.indexOf(d);
        return i < 0 ? d : order[(i + Math.round(-angle / 45) + 8) % 8];
      };
      A.dir = params.rotatedir === "right" ? turn(A.dir, -45) : turn(A.dir, 45);
      A.updateIcon();
      vvUpdateDisplay(p, A);
    } else if (params.adjustDamage && params.mobToDamage) {
      const L = locate(params.mobToDamage);
      if (!(L instanceof Living) || !p.mob) return;
      const Text = String(params.adjustDamage);
      const amount = (await prompts.num(p.mob, `Adjust ${Text}loss`, "Deal how much damage to mob? (Negative values here heal)", 0)) ?? 0;
      if (L.destroyed) return p.toChat("Mob doesn't exist anymore");
      let newamt: number;
      switch (Text) {
        case "brute": L.adjustBruteLoss(amount); newamt = L.getBruteLoss(); break;
        case "fire": L.adjustFireLoss(amount); newamt = L.getFireLoss(); break;
        case "toxin": L.adjustToxLoss(amount); newamt = L.getToxLoss(); break;
        case "oxygen": L.adjustOxyLoss(amount); newamt = L.getOxyLoss(); break;
        case "brain": L.adjustOrganLoss?.("brain", amount); newamt = L.getOrganLoss?.("brain") ?? 0; break;
        case "clone": L.adjustCloneLoss(amount); newamt = L.getCloneLoss(); break;
        case "stamina": L.adjustStaminaLoss(amount); newamt = L.getStaminaLoss(); break;
        default: return p.toChat(`You caused an error. DEBUG: Text:${escapeHtml(Text)} Mob:${escapeHtml(L.name)}`);
      }
      if (amount !== 0) {
        const logMsg = `${usrKey(p)} dealt ${amount} amount of ${Text} damage to ${keyName(L)}`;
        messageAdminsHtml(`${escapeHtml(usrKey(p))} dealt ${amount} amount of ${escapeHtml(Text)} damage to ${adminLookupFlw(L)}`);
        log(LogCategory.Admin, logMsg);
        if (L.userkey) adminTicketLog(L.userkey, `<font color='blue'>${escapeHtml(logMsg)}</font>`);
        void newamt;
        vvUpdateDisplay(p, L);
      }
    }
  }
  // Finally, refresh if something modified the list
  if (params.datumrefresh) {
    const DAT = locate(params.datumrefresh);
    if (DAT) viewVariablesOf(p, DAT);
  }
});

addVerb({ name: "debug_variables", label: "View Variables", category: "Debug", rights: 0, run: (p, a) => {
  const D = a.id !== undefined ? world.get(Number(a.id)) : null;
  if (D) viewVariablesOf(p, D);
} });
addVerb({ name: "mark_datum_mapview", label: "Mark Object", category: "Debug", rights: 0, run: (p, a) => {
  const D = a.id !== undefined ? world.get(Number(a.id)) : null;
  if (D) markDatum(p, D);
} });
adminContextItems.push((p, target) => (p.isAdmin() ? [{ label: "View Variables", verb: "debug_variables", args: { id: target.id } }, { label: "Mark Object", verb: "mark_datum_mapview", args: { id: target.id } }] : []));
