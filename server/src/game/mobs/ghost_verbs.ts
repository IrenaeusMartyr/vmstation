// What a ghost can do, ported from modules/mob/dead/observer (observer.dm's verbs, notificationprefs.dm),
// _onclick/observer.dm (clicking as a ghost), _onclick/hud/ghost.dm (the ghost's buttons), datums/spawners_menu.dm,
// the ghost chat toggles from client/preferences_toggles.dm, and getpois() for the orbit and jump lists
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import { world } from "../../engine/world";
import { resolvedVars } from "../../engine/typetree";
import { R_SPAWN } from "../../admin/rights";
import type { Player } from "../../net/player";
import { addVerb, runVerb } from "../verbs";
import { saveAll } from "../preferences";
import { registerUI, openUI, type UIHost } from "../ui";
import { game } from "../hooks";
import { SSticker } from "../ticker";
import { Living } from "./living";
import { Human } from "./human";
import { Observer, ghostize, GHOST_MAX_VIEW_RANGE, POLL_IGNORE, POLL_IGNORE_DESC } from "./observer";
import { MobSpawn, mobSpawners } from "../mob_spawn";
import { healthScan } from "../medical/medical";
import { gasScan } from "../atmos/machines";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const ghostOf = (p: Player) => (p.mob instanceof Observer ? p.mob : null);
const isGhost = (p: Player) => p.mob instanceof Observer;

/** alert(): a question with buttons. The answer comes back to `verb` as args.answer */
function alert(p: Player, title: string, message: string, buttons: string[], verb: string, extra: Record<string, unknown> = {}) {
  p.openWindow({ id: `alert:${verb}`, kind: "alert", title, width: 380, height: 190, data: { message, buttons, verb, arg: "answer", extra } });
}

// ---- points of interest (getpois) ----
/** Things the original added to GLOB.poi_list: worth orbiting even though they aren't mobs */
const POI_TYPES = [
  "/obj/machinery/power/supermatter_crystal", "/obj/structure/blob/core", "/obj/structure/destructible/clockwork/massive", "/obj/item/clockwork/construct_chassis",
  "/obj/item/melee/ghost_sword", "/obj/effect/rune/narsie", "/obj/item/phylactery", "/obj/machinery/nuclearbomb", "/obj/item/disk/nuclear", "/obj/singularity",
  "/obj/item/drone_shell", "/obj/item/twohanded/ctf", "/obj/item/gun/energy/pulse", "/obj/effect/immovablerod", "/obj/item/greentext", "/obj/mecha",
  "/obj/item/toy/eightball/haunted", "/obj/item/his_grace", "/obj/effect/anomaly", "/obj/machinery/migrant_spawner",
];
/** sortmobs(): by kind, then by name */
const MOB_ORDER = ["/mob/living/silicon/ai", "/mob/camera", "/mob/living/silicon/pai", "/mob/living/silicon/robot", "/mob/living/carbon/human", "/mob/living/brain", "/mob/living/carbon/alien", "/mob/dead/observer", "/mob/living/carbon/monkey", "/mob/living/simple_animal/slime", "/mob/living/simple_animal"];

export function getpois(mobsOnly = false, skipMindless = false): { id: number; name: string }[] {
  const order = (m: Mob) => {
    const i = MOB_ORDER.findIndex((p) => m.isType(p));
    return i < 0 ? MOB_ORDER.length : i;
  };
  const mobs = [...world.mobs].filter((m) => m.loc).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
  const counts = new Map<string, number>();
  const unique = (n: string) => {
    const c = (counts.get(n) ?? 0) + 1;
    counts.set(n, c);
    return c > 1 ? `${n} (${c})` : n;
  };
  const out: { id: number; name: string }[] = [];
  for (const m of mobs) {
    if (skipMindless && !m.ckey && !m.isType("/mob/living/simple_animal/bot") && !m.isType("/mob/camera") && !m.isType("/mob/living/simple_animal/hostile/megafauna")) continue;
    let name = unique(m.name);
    if (m.realName && m.realName !== m.name) name += ` [${m.realName}]`;
    if (m.stat === Stat.Dead) name += m instanceof Observer ? " [ghost]" : " [dead]";
    out.push({ id: m.id, name });
  }
  if (!mobsOnly) {
    for (const a of world.atoms.values()) {
      if (!a.loc || a.isTurf() || a instanceof Mob) continue;
      const spawner = a instanceof MobSpawn && a.ghostUsable && !a.roundstart;
      if (spawner || POI_TYPES.some((p) => a.type === p || a.type.startsWith(`${p}/`))) out.push({ id: a.id, name: unique(a.name) });
    }
  }
  return out;
}

