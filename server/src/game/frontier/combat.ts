// Guns, hits and boarding pods (a departure, docs/2026-12-21-frontier.md). The tactical station fires the ship's guns
// at what her sensors hold. A beam projector fires on power alone; a breech cannon wants a shell put in it by hand
// after every shot, and a missile rack takes two. What is fired takes a moment to get there. Shields stop it while they
// last; after that it comes in through a real wall, on the side it was fired from, into whatever room is there.
//
// The same hit is what a raider's guns, a rock in the Gravel and the star's heat do. Nobody shoots within a sector of
// Candlewick's lamp, and a ship in dock or on the ground can't be shot at from space at all.
import { EAST, NORTH, SOUTH, WEST, type Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import { globalProc } from "../../engine/datum";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType, initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { empulse, explosion } from "../explosion";
import { doSparks } from "../effects/effects";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { inSpace, maxSpeed, sectorAt, sectors, speedOf } from "../overmap/overmap";
import { pick, prob, rand } from "../util";
import { contactById, distance, drifters, sees, type Contact, type Drifter } from "./contacts";
import { FACTIONS, type FactionId } from "./factions";
import { knows } from "./knowledge";
import { inNebula } from "./hazards";
import { deedHooks, addInfluence, tellReach } from "./influence";
import { CARGO_PAD, GUN, POD_TUBE, SHELL, SHELL_KINDS, SHELL_RACK, SHIP_PARTS, type GunKind, type ShellKind } from "./parts";
import { allied } from "./accords";
import { Reactor, SensorArray, ShieldGenerator, ShipMachine, aboard, effect, hazardHooks, machinesOf, note, plantHooks, raiseShields, redAlert, shakeShip, stateAboard, tellShip, type ShipState } from "./systems";

// ---- what is fired ----
export type ShotKind = "laser" | "slug" | "breacher" | "ion" | "missile" | "rock" | "heat";
interface Shot {
  /** What it takes off shields, and off the hull */
  shields: number;
  hull: number;
  /** Seconds in flight for each sector */
  slow: number;
  /** How often it finds a ship standing still, point blank */
  aim: number;
  words: string;
}
export const SHOTS: Record<ShotKind, Shot> = {
  laser: { shields: 16, hull: 5, slow: 0.4, aim: 0.92, words: "a beam" },
  slug: { shields: 9, hull: 12, slow: 2, aim: 0.75, words: "an iron slug" },
  breacher: { shields: 7, hull: 16, slow: 2, aim: 0.7, words: "a breaching shell" },
  ion: { shields: 34, hull: 2, slow: 2, aim: 0.75, words: "an ion shell" },
  missile: { shields: 14, hull: 20, slow: 3, aim: 0.88, words: "a missile" },
  rock: { shields: 7, hull: 6, slow: 0, aim: 1, words: "a rock" },
  heat: { shields: 4, hull: 2, slow: 0, aim: 1, words: "the star's heat" },
};
interface GunSpec {
  label: string;
  /** Sectors */
  range: number;
  /** Seconds between shots, with the guns' power as it should be */
  reload: number;
  /** Rounds it holds; 0 for one that needs none */
  holds: number;
  takes: ShellKind[];
}
export const GUNS: Record<GunKind, GunSpec> = {
  laser: { label: "Beam projector", range: 2.2, reload: 9, holds: 0, takes: [] },
  cannon: { label: "Breech cannon", range: 1.8, reload: 4, holds: 1, takes: ["slug", "breacher", "ion"] },
  missile: { label: "Missile rack", range: 3.5, reload: 8, holds: 2, takes: ["missile"] },
};
/** No guns are run out this near the lamp */
export const TRUCE = 1.5;
/** The Lamp goes out sometimes (events.ts), and harbour law with it */
export const truce = { lit: true };
/** The star has been answered (signs.ts): no gun fires until then, and it leaves some ships be */
export const peace = { until: 0, spared: (_f: FactionId): boolean => false };
export const underTruce = (at: { x: number; y: number }) => {
  const lamp = sectors.get("candlewick");
  return truce.lit && !!lamp && distance(at, lamp) <= TRUCE;
};

/** Where a shot came from, for whoever is hit by it and whoever is paid for it */
export interface Shooter {
  name: string;
  x: number;
  y: number;
  faction: FactionId | null;
  /** How much more than a common beam its beams do to a hull (refits.ts) */
  lance?: number;
}

// ---- shells ----
export class ShipShell extends Item {
  override type = SHELL;
  get kind(): ShellKind {
    return (SHELL_KINDS.find((k) => this.type.endsWith(`/${k}`)) ?? "slug") as ShellKind;
  }
}
registerType(SHELL, ShipShell);

export class ShellRack extends Structure {
  override type = SHELL_RACK;
  shells: ShellKind = "slug";
  count = 8;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.count ? [{ icon: SHIP_PARTS, state: `rack_${this.shells}_${this.count}`, layer: 0.05 }] : [];
  }
  override examine(user: Mob): string[] {
    const name = String(initial(`${SHELL}/${this.shells}`, "name") ?? "shell");
    return [...super.examine(user), this.count ? `There ${this.count === 1 ? "is" : "are"} ${this.count} ${e(name)}${this.count === 1 ? "" : "s"} in it.` : "It is empty."];
  }
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if (!this.count) return user.toChat("<span class='warning'>The rack is empty.</span>"), true;
    this.count--;
    const S = world.spawn<Item>(`${SHELL}/${this.shells}`, this.getTurf());
    user.putInHands(S);
    user.toChat(`<span class='notice'>You unchain ${e(S.name)} from the rack.</span>`);
    this.playSound("sound/items/deconstruct.ogg", 40, true);
    this.updateIcon();
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(item instanceof ShipShell)) return super.attackBy(item, user, params);
    // An empty rack takes whatever is put in it first
    if (!this.count) this.shells = item.kind;
    if (item.kind !== this.shells) return user.toChat(`<span class='warning'>This rack is full of something else, and nobody wants to load in a hurry from a mixed one.</span>`), true;
    if (this.count >= 8) return user.toChat("<span class='warning'>The rack is full.</span>"), true;
    this.count++;
    item.qdel();
    this.playSound("sound/items/ratchet.ogg", 40, true);
    this.updateIcon();
    return true;
  }
  override destroy() {
    super.destroy();
  }
}
registerType(SHELL_RACK, ShellRack);

