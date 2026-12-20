// verbs! The clickable commands in the stat panel tabs (OOC, IC, Ghost, Admin...) and the right click menu
// The registry loads first: the modules below lead round to ones registering verbs as they load
import { distance } from "../engine/movable";
import { prompts } from "./input";
import { refused } from "./refusals";
import { VERBS, addVerb, type Verb } from "./verb_registry";
import { toggleSensors } from "./huds";
import { appearanceTo, type Player } from "../net/player";
import { UP, DOWN, S2C, type ContextAtom, type ContextItem, type ContextPacket, type StatTab } from "@vmstation/shared";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import { Living } from "./mobs/living";
import { Item } from "../engine/item";
import { Observer } from "./mobs/observer";
import { canSeeAtom } from "./click";
import { settings } from "../config";
import { showChoices, savePreferences } from "./preferences";
import { openPolls } from "./polls";
import { SSticker } from "./ticker";
import { SSshuttle } from "./shuttle/emergency";
import { emoteList } from "./emote";
import { R_ADMIN, R_FUN, R_SPAWN, R_DEBUG } from "../admin/rights";

export { addVerb, type Verb };

/** The admin verbs taken out of an admin's verbs by Adminverbs - Hide All ("all") and Hide Most (a list) */
export const hiddenAdminVerbs = new WeakMap<Player, "all" | ReadonlySet<string>>();
/** GLOB.admin_verbs_debug_mapping: verbs given by Debug verbs - Enable (admin/mapping_verbs.ts), and who has them */
export const debugMappingVerbs = new Set<string>();
export const debugMappingEnabled = new WeakSet<Player>();
function verbHidden(p: Player, v: Verb) {
  if (debugMappingVerbs.has(v.name) && !debugMappingEnabled.has(p)) return true;
  const hidden = hiddenAdminVerbs.get(p);
  if (!hidden) return v.name === "show_verbs";
  if (hidden === "all") return v.rights !== undefined && v.name !== "show_verbs";
  return hidden.has(v.name) || v.name === "hide_most_verbs";
}

/** The admin verbs that act on the admin's own body or ghost, which the web admin panel doesn't have */
const BODY_VERBS = new Set(["admin_panel", "admin_aghost", "invisimin", "cmd_assume_direct_control", "cmd_admin_gib_self", "possess_obj", "release_obj", "toggle_combo_hud"]);
/** The other verbs the web admin panel has: who is on, and taking a held rank back */
const PANEL_VERBS = new Set(["who", "adminwho", "ping", "readmin", "deadmin", "examine"]);