// ---- moving about ----
export function jumpTo(g: Observer, target: Atom | null) {
  const t = target?.getTurf();
  if (!t) return g.toChat("This mob is not located in the game world.");
  g.stopOrbit();
  g.stopObserving();
  g.forceMove(t);
}

// ---- clicking as a ghost (_onclick/observer.dm) ----
/** ClickOn(): attack_ghost(), which scans, examines, or does whatever the thing does for ghosts */
export function ghostClick(g: Observer, target: Atom) {
  if (Date.now() < g.nextMove) return;
  if (target.attackGhost(g)) return;
  // mob/living/attack_ghost: health scan
  if (target instanceof Living && g.healthScan) healthScan(g, target, true);
  // atom/attack_ghost: gas scan, an admin ghost's attack_ai, or just a look
  if (g.gasScan && gasScan(g, target)) return;
  const p = g.client;
  if (!p) return;
  if (g.adminGhost) {
    target.attackHand(g);
    return;
  }
  // Anything with a window shows it to a ghost, who can look but not touch (game/ui.ts keeps the controls dead)
  const host = target as Atom & Partial<UIHost>;
  if (typeof host.uiKind === "string" && typeof host.uiData === "function" && openUI(g, host as Atom & UIHost)) return;
  if (p.prefs.inquisitiveGhost !== false) g.examinate(target);
}

/** DblClickOn(): your own corpse takes you back, anything else gets orbited, or the turf jumped to */
export function ghostDoubleClick(g: Observer, target: Atom) {
  const body = g.body;
  if (g.canReenter && body && !body.destroyed && (target === body || target.holds?.(body))) {
    g.reenterCorpse();
    return;
  }
  if (target instanceof Movable && !target.isTurf()) g.orbit(target);
  else if (target.getTurf()) jumpTo(g, target);
}

// ---- the verbs ----
addVerb({ name: "ghost", label: "Ghost", category: "OOC", available: (p) => p.mob instanceof Living, run: (p, a) => {
  const m = p.mob as Living;
  // succumb(): someone in critical condition gives up
  if (m.stat !== Stat.Dead && m.stat >= Stat.SoftCrit && m.health <= 0) {
    m.adjustOxyLoss(m.health + 101);
    m.toChat("<span class='notice'>You have given up life and succumbed to death.</span>");
  }
  if (m.stat === Stat.Dead) {
    ghostize(m, true);
    return;
  }
  if (a.answer === undefined) return alert(p, "Are you sure you want to ghost?", "Are you -sure- you want to ghost?\n(You are alive. If you ghost whilst still alive you may not play again this round! You can't change your mind so choose wisely!!)", ["Ghost", "Stay in body"], "ghost");
  if (a.answer !== "Ghost" || p.mob !== m) return;
  ghostize(m, false);
} });

addVerb({ name: "reenter", label: "Re-enter Corpse", category: "Ghost", available: isGhost, run: (p) => { ghostOf(p)?.reenterCorpse(); } });