// ---- the guns ----
const DIR_WORDS: Record<number, string> = { [NORTH]: "bow", [SOUTH]: "stern", [EAST]: "starboard", [WEST]: "port" };
export class ShipGun extends ShipMachine {
  override type = GUN;
  /** What is in it, first out first */
  loaded: ShellKind[] = [];
  /** world.time it can fire again */
  nextShot = 0;
  private firing = false;
  private open = false;
  get kind(): GunKind {
    return this.type.endsWith("/laser") ? "laser" : this.type.endsWith("/missile") ? "missile" : "cannon";
  }
  get spec(): GunSpec {
    return GUNS[this.kind];
  }
  /** What the tactical station calls it: where it points and which it is */
  label(): string {
    return `${DIR_WORDS[this.dir] ?? "turret"} ${this.spec.label.toLowerCase()}`;
  }
  /** Why it won't fire, or null when it will */
  refusal(st: ShipState): string | null {
    if (this.wrecked) return "wrecked";
    if (st.crippled) return "no power";
    if (!effect(st, "guns")) return "no power";
    if (world.time < this.nextShot) return `${Math.ceil((this.nextShot - world.time) / 10)}s`;
    if (this.spec.holds && !this.loaded.length) return "empty";
    return null;
  }
  override updateIcon() {
    this.iconState = this.wrecked ? "gun_broken" : this.firing ? `gun_${this.kind}_firing` : this.open && this.kind !== "laser" ? `gun_${this.kind}_open` : `gun_${this.kind}`;
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.spec.holds) out.push(this.loaded.length ? `It is loaded: ${this.loaded.map((k) => e(String(initial(`${SHELL}/${k}`, "name")))).join(", ")}.` : "<span class='warning'>It is empty.</span>");
    return out;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(item instanceof ShipShell)) return super.attackBy(item, user, params);
    return this.load(item, user);
  }
  private async load(shell: ShipShell, user: Mob): Promise<boolean> {
    if (!this.spec.takes.includes(shell.kind)) return user.toChat(`<span class='warning'>${e(shell.name)} doesn't go in ${e(this.name)}.</span>`), true;
    if (this.wrecked) return user.toChat("<span class='warning'>The breech is jammed shut.</span>"), true;
    if (this.loaded.length >= this.spec.holds) return user.toChat("<span class='warning'>It is loaded already.</span>"), true;
    this.open = true;
    this.updateIcon();
    this.playSound("sound/vm/space/breech_open.ogg", 50, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts loading ${e(this.name)}.</span>`, `<span class='notice'>You swing ${e(shell.name)} up to the breech...</span>`);
    const ok = await user.doAfter(20, this);
    this.open = false;
    if (ok && !shell.destroyed && !this.wrecked && this.loaded.length < this.spec.holds) {
      this.loaded.push(shell.kind);
      shell.qdel();
      this.playSound("sound/vm/space/shell_load.ogg", 60, true);
      this.addTimer(() => this.playSound("sound/vm/space/breech_close.ogg", 60, true), 5);
      const st = this.ship();
      if (st) note(st, `${this.label()[0].toUpperCase()}${this.label().slice(1)} loaded.`);
    }
    this.updateIcon();
    return true;
  }
  /** The shell out again, by hand */
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living) || !this.loaded.length) return super.attackHand(user);
    const S = world.spawn<Item>(`${SHELL}/${this.loaded.pop()}`, user.getTurf());
    user.putInHands(S);
    this.playSound("sound/vm/space/breech_open.ogg", 50, true);
    user.toChat(`<span class='notice'>You draw ${e(S.name)}.</span>`);
    return true;
  }

  fire(st: ShipState): ShotKind {
    const shot: ShotKind = this.kind === "laser" ? "laser" : (this.loaded.shift() ?? "slug");
    this.nextShot = world.time + (this.spec.reload * 10) / (Math.max(0.3, effect(st, "guns")) * st.tune.guns);
    this.firing = true;
    this.updateIcon();
    this.addTimer(() => {
      this.firing = false;
      this.updateIcon();
    }, 8);
    this.playSound(`sound/vm/space/gun_${this.kind}.ogg`, 85, true, 12);
    // Whoever stands behind the breech when it comes back learns not to
    if (this.kind === "cannon") {
      const back = this.getTurf()?.getStep(this.dir === NORTH ? SOUTH : this.dir === SOUTH ? NORTH : this.dir === EAST ? WEST : EAST);
      for (const L of back?.contents ?? []) {
        if (!(L instanceof Living)) continue;
        L.adjustBruteLoss(8);
        L.knockdown(20);
        L.visibleMessage(`<span class='danger'>${e(this.name)} recoils into ${e(L.name)}!</span>`, "<span class='userdanger'>The breech recoils into you!</span>");
      }
    }
    return shot;
  }
}
registerType(GUN, ShipGun);
export const gunsOf = (st: ShipState): ShipGun[] => machinesOf(st, ShipGun);

/** Fires one gun at what tactical has picked out. A sentence when it doesn't */
export function fireGun(st: ShipState, gun: ShipGun, user: Mob | null): string | null {
  const C = contactById(st.target);
  if (!C || !sees(st, C)) return "No target.";
  if (!inSpace(st.S)) return "Guns stay in while we are docked.";
  if (C.ship && !inSpace(C.ship.S)) return "The target is down in dock or on a world. The guns can't reach her.";
  if (C.faction === st.faction) return "That is one of ours.";
  if (allied(st.faction, C.faction)) return "We have an accord with her people. Break it first, at a chart table.";
  if (underTruce(st.S) || underTruce(C)) return "We are under Candlewick's lamp. Harbour law: no guns.";
  if (world.time < peace.until) return "The firing circuit hums one long note and does nothing. No gun in the Reach will fire just now.";
  if (st.silent) return "The guns are cold while we run silent.";
  const no = gun.refusal(st);
  if (no) return `The ${gun.label()} won't fire: ${no}.`;
  const d = distance(st.S, C);
  if (d > gun.spec.range) return `Out of range: she is ${d.toFixed(1)} sectors off and the ${gun.label()} reaches ${gun.spec.range}.`;
  const kind = gun.fire(st);
  st.loudUntil = world.time + 100;
  shakeShip(st, kind === "laser" ? 0.3 : 0.8, 400);
  note(st, `Fired ${SHOTS[kind].words} at ${C.name}.`);
  log(LogCategory.Game, `frontier: ${user ? `${user.userkey ?? "npc"}/${user.name}` : "nobody"} fired ${kind} from ${st.spec.name} at ${C.name}`);
  const from: Shooter = { name: st.spec.name, x: st.S.x, y: st.S.y, faction: st.faction, lance: st.tune.lance };
  const sure = SHOTS[kind].aim - (d / gun.spec.range) * 0.2 - quickness(C) * 0.3 - (inNebula(C.x, C.y) ? 0.2 : 0) + (effect(st, "sensors") - 1) * 0.12;
  send(kind, sure, from, C, st);
  return null;
}
/** How fast a contact is going, as a part of its best */
function quickness(C: Contact): number {
  if (C.ship) return Math.min(1, speedOf(C.ship.S) / (maxSpeed(C.ship.S) || 1));
  return C.drifter ? Math.min(1, Math.hypot(C.vx, C.vy) / (C.drifter.speed || 1)) : 0;
}

/** A shot on its way: it lands, or doesn't, once it has crossed */
export function send(kind: ShotKind, sure: number, from: Shooter, C: Contact, shooter: ShipState | null) {
  const flight = Math.max(5, distance(from, C) * SHOTS[kind].slow * 10);
  globalProc.addTimer(() => {
    const now = contactById(C.id);
    if (!now) return;
    if (Math.random() > sure) {
      if (shooter) note(shooter, `Missed ${now.name}.`);
      if (now.ship) note(now.ship, `${from.name} fired ${SHOTS[kind].words}. It went wide.`, true);
      return;
    }
    if (now.ship) hitShip(now.ship, kind, from);
    else if (now.drifter) hitDrifter(now.drifter, kind, from, shooter);
  }, flight);
}

// ---- being hit ----
/** The outermost deck on the side a shot comes from, and a step or three further in for one that goes through */
export function impactTurf(st: ShipState, from: { x: number; y: number } | null, deep = 0): Turf | null {
  const turfs = st.S.shuttle.turfs().filter((T) => !T.isType("/turf/open/space"));
  if (!turfs.length) return null;
  const dx = from ? from.x - st.S.x : Math.random() - 0.5;
  const dy = from ? from.y - st.S.y : Math.random() - 0.5;
  // A shot from the north-east comes in on the north side or the east one
  const across = Math.random() * (Math.abs(dx) + Math.abs(dy) || 1) < Math.abs(dx);
  const sign = across ? Math.sign(dx) || 1 : Math.sign(dy) || 1;
  const line = pick(turfs)[across ? "y" : "x"];
  const on = turfs.filter((T) => T[across ? "y" : "x"] === line).sort((a, b) => (across ? (b.x - a.x) * sign : (b.y - a.y) * sign));
  return on[Math.min(deep, on.length - 1)] ?? null;
}
const sideOf = (st: ShipState, T: Turf): string => {
  const xs = st.S.shuttle.turfs();
  const cx = xs.reduce((n, t) => n + t.x, 0) / xs.length;
  const cy = xs.reduce((n, t) => n + t.y, 0) / xs.length;
  const dx = T.x - cx;
  const dy = T.y - cy;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "starboard side" : "port side") : dy > 0 ? "bow" : "stern";
};