/** The verb is this client's to use: its rights, and for the web admin panel not a verb that needs a body in the round */
export function verbAllowed(p: Player, v: Verb) {
  if (p.inPanel && (BODY_VERBS.has(v.name) || v.category === "Preferences" || (v.rights === undefined && !v.mentor && !PANEL_VERBS.has(v.name)))) return false;
  if (v.rights !== undefined && !p.checkRights(v.rights)) return false;
  if (v.mentor && !p.isMentor()) return false;
  return true;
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

/** Stat panel tabs other modules add for a client (the Tickets panel) */
export const clientStatTabs: ((p: Player) => StatTab[])[] = [];

export function statTabsFor(p: Player): StatTab[] {
  const tabs: StatTab[] = [];
  const status: StatTab = { name: "Status", lines: [...SSticker.statLines(p), ...SSshuttle.statLines()] };
  const mobTabs = [...(p.mob?.statTabs() ?? []), ...(p.mob ? extraStatTabs.flatMap((f) => f(p.mob!)) : [])];
  const mobStatus = mobTabs.find((t) => t.name === "Status");
  if (mobStatus) status.lines.push(...mobStatus.lines);
  tabs.push(status);
  for (const t of mobTabs) if (t.name !== "Status") tabs.push(t);
  for (const f of clientStatTabs) tabs.push(...f(p));
  // A mob tab and a verb category with the same name are one tab (BYOND's statpanel() works that way)
  const named = (n: string) => tabs.find((t) => t.name === n);
  const cats = new Map<string, StatTab>();
  for (const v of VERBS.values()) {
    if (v.category === "hidden" || v.panelOnly) continue;
    if (!verbAllowed(p, v)) continue;
    if (v.available && !v.available(p)) continue;
    if (verbHidden(p, v)) continue;
    let tab = cats.get(v.category);
    if (!tab) {
      tab = { name: v.category, lines: [], verbs: [] };
      cats.set(v.category, tab);
    }
    tab.verbs!.push({ name: v.name, label: v.label });
  }
  // The stat panel lists verbs by name, as BYOND's does
  for (const t of cats.values()) t.verbs!.sort((a, b) => a.label.localeCompare(b.label));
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
  // listed_turf: the alt-clicked turf's contents, until you are no longer beside it (TurfAdjacent(), the AI's being whether it can see it)
  const mob = p.mob;
  const t = mob?.listedTurf;
  if (mob && t) {
    if (t.destroyed || !mob.turfAdjacent(t)) mob.listedTurf = null;
    else tabs.push({ name: t.name, lines: [], focus: mob.listedTurfSeq, atoms: [t, ...t.contents].filter((a) => a.invisibility <= mob.seeInvisible && a.name && a.icon).map((a) => ({ id: a.id, name: a.name, icon: a.icon, state: a.iconState })) });
  }
  return tabs;
}

/** Admin right click entries other modules add (the verbs that take a mob or an atom) */
export const adminContextItems: ((p: Player, target: Atom) => ContextItem[])[] = [];

/** The verbs one atom offers on the right click menu */
/** /obj/item/verb/move_to_top(): an item on the floor here or next to you */
function canMoveToTop(mob: Mob, target: Atom): target is Item {
  if (!(target instanceof Item) || !target.loc?.isTurf() || mob.z !== target.z || distance(mob, target) > 1) return false;
  return !mob.stat && !mob.restrained() && (!(mob instanceof Living) || mob.mobilityItem);
}
function contextItems(p: Player, target: Atom) {
  const mob = p.mob!;
  const id = target.id;
  const items: ContextItem[] = [{ label: "Examine", verb: "examine", args: { id } }];
  // verb_pickup(): set src in oview(1), on the floor next to you
  if (mob instanceof Living && target instanceof Item && !target.anchored && target.loc?.isTurf() && mob.adjacent(target)) items.push({ label: "Pick up", verb: "pickup", args: { id } });
  if (canMoveToTop(mob, target)) items.push({ label: "Move To Top", verb: "move_to_top", args: { id } });
  if (mob instanceof Living && mob.hasPullVerb && !(target as any).anchored && target !== mob && (target as any).setLoc) items.push({ label: "Pull", verb: "pull", args: { id } });
  if (!p.inPanel) items.push({ label: "Point To", verb: "point", args: { id } });
  if (!p.inPanel) {
    const verbs: { name: string; label: string }[] = [...((target as any).contextVerbs?.(mob) ?? [])];
    // Components add theirs here
    world.events.emit("contextVerbs", target, mob, verbs);
    for (const v of verbs) items.push({ label: v.label, verb: "atomverb", args: { id, name: v.name } });
  }
  if (mob instanceof Observer) items.push({ label: "Orbit", verb: "orbit", args: { id } });
  if (p.isAdmin()) {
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
  if (!canSeeAtom(mob, target)) {
    refused(p, "right-clicks on something out of sight");
    return;
  }
  // Something held, worn or in a bag is clicked on the screen, with no tile under it
  const t = target.isTurf() || target.loc?.isTurf() ? target.getTurf() : null;
  const visible = (a: Atom) => a.invisibility <= mob.seeInvisible && ((a as Atom & { visibleTo?(m: Mob): boolean }).visibleTo?.(mob) ?? true);
  const others: Atom[] = t ? [...t.contents].reverse().filter((a) => a !== target && a.name && visible(a) && !a.isType("/obj/effect/landmark")) : [];
  if (t && t !== target) others.push(t);
  const atoms = [target, ...others].slice(0, 20).map((a): ContextAtom => {
    const { icon, state, dir, color, alpha, overlays } = appearanceTo(mob, a);
    return { id: a.id, name: a.name, items: contextItems(p, a), look: { icon, state, dir, color, alpha, overlays } };
  });
  p.send("context", { atoms } satisfies ContextPacket);
}

function needsMob(p: Player) {
  return !!p.mob;
}

// ---- OOC ----
addVerb({ name: "ping", label: "Ping", category: "OOC", run: (p) => p.ping() });
addVerb({ name: "setup", label: "Character Setup", category: "OOC", run: (p) => showChoices(p) });
/** fit_viewport(): "Fit the width of the map window to match the viewport" */
addVerb({ name: "fit_viewport", label: "Fit Viewport", category: "OOC", run: (p) => p.send(S2C.fitViewport, {}) });
addVerb({ name: "polls", label: "Show Polls", category: "OOC", run: (p) => openPolls(p) });
addVerb({ name: "changelog", label: "Changelog", category: "OOC", run: (p) => p.send("open:changelog", {}) });
// Reading the changelog marks it read for this player (prefs.lastchangelog), wherever they log in from
addVerb({ name: "changelog_seen", label: "Changelog seen", category: "hidden", run: (p, a) => {
  if (typeof a.hash !== "string" || a.hash.length > 64) return;
  p.prefs.lastChangelog = a.hash;
  savePreferences(p);
} });
addVerb({ name: "rules", label: "Rules", category: "OOC", run: (p) => p.send("open:link", { url: settings.links.rules, confirm: true }) });
addVerb({ name: "wiki", label: "Wiki", category: "OOC", run: (p) => p.send("open:link", { url: settings.links.wiki, confirm: true }) });
addVerb({ name: "github", label: "Source Code", category: "OOC", run: (p) => p.send("open:link", { url: settings.links.sourceCode, confirm: true }) });
addVerb({ name: "reportissue", label: "Report Issue", category: "OOC", run: (p) => p.send("open:link", { url: settings.links.bugReport, confirm: true }) });
// cancel_camera(): sometimes helps if the user is stuck in another perspective or camera
addVerb({ name: "cancel_camera", label: "Cancel Camera View", category: "OOC", available: (p) => !!p.mob, run: (p) => {
  const mob = p.mob;
  if (!mob) return;
  mob.resetPerspective(null);
  mob.unsetMachine();
} });
addVerb({ name: "adminhelp_open", label: "Adminhelp", category: "Admin", available: (p) => !p.adminhelpBlocked, run: (p) => p.send("open:say", { mode: "adminhelp" }) });

// ---- IC ----
addVerb({ name: "up", label: "Move Upwards", category: "IC", available: needsMob, run: (p) => {
  if (p.mob!.zMove(UP, true)) p.mob!.toChat("<span class='notice'>You move upwards.</span>");
} });
addVerb({ name: "down", label: "Move Down", category: "IC", available: needsMob, run: (p) => {
  if (p.mob!.zMove(DOWN, true)) p.mob!.toChat("<span class='notice'>You move down.</span>");
} });
addVerb({ name: "rest", label: "Rest", category: "IC", available: (p) => p.mob instanceof Living, run: (p) => void (p.mob as Living).layDown() });
// mob_sleep(): a short nap
addVerb({ name: "mob_sleep", label: "Sleep", category: "IC", available: (p) => p.mob instanceof Living, run: async (p) => {
  const L = p.mob as Living;
  if (L.isSleeping()) {
    L.toChat("<span class='warning'>You are already sleeping!</span>");
    return;
  }
  if ((await prompts.alert(L, "You sure you want to sleep for a while?", "Sleep", ["Yes", "No"])) === "Yes") L.setSleeping(400);
  L.updateMobility();
} });
addVerb({ name: "resist", label: "Resist", category: "IC", available: (p) => p.mob instanceof Living, run: (p) => (p.mob as Living).resist() });
addVerb({ name: "stop_pulling", label: "Stop Pulling", category: "IC", available: (p) => p.mob instanceof Living, run: (p) => p.mob!.stopPulling() });
addVerb({ name: "emotes", label: "Emote List", category: "IC", available: needsMob, run: (p) => p.toChat(`<span class='notice'>Emotes: ${emoteList(p.mob!).join(", ")}</span>`) });
addVerb({ name: "succumb", label: "Succumb", category: "IC", available: (p) => p.mob instanceof Living && p.mob.stat === Stat.SoftCrit, run: (p) => (p.mob as Living).succumb() });

// Right click verbs. These are hidden from the tabs but the context menu uses them
const HIDDEN: Verb[] = [
  { name: "examine", label: "Examine", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (!t || !p.mob) return; if (canSeeAtom(p.mob, t)) p.mob.examinate(t); else refused(p, "examines of something out of sight"); } },
  { name: "pull", label: "Pull", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob instanceof Living && p.mob.hasPullVerb && p.mob.adjacent(t)) p.mob.startPulling(t as any); } },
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
  { name: "move_to_top", label: "Move To Top", category: "hidden", run: (p, a) => {
    const t = world.get(Number(a.id));
    if (t && p.mob && canMoveToTop(p.mob, t)) t.moveToTop();
  } },
  { name: "point", label: "Point", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob && canSeeAtom(p.mob, t)) p.mob.pointed(t); } },
  { name: "orbit", label: "Orbit", category: "hidden", run: (p, a) => { const t = world.get(Number(a.id)); if (t && p.mob instanceof Observer) p.mob.orbit(t); } },
  { name: "atomverb", label: "Verb", category: "hidden", run: (p, a) => {
    const t = world.get(Number(a.id)) as Atom & { runContextVerb?(m: Mob, n: string): void };
    if (!t || !p.mob || !canSeeAtom(p.mob, t)) return;
    t.runContextVerb?.(p.mob, String(a.name));
    world.events.emit("runContextVerb", t, p.mob, String(a.name));
  } },
];
for (const v of HIDDEN) addVerb(v);

addVerb({ name: "toggle_sensors", label: "Sensor Augmentation", category: "Silicon Commands", available: (p) => p.mob?.isType("/mob/living/silicon") ?? false, run: (p) => {
  if (p.mob) toggleSensors(p.mob);
} });
