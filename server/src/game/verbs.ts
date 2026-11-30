// verbs! The clickable commands in the stat panel tabs (OOC, IC, Ghost, Admin...) and the right click menu
import type { Player } from "../net/player";
import type { StatTab } from "@vmstation/shared";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import { Living } from "./mobs/living";
import { Observer, ghostize } from "./mobs/observer";
import { settings } from "../config";
import { prefsWindowData } from "./preferences";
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
export function statTabsFor(p: Player): StatTab[] {
  const tabs: StatTab[] = [];
  const status: StatTab = { name: "Status", lines: [...SSticker.statLines(), ...SSshuttle.statLines()] };
  const mobTabs = p.mob?.statTabs() ?? [];
  const mobStatus = mobTabs.find((t) => t.name === "Status");
  if (mobStatus) status.lines.push(...mobStatus.lines);
  tabs.push(status);
  for (const t of mobTabs) if (t.name !== "Status") tabs.push(t);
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
  for (const cat of ["OOC", "IC", "Object", "Ghost", "Admin", "Fun", "Server", "Debug"]) {
    const t = cats.get(cat);
    if (t) tabs.push(t);
  }
  for (const t of cats.values()) if (!tabs.includes(t)) tabs.push(t);
  // listed_turf: the alt-clicked turf's contents, until you can't see it any more
  const mob = p.mob;
  const t = mob?.listedTurf;
  if (mob && t) {
    if (t.destroyed || !mob.canSee(t)) mob.listedTurf = null;
    else tabs.push({ name: t.name, lines: [], focus: true, atoms: [t, ...t.contents].filter((a) => a.invisibility <= mob.seeInvisible && a.name && a.icon).map((a) => ({ id: a.id, name: a.name, icon: a.icon, state: a.iconState })) });
  }
  return tabs;
}

/** The verbs one atom offers on the right click menu */
function contextItems(p: Player, target: Atom) {
  const mob = p.mob!;
  const id = target.id;
  const items: { label: string; verb: string; args?: Record<string, unknown> }[] = [{ label: "Examine", verb: "examine", args: { id } }];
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
addVerb({ name: "ghost", label: "Ghost", category: "OOC", available: (p) => p.mob instanceof Living, run: (p) => {
  const m = p.mob as Living;
  if (m.stat === Stat.Dead || m.stat >= Stat.SoftCrit) ghostize(m, true);
  else {
    // Ghosting while alive = you're out of the round. Tg made you confirm this, the client asks
    ghostize(m, false);
    p.toChat("<span class='warning'>You have ghosted while alive. You can't go back into that body.</span>");
  }
} });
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
  { name: "point", label: "Point", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob) pointAt(p.mob, t); } },
  { name: "orbit", label: "Orbit", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob instanceof Observer) p.mob.orbit(t); } },
  { name: "atomverb", label: "Verb", category: "hidden", run: (p, a) => {
    const t = world.get(Number(a.id)) as Atom & { runContextVerb?(m: Mob, n: string): void };
    if (t && p.mob) t.runContextVerb?.(p.mob, String(a.name));
  } },
];
for (const v of HIDDEN) addVerb(v);

addVerb({ name: "ai_announce", label: "AI Announcement", category: "hidden", available: (p) => p.mob?.isType("/mob/living/silicon/ai") ?? false, run: (p, a) => {
  if (typeof a.text === "string") (p.mob as any).announce(a.text);
} });

// ---- ghost ----
addVerb({ name: "reenter", label: "Re-enter Corpse", category: "Ghost", available: (p) => p.mob instanceof Observer && !!p.mob.body, run: (p) => { (p.mob as Observer).reenterCorpse(); } });
addVerb({ name: "jumptoarea", label: "Teleport", category: "Ghost", available: (p) => p.mob instanceof Observer, run: (p, a) => {
  const ghost = p.mob as Observer;
  if (typeof a.area === "string") {
    const area = world.areas.get(a.area);
    const t = area?.turfs[Math.floor(Math.random() * (area?.turfs.length ?? 1))];
    if (t) ghost.forceMove(t);
    return;
  }
  const areas = [...world.areas.values()].filter((x) => x.turfs.length && x.turfs[0].z === world.stationZ).map((x) => ({ id: x.type, name: x.name })).sort((x, y) => x.name.localeCompare(y.name));
  p.openWindow({ id: "picker:jumptoarea", kind: "picker", title: "Teleport to area", width: 320, height: 480, data: { verb: "jumptoarea", arg: "area", options: areas } });
} });
addVerb({ name: "follow", label: "Orbit", category: "Ghost", available: (p) => p.mob instanceof Observer, run: (p, a) => {
  const ghost = p.mob as Observer;
  if (a.id !== undefined) {
    const t = world.get(Number(a.id));
    if (t) ghost.orbit(t);
    return;
  }
  const mobs = [...world.mobs].filter((m) => !(m instanceof Observer) && m.ckey).map((m) => ({ id: String(m.id), name: `${m.name}${m.stat === Stat.Dead ? " (dead)" : ""}` }));
  p.openWindow({ id: "picker:follow", kind: "picker", title: "Orbit", width: 320, height: 480, data: { verb: "follow", arg: "id", options: mobs } });
} });