/** Something is about to come through a hull at a turf (hires.ts remembers what was there) */
export const combatHooks = { struck: (_st: ShipState, _T: Turf): void => {} };
export function hitShip(st: ShipState, kind: ShotKind, from: Shooter | null) {
  const shot = SHOTS[kind];
  if (!inSpace(st.S) || (kind === "heat" && peace.spared(st.faction))) return;
  if (from?.faction && from.faction !== st.faction) st.lastHitBy = from.faction;
  st.shieldsRest = world.time + 60;
  if (from && !st.alert) redAlert(st, true);
  let through = 1;
  if (st.shieldsUp && st.shields > 0) {
    const took = Math.min(st.shields, shot.shields);
    st.shields -= took;
    through = 1 - took / shot.shields;
    for (const G of machinesOf(st, ShieldGenerator)) G.playSound("sound/vm/space/shield_hit.ogg", 65, true, 10);
    const T = impactTurf(st, from);
    if (T) world.spawn("/obj/effect/temp_visual/shield_ripple", T);
    shakeShip(st, 0.35, 500);
    note(st, `Shields took ${shot.words}${from ? ` from ${from.name}` : ""}: ${Math.round(st.shields)} left.`);
    if (st.shields <= 0) {
      raiseShields(st, false);
      tellShip(st, "<span class='danger'>Shields down!</span>", "sound/vm/space/shield_down.ogg");
      if (kind === "ion") for (const G of machinesOf(st, ShieldGenerator)) G.takeDamage(60, "burn", "energy");
    }
    if (through < 0.25) return;
  }
  st.hull = Math.max(0, st.hull - shot.hull * through * (kind === "laser" ? (from?.lance ?? 1) : 1) * (knows(from?.faction, "points") ? 1.2 : 1));
  plantHooks.jolt(st);
  const T = impactTurf(st, from, kind === "laser" || kind === "heat" ? 0 : rand(0, kind === "slug" ? 3 : 2));
  for (const M of aboard(st)) M.client?.playSoundLocal({ file: "sound/vm/space/hull_hit", volume: kind === "laser" || kind === "heat" ? 35 : 75 });
  shakeShip(st, kind === "laser" || kind === "heat" ? 0.6 : 2, 900);
  if (T) {
    combatHooks.struck(st, T);
    const where = T.area.name;
    note(st, `Hit on the ${sideOf(st, T)}, ${where}: ${shot.words}. Frame at ${Math.round((st.hull / st.spec.integrity) * 100)}%.`, true);
    if (kind !== "heat") tellShip(st, `<span class='danger'>Hull hit, ${sideOf(st, T)}: ${e(where)}!</span>`);
    log(LogCategory.Game, `frontier: ${st.spec.name} hit by ${kind}${from ? ` from ${from.name}` : ""} at ${where} (${T.x},${T.y},${T.z})`);
    if (kind === "laser") explosion(T, 0, 0, 2, 0, false, false, 1);
    else if (kind === "slug") explosion(T, 0, 1, 2, 0, false, false, 0);
    else if (kind === "breacher") explosion(T, 1, 2, 4, 2, false, false, 1);
    else if (kind === "missile") explosion(T, 0, 2, 4, 2, false, false, 3);
    else if (kind === "ion") empulse(T, 3, 7);
    else if (kind === "rock") explosion(T, 0, 1, 2, 0, false, false, 0);
    else for (const L of world.mobsInView(T, 2)) if (L instanceof Living) L.adjustFireLoss(2);
  }
  // The frame rings with it: something aboard may let go
  if (kind !== "heat" && prob(28 * through)) {
    const all = [...machinesOf(st, Reactor), ...machinesOf(st, ShieldGenerator), ...machinesOf(st, SensorArray), ...gunsOf(st)].filter((m) => m.objIntegrity > 1);
    if (all.length) {
      const m = pick(all);
      doSparks(4, false, m);
      m.takeDamage(rand(50, 130), "brute", null);
    }
  }
  if (st.hull <= 0 && !st.crippled) cripple(st, from);
}

