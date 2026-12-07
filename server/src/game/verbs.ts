// verbs! The clickable commands in the stat panel tabs (OOC, IC, Ghost, Admin...) and the right click menu
import { toggleSensors } from "./huds";
import type { Player } from "../net/player";
import type { StatTab } from "@vmstation/shared";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import { Living } from "./mobs/living";
import { Item } from "../engine/item";
import { Observer } from "./mobs/observer";
import { settings } from "../config";
import { prefsWindowData, saveAll } from "./preferences";
import { openPolls } from "./polls";
import { SSticker } from "./ticker";
import { SSshuttle } from "./shuttle/emergency";
import { pointAt } from "./click";
import { emoteList } from "./emotes";
import { R_ADMIN, R_FUN, R_SPAWN, R_DEBUG } from "../admin/rights";

export interface Verb {
  name: string;
  label: string;
  category: string;
  /** Admin verb: needs any of these original R_* flags (0 = any admin), like the original admin_verbs_* lists */
  rights?: number;
  /** mentor verb: mentors and admins */
  mentor?: boolean;
  /** Only show if this says yes */
  available?(p: Player): boolean;
  run(p: Player, args: Record<string, unknown>): void | Promise<void>;
}

const VERBS = new Map<string, Verb>();
function verbAllowed(p: Player, v: Verb) {
  if (v.rights !== undefined && !p.checkRights(v.rights)) return false;
  if (v.mentor && !p.isMentor()) return false;
  return true;
}
export function addVerb(v: Verb) {
  VERBS.set(v.name, v);
}

export function runVerb(p: Player, name: string, args: Record<string, unknown>) {
  if (name === "context") return contextMenu(p, Number(args.id));
  const v = VERBS.get(name);
  if (!v) return;
  if (!verbAllowed(p, v)) return;
  if (v.available && !v.available(p)) return;
  void v.run(p, args);
}

/** stat panel tabs: whatever the mob wants plus a tab per verb category */
/** Stat panel tabs other modules add (the Spells panels) */
export const extraStatTabs: ((m: import("../engine/mob").Mob) => StatTab[])[] = [];

export function statTabsFor(p: Player): StatTab[] {
  const tabs: StatTab[] = [];
  const status: StatTab = { name: "Status", lines: [...SSticker.statLines(), ...SSshuttle.statLines()] };
  const mobTabs = [...(p.mob?.statTabs() ?? []), ...(p.mob ? extraStatTabs.flatMap((f) => f(p.mob!)) : [])];
  const mobStatus = mobTabs.find((t) => t.name === "Status");
  if (mobStatus) status.lines.push(...mobStatus.lines);
  tabs.push(status);
  for (const t of mobTabs) if (t.name !== "Status") tabs.push(t);
  // A mob tab and a verb category with the same name are one tab (BYOND's statpanel() works that way)
  const named = (n: string) => tabs.find((t) => t.name === n);
  const cats = new Map<string, StatTab>();
  for (const v of VERBS.values()) {
    if (v.category === "hidden") continue;
    if (!verbAllowed(p, v)) continue;
    if (v.available && !v.available(p)) continue;
    let tab = cats.get(v.category);
    if (!tab) {
      tab = { name: v.category, lines: [], verbs: [] };
      cats.set(v.category, tab);
    }
    tab.verbs!.push({ name: v.name, label: v.label });
  }
  const addTab = (t: StatTab) => {
    const same = named(t.name);
    if (!same) return void tabs.push(t);
    same.verbs = [...(same.verbs ?? []), ...(t.verbs ?? [])];
  };
  for (const cat of ["OOC", "IC", "Object", "Ghost", "Preferences", "Admin", "Fun", "Server", "Debug"]) {
    const t = cats.get(cat);
    if (t) addTab(t);
  }
  for (const t of cats.values()) if (!named(t.name)) addTab(t);
  // listed_turf: the alt-clicked turf's contents, until you can't see it any more
  const mob = p.mob;
  const t = mob?.listedTurf;
  if (mob && t) {
    if (t.destroyed || !mob.canSee(t)) mob.listedTurf = null;
    else tabs.push({ name: t.name, lines: [], focus: mob.listedTurfSeq, atoms: [t, ...t.contents].filter((a) => a.invisibility <= mob.seeInvisible && a.name && a.icon).map((a) => ({ id: a.id, name: a.name, icon: a.icon, state: a.iconState })) });
  }
  return tabs;
}