addVerb({ name: "dnr", label: "Do Not Resuscitate", category: "Ghost", available: isGhost, run: (p, a) => {
  const g = ghostOf(p)!;
  if (!g.canReenter) return g.toChat("<span class='warning'>You're already stuck out of your body!</span>");
  if (a.answer === undefined) return alert(p, "Are you sure you want to stay dead?", "Are you sure you want to prevent (almost) all means of resuscitation? This cannot be undone. ", ["DNR", "Save Me"], "dnr");
  if (a.answer !== "DNR") return;
  g.canReenter = false;
  g.toChat("You can no longer be brought back into your body.");
} });

addVerb({ name: "jumptoarea", label: "Teleport", category: "Ghost", available: isGhost, run: (p, a) => {
  const g = ghostOf(p)!;
  if (typeof a.area === "string") {
    const area = world.areas.get(a.area);
    if (!area?.turfs.length) return g.toChat("<span class='warning'>No area available.</span>");
    jumpTo(g, area.turfs[Math.floor(Math.random() * area.turfs.length)]);
    return;
  }
  const areas = [...world.areas.values()].filter((x) => x.turfs.length && !resolvedVars(x.type).hidden).map((x) => ({ id: x.type, name: x.name })).sort((x, y) => x.name.localeCompare(y.name));
  p.openWindow({ id: "picker:jumptoarea", kind: "picker", title: "BOOYEA", width: 320, height: 480, data: { verb: "jumptoarea", arg: "area", options: areas } });
} });

addVerb({ name: "follow", label: "Orbit", category: "Ghost", available: isGhost, run: (p, a) => {
  const g = ghostOf(p)!;
  if (a.id !== undefined) {
    const t = world.get(Number(a.id));
    if (t && t !== g) g.orbit(t);
    return;
  }
  p.openWindow({ id: "picker:follow", kind: "picker", title: "Haunt", width: 320, height: 480, data: { verb: "follow", arg: "id", options: getpois(false, true).map((x) => ({ id: String(x.id), name: x.name })) } });
} });

addVerb({ name: "jumptomob", label: "Jump to Mob", category: "Ghost", available: isGhost, run: (p, a) => {
  const g = ghostOf(p)!;
  if (a.id !== undefined) return jumpTo(g, world.get(Number(a.id)) ?? null);
  p.openWindow({ id: "picker:jumptomob", kind: "picker", title: "Jump to Mob", width: 320, height: 480, data: { verb: "jumptomob", arg: "id", options: getpois(true).map((x) => ({ id: String(x.id), name: x.name })) } });
} });

addVerb({ name: "viewrange", label: "View Range", category: "Ghost", available: isGhost, run: (p, a) => {
  if (a.range !== undefined) {
    p.setViewRange(Math.max(7, Math.min(GHOST_MAX_VIEW_RANGE, Number(a.range) || 7)));
    return;
  }
  if (p.viewRange !== 7) return p.setViewRange(7);
  const views = Array.from({ length: GHOST_MAX_VIEW_RANGE - 6 }, (_, i) => ({ id: String(i + 7), name: String(i + 7) }));
  p.openWindow({ id: "picker:viewrange", kind: "picker", title: "Modify view range", width: 220, height: 320, data: { verb: "viewrange", arg: "range", options: views } });
} });

addVerb({ name: "boo", label: "Boo!", category: "Ghost", available: (p) => !!ghostOf(p)?.funVerbs, run: (p) => {
  const g = ghostOf(p)!;
  if (g.bootime > Date.now()) return;
  const t = g.getTurf();
  if (!t) return;
  for (const n of world.turfsInRange(t, 1)) {
    const light = n.contents.find((c) => c.isType("/obj/machinery/light")) as (Atom & { flicker?(times?: number): void }) | undefined;
    if (light?.flicker) {
      light.flicker();
      g.bootime = Date.now() + 60_000;
      return;
    }
  }
} });