function cripple(st: ShipState, from: Shooter | null) {
  st.crippled = true;
  world.events.emit("shipCrippled", st.faction);
  raiseShields(st, false);
  for (const M of aboard(st)) M.client?.playSoundLocal({ file: "sound/vm/space/hull_groan", volume: 80 });
  tellShip(st, "<b style='color:#ff6060;font-size:120%'>The frame has gone. Guns out, reactor at half. Brace her with metal at the engineering station.</b>");
  note(st, "Frame broken: crippled.", true);
  if (from?.faction && from.faction !== st.faction && world.time >= st.paidUntil) {
    st.paidUntil = world.time + 9000;
    deedHooks.did(from.faction, "crippled");
    addInfluence(from.faction, st.spec.flagship ? 30 : 15, "battles", `${from.name} crippled ${st.spec.name}.`);
    tellReach("Word on the open channel", `<b style='color:${FACTIONS[st.faction].color}'>${e(st.spec.name)}</b> has been crippled by <b>${e(from.name)}</b>.`, "sound/vm/space/hail_in.ogg");
  }
}

/** The Reach's own traffic has no rooms: only a number, and what is left when it runs out */
export const drifterHooks = { broken: (_D: Drifter, _by: Shooter) => {} };
export function hitDrifter(D: Drifter, kind: ShotKind, from: Shooter, shooter: ShipState | null) {
  if (D.kind === "wreck" || D.kind === "signal" || !drifters.has(D.id)) return;
  const shot = SHOTS[kind];
  let through = 1;
  if (D.shields > 0) {
    const took = Math.min(D.shields, shot.shields);
    D.shields -= took;
    through = 1 - took / shot.shields;
  }
  const dealt = shot.hull * through * (knows(from.faction, "points") ? 1.2 : 1) * (kind === "laser" ? (from.lance ?? 1) : 1) * (kind === "ion" ? 1 : 1.5);
  D.hull = Math.max(0, D.hull - dealt);
  if (from.faction) D.hurtBy.set(from.faction, (D.hurtBy.get(from.faction) ?? 0) + dealt + (1 - through) * 4);
  if (shooter) {
    note(shooter, D.hull <= 0 ? `${D.name} is broken.` : through < 1 && through <= 0 ? `Hit ${D.name}: her shields took it.` : `Hit ${D.name}: hull at ${Math.round((D.hull / D.maxHull) * 100)}%.`);
    D.prey = shooter.spec.id;
  }
  if (D.hull <= 0) drifterHooks.broken(D, from);
}