/** The verbs one atom offers on the right click menu */
/** Admin right click entries other modules add (the verbs that take a mob or an atom) */
export const adminContextItems: ((p: Player, target: Atom) => { label: string; verb: string; args?: Record<string, unknown> }[])[] = [];

function contextItems(p: Player, target: Atom) {
  const mob = p.mob!;
  const id = target.id;
  const items: { label: string; verb: string; args?: Record<string, unknown> }[] = [{ label: "Examine", verb: "examine", args: { id } }];
  // verb_pickup(): set src in oview(1), on the floor next to you
  if (mob instanceof Living && target instanceof Item && !target.anchored && target.loc?.isTurf() && mob.adjacent(target)) items.push({ label: "Pick up", verb: "pickup", args: { id } });
  if (mob instanceof Living && !(target as any).anchored && target !== mob && (target as any).setLoc) items.push({ label: "Pull", verb: "pull", args: { id } });
  items.push({ label: "Point To", verb: "point", args: { id } });
  for (const v of (target as any).contextVerbs?.(mob) ?? []) items.push({ label: v.label, verb: "atomverb", args: { id, name: v.name } });
  if (mob instanceof Observer) items.push({ label: "Orbit", verb: "orbit", args: { id } });
  if (p.isAdmin()) {
    items.push({ label: "View Variables", verb: "admin_vv", args: { id } });
    if (target instanceof Mob && p.checkRights(R_ADMIN)) items.push({ label: "Player Panel", verb: "admin_pp", args: { id } }, { label: "Heal", verb: "admin_heal", args: { id } });
    if (target instanceof Mob && p.checkRights(R_FUN)) items.push({ label: "Smite", verb: "admin_smite_menu", args: { id } });
    if (p.checkRights(R_ADMIN)) items.push({ label: "Jump To", verb: "admin_jumpto", args: { id } });
    if (p.checkRights(R_SPAWN | R_DEBUG)) items.push({ label: "Delete", verb: "admin_delete", args: { id } });
    for (const add of adminContextItems) items.push(...add(p, target));
  }
  return items;
}

/** Right click menu. Like BYOND's, it lists everything on the tile you can see, the clicked thing first */
function contextMenu(p: Player, id: number) {
  const mob = p.mob;
  const target = world.get(id);
  if (!mob || !target) return;
  const t = target.getTurf();
  const others: Atom[] = t ? [...t.contents].reverse().filter((a) => a !== target && a.name && a.invisibility <= mob.seeInvisible && !a.isType("/obj/effect/landmark")) : [];
  if (t && t !== target) others.push(t);
  const atoms = [target, ...others].slice(0, 20).map((a) => ({ id: a.id, name: a.name, items: contextItems(p, a) }));
  p.send("context", { id, name: target.name, items: atoms[0].items, atoms });
}

function needsMob(p: Player) {
  return !!p.mob;
}