addVerb({ name: "possess", label: "Possess!", category: "Ghost", available: (p) => !!ghostOf(p)?.funVerbs, run: (p, a) => {
  const g = ghostOf(p)!;
  const possessible = () => [...world.mobs].filter((m): m is Living => m instanceof Living && m.stat !== Stat.Dead && !!m.getTurf() && !m.client && !m.ckey && !m.isType("/mob/living/carbon/human/dummy"));
  if (a.id === undefined) return p.openWindow({ id: "picker:possess", kind: "picker", title: "Possess Mob", width: 320, height: 480, data: { verb: "possess", arg: "id", options: possessible().map((m) => ({ id: String(m.id), name: m.name })) } });
  const target = world.get(Number(a.id));
  if (!(target instanceof Living) || !possessible().includes(target)) return;
  if (target.isType("/mob/living/simple_animal/hostile/megafauna")) return g.toChat("<span class='warning'>This creature is too powerful for you to possess!</span>");
  if (g.canReenter && g.body && !g.body.destroyed && a.answer === undefined) {
    return alert(p, "Move On", `Your soul is still tied to your former life as ${g.body.name}, if you go forward there is no going back to that life. Are you sure you wish to continue?`, ["Yes", "No"], "possess", { id: a.id });
  }
  if (a.answer === "No") return;
  if (target.ckey) return g.toChat("<span class='warning'>Someone has taken this body while you were choosing!</span>");
  p.setMob(target);
  (target as Living & { faction?: string[] }).faction = ["neutral"];
  g.qdel();
} });

addVerb({ name: "ghostvision", label: "Toggle Ghost Vision", category: "Ghost", available: isGhost, run: (p) => {
  const g = ghostOf(p)!;
  g.ghostvision = !g.ghostvision;
  g.updateSight();
  g.toChat(`You ${g.ghostvision ? "now" : "no longer"} have ghost vision.`);
} });

addVerb({ name: "darkness", label: "Toggle Darkness", category: "Ghost", available: isGhost, run: (p) => { ghostOf(p)!.cycleDarkness(); } });

addVerb({ name: "datahuds", label: "Toggle Sec/Med/Diag HUD", category: "Ghost", available: isGhost, run: (p) => {
  const g = ghostOf(p)!;
  g.dataHudsOn = !g.dataHudsOn;
  g.toChat(`<span class='notice'>Data HUDs ${g.dataHudsOn ? "enabled" : "disabled"}.</span>`);
} });

addVerb({ name: "healthscan", label: "Toggle Health Scan", category: "Ghost", available: isGhost, run: (p) => {
  const g = ghostOf(p)!;
  g.healthScan = !g.healthScan;
  g.toChat(`<span class='notice'>Health scan ${g.healthScan ? "enabled" : "disabled"}.</span>`);
} });

addVerb({ name: "gasscan", label: "Toggle Gas Scan", category: "Ghost", available: isGhost, run: (p) => {
  const g = ghostOf(p)!;
  g.gasScan = !g.gasScan;
  g.toChat(`<span class='notice'>Gas scan ${g.gasScan ? "enabled" : "disabled"}.</span>`);
} });

addVerb({ name: "restoreghost", label: "Restore Ghost Character", category: "Ghost", available: isGhost, run: (p) => {
  const g = ghostOf(p)!;
  g.setGhostAppearance(p);
  g.deadchatName = p.prefs.realName;
} });

addVerb({ name: "ghostmanifest", label: "View Crew Manifest", category: "Ghost", available: isGhost, run: (p) => {
  const rows = SSticker.manifest.map((m) => `<tr><td>${e(m.name)}</td><td>${e(m.job)}</td></tr>`).join("");
  p.openWindow({ id: "manifest", kind: "browse", title: "Crew Manifest", width: 387, height: 420, data: { html: `<h4>Crew Manifest</h4><table class='manifest'>${rows}</table>` } });
} });

addVerb({ name: "paisetup", label: "pAI Setup", category: "Ghost", available: isGhost, run: (p) => { world.events.emit("paiRecruitWindow", p); } });

addVerb({ name: "spawners", label: "Spawners Menu", category: "Ghost", available: isGhost, run: (p) => openSpawnersMenu(p) });