// ---- what the space between does ----
hazardHooks.suffer = (st, kind) => {
  const part = speedOf(st.S) / (maxSpeed(st.S) || 1);
  if (kind === "belt") {
    // Dead slow is safe; flat out is a rock every few seconds
    if (part > 0.5 && prob((part - 0.4) * 22)) hitShip(st, "rock", null);
  } else if (kind === "storm") {
    if (st.shieldsUp) st.shields = Math.max(0, st.shields - 2.5);
    st.shieldsRest = world.time + 30;
    if (prob(4)) {
      const T = impactTurf(st, null, 2);
      if (T) empulse(T, 1, 4);
      shakeShip(st, 0.5, 400);
      note(st, "Discharge along the hull.", true);
    }
  } else if (kind === "heat") {
    if (prob(30)) hitShip(st, "heat", null);
  }
};

// ---- sprites of it ----
defineType("/obj/effect/temp_visual/shield_ripple", "/obj/effect/temp_visual", { icon: SHIP_PARTS, iconState: "shield_ripple", duration: 8, randomdir: false, layer: 5.1 });
defineType("/obj/effect/temp_visual/hull_spark", "/obj/effect/temp_visual", { icon: SHIP_PARTS, iconState: "hull_spark", duration: 8, randomdir: false, layer: 5.1 });