// ---- OOC ----
addVerb({ name: "who", label: "Who", category: "OOC", run: (p) => {
  const list = [...world.players].filter((x) => x.connected).map((x) => escapeHtml(x.key) + (p.isAdmin() && x.mob ? ` - ${escapeHtml(x.mob.name)}${x.mob.stat === Stat.Dead ? " (DEAD)" : ""}` : ""));
  p.toChat(`<b>Current Players:</b><br>${list.join("<br>")}<br><b>Total Players: ${list.length}</b>`);
} });
addVerb({ name: "adminwho", label: "Adminwho", category: "OOC", run: (p) => {
  const list = [...world.players].filter((x) => x.connected && x.rank).map((x) => `${escapeHtml(x.key)} is a ${escapeHtml(x.rank!)}`);
  p.toChat(`<b>Current Admins:</b><br>${list.length ? list.join("<br>") : "nobody :("}`);
} });
addVerb({ name: "setup", label: "Character Setup", category: "OOC", run: (p) => p.openWindow({ id: "prefs", kind: "prefs", title: "Character Setup", width: 760, height: 620, data: prefsWindowData(p) }) });
addVerb({ name: "polls", label: "Show Polls", category: "OOC", run: (p) => openPolls(p) });
addVerb({ name: "changelog", label: "Changelog", category: "OOC", run: (p) => p.send("open:changelog", {}) });
// Reading the changelog marks it read for this player (prefs.lastchangelog), wherever they log in from
addVerb({ name: "changelog_seen", label: "Changelog seen", category: "hidden", run: (p, a) => {
  if (typeof a.hash !== "string" || a.hash.length > 64) return;
  p.prefs.lastChangelog = a.hash;
  saveAll(p);
} });
addVerb({ name: "rules", label: "Rules", category: "OOC", run: (p) => p.send("open:link", { url: settings.links.rules, confirm: true }) });
addVerb({ name: "wiki", label: "Wiki", category: "OOC", run: (p) => p.send("open:link", { url: settings.links.wiki, confirm: true }) });
addVerb({ name: "github", label: "Source Code", category: "OOC", run: (p) => p.send("open:link", { url: settings.links.sourceCode, confirm: true }) });
addVerb({ name: "reportissue", label: "Report Issue", category: "OOC", run: (p) => p.send("open:link", { url: settings.links.bugReport, confirm: true }) });
addVerb({ name: "adminhelp_open", label: "Adminhelp", category: "Admin", run: (p) => p.send("open:say", { mode: "adminhelp" }) });
addVerb({ name: "keybinds", label: "Keybindings", category: "OOC", run: (p) => p.send("open:keybinds", {}) });

// ---- IC ----
addVerb({ name: "rest", label: "Rest", category: "IC", available: (p) => p.mob instanceof Living, run: (p) => (p.mob as Living).setResting(!(p.mob as Living).resting) });
addVerb({ name: "resist", label: "Resist", category: "IC", available: (p) => p.mob instanceof Living, run: (p) => (p.mob as Living).resist() });
addVerb({ name: "emotes", label: "Emote List", category: "IC", available: needsMob, run: (p) => p.toChat(`<span class='notice'>Emotes: ${emoteList(p.mob!).join(", ")}</span>`) });
addVerb({ name: "succumb", label: "Succumb", category: "IC", available: (p) => p.mob instanceof Living && p.mob.stat === Stat.SoftCrit, run: (p) => {
  const m = p.mob as Living;
  if (m.health > 0) return;
  m.adjustOxyLoss(m.health + 101);
  m.toChat("<span class='notice'>You have given up life and succumbed to death.</span>");
} });

// Right click verbs. These are hidden from the tabs but the context menu uses them
const HIDDEN: Verb[] = [
  { name: "examine", label: "Examine", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob) p.mob.examinate(t); } },
  { name: "pull", label: "Pull", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob instanceof Living && p.mob.adjacent(t)) p.mob.startPulling(t as any); } },
  { name: "pickup", label: "Pick up", category: "hidden", run: (p, a) => {
    // /obj/item/verb/verb_pickup(): an empty active hand picks it up like clicking it would (UnarmedAttack)
    const t = world.get(Number(a.id));
    const m = p.mob;
    if (!(t instanceof Item) || !(m instanceof Living) || !t.loc?.isTurf()) return;
    if (m.incapacitated() || !m.adjacent(t)) return;
    if (m.getActiveHeld()) return;
    world.events.emit("touched", t, m, null);
    t.attackHand(m);
  } },
  { name: "point", label: "Point", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob) pointAt(p.mob, t); } },
  { name: "orbit", label: "Orbit", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob instanceof Observer) p.mob.orbit(t); } },
  { name: "atomverb", label: "Verb", category: "hidden", run: (p, a) => {
    const t = world.get(Number(a.id)) as Atom & { runContextVerb?(m: Mob, n: string): void };
    if (t && p.mob) t.runContextVerb?.(p.mob, String(a.name));
  } },
];
for (const v of HIDDEN) addVerb(v);

addVerb({ name: "toggle_sensors", label: "Sensor Augmentation", category: "Silicon Commands", available: (p) => p.mob?.isType("/mob/living/silicon") ?? false, run: (p) => {
  if (p.mob) toggleSensors(p.mob);
} });
addVerb({ name: "ai_announce", label: "AI Announcement", category: "hidden", available: (p) => p.mob?.isType("/mob/living/silicon/ai") ?? false, run: (p, a) => {
  if (typeof a.text === "string") (p.mob as any).announce(a.text);
} });