addVerb({ name: "tray", label: "T-ray view", category: "Ghost", available: isGhost, run: (p) => {
  const g = ghostOf(p)!;
  g.tRayView = !g.tRayView;
  g.trayRange = p.viewRange;
  g.trayUntil = g.tRayView ? Number.MAX_SAFE_INTEGER : 0;
  p.resetView();
} });

addVerb({ name: "notificationprefs", label: "Notification preferences", category: "Ghost", available: isGhost, run: (p) => openNotificationPrefs(p) });

addVerb({ name: "observe", label: "Observe", category: "OOC", available: isGhost, run: (p, a) => {
  const g = ghostOf(p)!;
  g.stopObserving();
  if (a.id === undefined) return p.openWindow({ id: "picker:observe", kind: "picker", title: "Observe", width: 320, height: 480, data: { verb: "observe", arg: "id", options: getpois().map((x) => ({ id: String(x.id), name: x.name })) } });
  const target = world.get(Number(a.id));
  // Only mobs have eyes to look through
  if (target instanceof Mob && target !== g) g.observe(target);
} });

// The chat toggles, in the Preferences tab like the original's Settings > Ghost menu
const TOGGLES: [string, string, "ghostEars" | "ghostSight" | "ghostWhispers" | "ghostRadio" | "ghostPda", (on: boolean) => string][] = [
  ["toggle_ghost_ears", "Show/Hide GhostEars", "ghostEars", (on) => `As a ghost, you will now ${on ? "see all speech in the world" : "only see speech from nearby mobs"}.`],
  ["toggle_ghost_sight", "Show/Hide GhostSight", "ghostSight", (on) => `As a ghost, you will now ${on ? "see all emotes in the world" : "only see emotes from nearby mobs"}.`],
  ["toggle_ghost_whispers", "Show/Hide GhostWhispers", "ghostWhispers", (on) => `As a ghost, you will now ${on ? "see all whispers in the world" : "only see whispers from nearby mobs"}.`],
  ["toggle_ghost_radio", "Show/Hide GhostRadio", "ghostRadio", (on) => `As a ghost, you will now ${on ? "see radio chatter" : "not see radio chatter"}.`],
  ["toggle_ghost_pda", "Show/Hide GhostPDA", "ghostPda", (on) => `As a ghost, you will now ${on ? "see all pda messages in the world" : "only see pda messages from nearby mobs"}.`],
];
for (const [name, label, key, say] of TOGGLES) {
  addVerb({ name, label, category: "Preferences", run: (p) => {
    p.prefs[key] = p.prefs[key] === false;
    p.toChat(say(p.prefs[key] !== false));
    saveAll(p);
  } });
}
addVerb({ name: "toggle_deathrattle", label: "Toggle Deathrattle", category: "Preferences", run: (p) => {
  p.prefs.deathrattle = p.prefs.deathrattle === false;
  p.toChat(`You will ${p.prefs.deathrattle ? "now" : "no longer"} get messages when a sentient mob dies.`);
  saveAll(p);
} });
addVerb({ name: "toggle_arrivalrattle", label: "Toggle Arrivalrattle", category: "Preferences", run: (p) => {
  p.prefs.arrivalrattle = p.prefs.arrivalrattle === false;
  p.toChat(`You will ${p.prefs.arrivalrattle ? "now" : "no longer"} get messages when someone joins the station.`);
  saveAll(p);
} });

// ---- the HUD buttons (obj/screen/ghost) ----
export function ghostButton(p: Player, which: string) {
  if (!ghostOf(p)) return;
  const verbs: Record<string, string> = { jumptomob: "jumptomob", orbit: "follow", reenter_corpse: "reenter", teleport: "jumptoarea", pai: "paisetup" };
  const v = verbs[which];
  if (v) runVerb(p, v, {});
}