// ---- boarding pods ----
/** How long the crew take to winch the next pod into the tube, in deciseconds */
const POD_REFIT = 3000;
export const POD_RANGE = 1.6;
const POD_SEATS = 4;
export class PodTube extends ShipMachine {
  override type = POD_TUBE;
  /** world.time the next pod is ready */
  readyAt = 0;
  get ready() {
    return !this.wrecked && world.time >= this.readyAt;
  }
  riders(): Living[] {
    return this.contents.filter((a): a is Living => a instanceof Living);
  }
  override updateIcon() {
    this.iconState = this.readyAt > world.time ? "pod_tube_gone" : "pod_tube";
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.readyAt > world.time) out.push(`The tube is empty. The next pod is ${Math.ceil((this.readyAt - world.time) / 10)} seconds off.`);
    else out.push(`${this.riders().length} of its ${POD_SEATS} straps are taken. <span class='notice'>Click it to climb in; walk to climb out. The tactical station launches it.</span>`);
    return out;
  }
  override attackHand(user: Mob): boolean {
    if (user instanceof Living && user.loc !== this) void this.climbIn(user, user);
    return true;
  }
  override mouseDrop(dropped: import("../../engine/atom").Atom, user: Mob): boolean {
    if (!(dropped instanceof Living) || !dropped.adjacent(this) || !user.adjacent(this)) return false;
    void this.climbIn(dropped, user);
    return true;
  }
  private async climbIn(who: Living, user: Mob) {
    if (!this.ready) return void user.toChat("<span class='warning'>There is no pod in the tube.</span>");
    if (this.riders().length >= POD_SEATS) return void user.toChat("<span class='warning'>All four straps are taken.</span>");
    if (!(await user.doAfter(15, this)) || !this.ready || this.riders().length >= POD_SEATS || !who.adjacent(this)) return;
    who.forceMove(this);
    this.playSound("sound/machines/hiss.ogg", 40, true);
    who.toChat("<span class='notice'>You strap yourself into the pod. It smells of new rubber and old fear. Walk to get out again.</span>");
    const st = this.ship();
    if (st) note(st, `Pod: ${this.riders().length} strapped in.`);
  }
  relaymove(user: Mob) {
    user.forceMove(this.getTurf());
    this.playSound("sound/machines/hiss.ogg", 40, true);
  }
  containerResist(user: Living) {
    this.relaymove(user);
  }

  /** Away: the riders are gone from here and come down there a few seconds later */
  launch(place: () => Turf | null, landed: (T: Turf) => void) {
    const riders = this.contents.filter((a): a is Movable => !!a && a instanceof Living);
    const wait = POD_REFIT * (this.ship()?.tune.pods ?? 1);
    this.readyAt = world.time + wait;
    this.updateIcon();
    this.addTimer(() => this.updateIcon(), wait + 1);
    this.playSound("sound/vm/space/pod_launch.ogg", 90, false, 14);
    for (const R of riders) (R as Living).toChat("<span class='userdanger'>The clamps let go, and your stomach stays behind.</span>");
    this.addTimer(() => {
      const T = place();
      if (!T) {
        for (const R of riders) if (R.loc === this) R.forceMove(this.getTurf());
        return;
      }
      T.playSound("sound/vm/space/pod_impact.ogg", 95, false, 14);
      const pod = world.spawn("/obj/structure/spent_pod", T);
      void pod;
      for (const L of [...T.contents]) if (L instanceof Living && !riders.includes(L)) {
        L.adjustBruteLoss(15);
        L.knockdown(40);
      }
      // Whoever climbed out while the clamps were letting go stays behind
      for (const R of riders) if (!R.destroyed && R.loc === this) {
        R.forceMove(T);
        (R as Living).client?.sendFx({ kind: "shake", duration: 800, strength: 1.5 });
      }
      landed(T);
    }, 50);
  }
}
registerType(POD_TUBE, PodTube);
defineType("/obj/structure/spent_pod", "/obj/structure", { name: "spent boarding pod", desc: "The front half of a boarding pod, peeled open. It has done what it was for.", icon: SHIP_PARTS, iconState: "supply_drop_open", anchored: true, density: false, layer: 2.9, maxIntegrity: 80 });