// ---- chat links: (F)ollow, coordinates, re-enter ----
registerUI("ghost", (p, action, params) => {
  const g = ghostOf(p);
  if (!g) return;
  if (action === "follow") {
    const t = world.get(Number(params.id));
    if (t && t !== g) g.orbit(t);
  } else if (action === "jump") {
    const t = world.turfAt(Number(params.x), Number(params.y), Number(params.z));
    if (t) jumpTo(g, t);
  } else if (action === "reenter") g.reenterCorpse();
});

// ---- the spawners menu (datums/spawners_menu.dm) ----
function spawnersHtml(): string {
  const groups = mobSpawners();
  if (!groups.size) return "<i>No spawners are available.</i>";
  let html = "";
  for (const [name, list] of groups) {
    const desc = list[0]?.flavourText ?? "";
    html += `<div class='block'><h3>${e(name)}</h3><a data-act='jump' data-p='${e(JSON.stringify({ name }))}'>Jump</a> <a data-act='spawn' data-p='${e(JSON.stringify({ name }))}'>Spawn</a> (${list.length} left)<div>${desc}</div></div>`;
  }
  return html;
}
export function openSpawnersMenu(p: Player) {
  p.openWindow({ id: "spawners:menu", kind: "tgui_page", title: "Spawners Menu", width: 700, height: 600, data: { html: spawnersHtml() } });
}
registerUI("spawners", (p, action, params) => {
  const g = ghostOf(p);
  const list = mobSpawners().get(String(params.name));
  if (!g || !list?.length) return;
  const ms = list[Math.floor(Math.random() * list.length)];
  if (action === "jump") jumpTo(g, ms);
  else if (action === "spawn") ms.attackGhost(g);
  if (p.mob === g) p.updateWindow("spawners:menu", { html: spawnersHtml() });
});

// ---- notification preferences (notificationprefs.dm) ----
function notificationHtml(p: Player) {
  return Object.entries(POLL_IGNORE_DESC).map(([key, desc]) => {
    const ignored = POLL_IGNORE.get(key)?.has(p.ckey) ?? false;
    return `<div class='line'><a data-act='toggle_ignore' data-p='${e(JSON.stringify({ key }))}'>${ignored ? "Ignoring" : "Notifying"}</a> ${e(desc)}</div>`;
  }).join("");
}
function openNotificationPrefs(p: Player) {
  p.openWindow({ id: "notificationpanel:main", kind: "tgui_page", title: "Notification Preferences", width: 700, height: 700, data: { html: notificationHtml(p) } });
}
registerUI("notificationpanel", (p, action, params) => {
  if (action !== "toggle_ignore") return;
  const set = POLL_IGNORE.get(String(params.key));
  if (!set) return;
  if (set.has(p.ckey)) set.delete(p.ckey);
  else set.add(p.ckey);
  p.updateWindow("notificationpanel:main", { html: notificationHtml(p) });
});

// ---- admin: ctrl-shift-click a ghost to make it human (change_mob_type) ----
world.events.on("ctrlShiftClick", (user: Mob, target: Atom) => {
  if (!(target instanceof Observer) || !(user instanceof Observer) || !user.client?.checkRights(R_SPAWN)) return;
  const p = target.client;
  const t = target.getTurf();
  if (!t) return;
  const h = world.spawn<Human>("/mob/living/carbon/human", t);
  h.name = h.realName = target.realName || target.name;
  if (p) p.setMob(h);
  target.qdel();
  log(LogCategory.Admin, `${user.ckey} made ${target.name} a human`);
});

// ---- ghosts see the advanced data huds while they're on (show_data_huds) ----
world.events.on("ghostPrefsChanged", (p: Player) => {
  const g = ghostOf(p);
  if (!g) return;
  g.ghostOrbit = p.prefs.ghostOrbit ?? "circle";
  g.updateGhostIcon(p.prefs.ghostForm);
  // ghost_others changed: everything gets sent again with the new looks
  p.resetView();
});
void game;

world.events.on("ghostClick", ghostClick);
world.events.on("ghostDoubleClick", ghostDoubleClick);
world.events.on("ghostButton", ghostButton);