export const podsOf = (st: ShipState): PodTube[] => machinesOf(st, PodTube);
const standable = (T: Turf) => !T.density && T.isType("/turf/open/floor") && !T.isType("/turf/open/floor/plating/airless") && !T.isBlocked();

/** At the ship tactical has picked out: through her side, once her shields are thin enough to let it by */
export function boardTarget(st: ShipState, tube: PodTube, user: Mob): string | null {
  const C = contactById(st.target);
  if (!C || !sees(st, C)) return "No target.";
  if (!tube.ready) return "There is no pod in that tube.";
  if (!tube.riders().length) return "Nobody is in the pod.";
  if (!inSpace(st.S)) return "Not while we are docked.";
  if (!C.ship) return "There is nowhere aboard her to stand. Pods want a proper ship.";
  if (C.faction === st.faction) return "That is one of ours. Dock with her.";
  if (allied(st.faction, C.faction)) return "We have an accord with her people. Break it first, at a chart table.";
  if (!inSpace(C.ship.S)) return "She isn't in space.";
  if (underTruce(st.S) || underTruce(C)) return "We are under Candlewick's lamp. Harbour law.";
  if (distance(st.S, C) > POD_RANGE) return `Too far: pods reach ${POD_RANGE} sectors.`;
  if (C.ship.shieldsUp && C.ship.shields > C.ship.spec.shields * 0.4) return "Her shields would crack it like an egg. Bring them under forty percent first.";
  const T = C.ship;
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} launched a boarding pod from ${st.spec.name} at ${T.spec.name} with ${tube.riders().map((r) => r.name).join(", ")}`);
  tube.launch(() => breachSpot(T, st.S), (at) => boarded(T, at, st.spec.name));
  note(st, `Boarding pod away for ${T.spec.name}.`);
  return null;
}
/** A deck near the hull on the side the pod comes from */
export function breachSpot(st: ShipState, from: { x: number; y: number } | null): Turf | null {
  for (let i = 0; i < 40; i++) {
    const T = impactTurf(st, from, rand(1, 4));
    if (T && standable(T)) return T;
  }
  const all = st.S.shuttle.turfs().filter(standable);
  return all.length ? pick(all) : null;
}
export const boardingHooks = { boarded: (_st: ShipState, _at: Turf) => {} };
export function boarded(st: ShipState, at: Turf, by: string) {
  boardingHooks.boarded(st, at);
  redAlert(st, true);
  shakeShip(st, 1.5, 700);
  note(st, `Boarders from ${by} at ${at.area.name}!`, true);
  tellShip(st, `<b style='color:#ff6060'>Boarders! ${e(at.area.name)}!</b>`);
}
/** Down onto the world she is over: near one of its survey markers, or anywhere under its sky */
/** A lit beacon of a faction's to come down on (works.ts) */
export const surfaceHooks = { beacon: (_f: FactionId, _levels: number[], _near: Turf | null): Turf | null => null };
export function dropToSurface(st: ShipState, tube: PodTube, near: Turf | null, user: Mob): string | null {
  const s = sectorAt(st.S.x, st.S.y);
  if (!tube.ready) return "There is no pod in that tube.";
  if (!tube.riders().length) return "Nobody is in the pod.";
  if (!inSpace(st.S) || !s || s.kind !== "planet") return "We have to be over a world.";
  if (Math.hypot(st.S.x - s.x, st.S.y - s.y) > 0.6) return `Come closer to ${s.name}.`;
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} dropped a pod from ${st.spec.name} on ${s.name}`);
  tube.launch(() => surfaceHooks.beacon(st.faction, s.levels, near) ?? surfaceSpot(s.levels, near), (at) => {
    tellShip(st, `The pod is down on ${e(s.name)}, ${e(at.area.name)}.`);
  });
  note(st, `Pod away for the surface of ${s.name}.`);
  return null;
}
const ground = (T: Turf | null): T is Turf => !!T && !T.density && !T.isType("/turf/open/lava") && !T.isType("/turf/open/water") && !T.isType("/turf/open/chasm") && !T.isType("/turf/open/space") && T.isType("/turf/open") && T.area.outdoors && !T.isBlocked();
export function surfaceSpot(levels: number[], near: Turf | null): Turf | null {
  for (let i = 0; i < 400; i++) {
    const r = near ? 3 + Math.floor(i / 40) : 0;
    const T = near ? world.turfAt(near.x + rand(-r, r), near.y + rand(-r, r), near.z) : world.turfAt(rand(12, 240), rand(12, 240), pick(levels));
    if (ground(T)) return T;
  }
  return null;
}
export { CARGO_PAD, stateAboard };
