// What makes a frontier ship go (a departure, docs/2026-12-21-frontier.md): her reactor, and the four things its power
// is shared between. Engines are how fast she flies, shields how much she can shrug off, guns how soon they fire again
// and sensors how far she sees. The reactor also feeds the wiring under it, so when it goes the lights go too.
//
// All of it is machines in real rooms. A hit that gets past the shields can wreck one, a wrecked one gives nothing,
// and anybody with cable and a welder can put it back. The consoles that work them are in consoles.ts, the guns in
// combat.ts.
import { ChatType, type Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Intent, type Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import { defineType, initial } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { BROKEN, Machinery, NOPOWER } from "../machinery/machinery";
import { CableCoil, PowerMachine } from "../power/power";
import { LoopingSound } from "../looping_sound";
import { doSparks } from "../effects/effects";
import { radiationPulse } from "../radiation";
import { containingShuttle } from "../shuttle/shuttle";
import { canApproach, currentSector, inSpace, overmapHooks, ships, shipOf, speedOf, maxSpeed, type OvermapShip } from "../overmap/overmap";
import { openUI, type UIHost } from "../ui";
import { prob } from "../util";
import { access } from "./access";
import { FACTIONS, SHIP_SPECS, type FactionId, type ShipSpec } from "./factions";
import { knows } from "./knowledge";
import { HAZARD_INFO, hazardAt, inNebula, type HazardKind } from "./hazards";
import { REACTOR, SENSOR_ARRAY, SHIELD_GENERATOR, SHIP_CONSOLE, SHIP_MACHINE } from "./parts";

// ---- a ship's state ----
export const SYSTEMS = ["engines", "shields", "guns", "sensors"] as const;
export type SystemId = (typeof SYSTEMS)[number];
/** The most power one system takes */
export const MAX_POWER = 5;
/** What each comes to at a level of power from none to MAX_POWER */
const CURVE: Record<SystemId, number[]> = {
  engines: [0.3, 0.6, 0.85, 1, 1.15, 1.3],
  shields: [0, 0.45, 0.75, 1, 1.2, 1.4],
  guns: [0, 0.6, 1, 1.3, 1.6, 1.9],
  sensors: [0.3, 0.7, 1, 1.25, 1.5, 1.7],
};

export interface ShipState {
  S: OvermapShip;
  spec: ShipSpec;
  faction: FactionId;
  /** Units of the reactor's power each system is given */
  power: Record<SystemId, number>;
  shieldsUp: boolean;
  shields: number;
  hull: number;
  /** Beaten to nothing: a quarter of her power and no guns until the frame is braced */
  crippled: boolean;
  /** Red alert */
  alert: boolean;
  /** Running silent: shields down, guns cold, half speed, and hard to see */
  silent: boolean;
  /** What tactical has picked out, by contact id */
  target: string | null;
  /** What it said last, newest last */
  log: { at: number; text: string; bad: boolean }[];
  /** What she is flying through, so that it's only said once */
  hazard: HazardKind | null;
  /** world.time the shields start to come back, after a hit */
  shieldsRest: number;
  /** world.time until which everyone can see her: a loud thing she did */
  loudUntil: number;
  /** Which faction last put a hole in her, and when: whoever cripples her is paid once */
  lastHitBy: FactionId | null;
  paidUntil: number;
  /** world.time until which there is nothing in her strongbox to take (consoles.ts) */
  robbedUntil: number;
  /** What Candlewick's yard has done to her (refits.ts), and what it changed that isn't on her spec sheet */
  refits: Set<string>;
  tune: { engines: number; guns: number; pods: number; finds: number; lance: number; prices: number };
}
export const states = new Map<string, ShipState>();

export const stateOf = (S: OvermapShip | null | undefined): ShipState | null => (S ? (states.get(S.shuttle.id) ?? null) : null);
/** The ship a machine or a person is aboard */
const fitted = new WeakMap<Atom, string>();
export function stateAboard(A: Atom): ShipState | null {
  const id = fitted.get(A);
  if (id) return states.get(id) ?? null;
  const st = stateOf(shipOf(containingShuttle(A)));
  // Machines stay with the ship they are in; people come and go
  if (st && A.isType("/obj/machinery")) fitted.set(A, st.spec.id);
  return st;
}
export const shipsOfFaction = (id: FactionId) => [...states.values()].filter((st) => st.faction === id);

/** What a faction's ship comes with: her state, and the numbers on her consoles' locks */
export function fitShip(S: OvermapShip, spec: ShipSpec): ShipState {
  const cutter = !spec.flagship;
  const st: ShipState = {
    // Her own copy of the sheet: the yard may write on it
    S, spec: { ...spec }, faction: spec.faction,
    power: cutter ? { engines: 2, shields: 2, guns: 1, sensors: 1 } : { engines: 3, shields: 3, guns: 2, sensors: 2 },
    shieldsUp: false, shields: spec.shields, hull: spec.integrity, crippled: false, alert: false, silent: false, target: null, log: [], hazard: null,
    shieldsRest: 0, loudUntil: 0, lastHitBy: null, paidUntil: 0, robbedUntil: 0,
    refits: new Set(), tune: { engines: spec.pace ?? 1, guns: 1, pods: 1, finds: 1, lance: 1, prices: 1 },
  };
  states.set(spec.id, st);
  for (const T of S.shuttle.turfs()) {
    for (const A of T.contents) {
      if (!A.isType(SHIP_MACHINE) && !A.isType(SHIP_CONSOLE)) continue;
      fitted.set(A, spec.id);
      // A ship answers to her own crew: anyone else needs one of their cards
      if (A.isType(SHIP_CONSOLE)) (A as Obj).reqOneAccess ??= [access(spec.faction, "crew")];
    }
  }
  stateHooks.fitted(st);
  return st;
}

/** What else is seen to when a ship is fitted out (webs.ts) */
export const stateHooks = { fitted: (_st: ShipState): void => {} };
/** Her machines of a kind, broken ones too */
export function machinesOf<M extends Machinery>(st: ShipState, kind: new (...args: never[]) => M): M[] {
  const out: M[] = [];
  for (const m of world.instancesOf(kind as never) as Iterable<M>) if (!m.destroyed && stateAboard(m) === st) out.push(m);
  return out;
}

export function note(st: ShipState, text: string, bad = false) {
  st.log.push({ at: world.time, text, bad });
  if (st.log.length > 14) st.log.shift();
}

/** Everyone aboard, awake or not */
export const aboard = (st: ShipState): Mob[] => st.S.shuttle.mobsOnBoard();
/** A line to everyone aboard over the ship's speakers, and a sound with it */
export function tellShip(st: ShipState, html: string, sound: string | null = null, volume = 50) {
  for (const M of aboard(st)) {
    M.toChat(`<span style='color:${FACTIONS[st.faction].color}'><b>[${e(st.spec.name)}]</b></span> ${html}`, ChatType.Radio);
    if (sound) M.client?.playSoundLocal({ file: sound.replace(/\.ogg$/, ""), volume });
  }
}
export function shakeShip(st: ShipState, strength: number, ms: number) {
  for (const M of aboard(st)) M.client?.sendFx({ kind: "shake", duration: ms, strength });
}

/** Lying in Candlewick's harbour: in dock, or stopped in the roads for one too big to come in */
export const inHarbour = (st: ShipState): boolean => currentSector(st.S)?.id === "candlewick" && (inSpace(st.S) ? !!st.spec.world && canApproach(st.S) : true);
/** A faction's cutter: not her flagship, nor a lander out of the flagship's hangar */
export const cutterOf = (f: FactionId): ShipState | null => shipsOfFaction(f).find((o) => !o.spec.flagship && !o.spec.carrier) ?? null;
/** Where she is kept when she isn't wanted */
export const homeOf = (st: ShipState): { sector: string; dock: string } => (st.spec.carrier ? { sector: st.spec.carrier, dock: hangarOf(st.spec) } : { sector: "candlewick", dock: `berth_${st.faction}` });
/** A lander's hangar, by her turn among the landers of her carrier */
export const hangarOf = (spec: ShipSpec) => `dandelion_hangar_${SHIP_SPECS.filter((S) => S.carrier === spec.carrier).findIndex((S) => S.id === spec.id) + 1}`;

// ---- power ----
/** How sound a machine is, from wrecked to whole */
const condition = (m: Machinery | undefined) => (!m ? 0 : m.stat & BROKEN ? 0 : Math.min(1, 0.4 + 0.6 * (m.objIntegrity / m.maxIntegrity)));
const best = (list: Machinery[]) => list.reduce((n, m) => Math.max(n, condition(m)), 0);

/** What tending the reactor comes to (plant.ts), and what a fault takes off a system (faults.ts) */
export const plantHooks = {
  units: (st: ShipState, sound: number): number => (sound ? Math.max(2, Math.round(st.spec.power * sound)) : 2),
  /** The part of its watts that reaches the wiring */
  watts: (_st: ShipState): number => 1,
  /** Whether there is a light in it */
  icon: (_st: ShipState): boolean => true,
  use: (_R: Reactor, _item: Item, _user: Mob): Promise<boolean> | null => null,
  lines: (_st: ShipState): string[] => [],
  window: (_st: ShipState): object => ({}),
  act: async (_R: Reactor, _st: ShipState, _user: Mob, _action: string, _p: Record<string, unknown>): Promise<string | null | undefined> => undefined,
  /** What is left of a system with its faults, and how many units the shorts are eating */
  trim: (_st: ShipState, _id: SystemId): number => 1,
  shorts: (_st: ShipState): number => 0,
  /** A hit got through to her */
  jolt: (_st: ShipState): void => {},
};
/** Units of power she has to share out now */
export function output(st: ShipState): number {
  const full = Math.max(0, plantHooks.units(st, best(machinesOf(st, Reactor))) - plantHooks.shorts(st));
  return st.crippled ? Math.min(full, Math.max(2, Math.floor(full / 2))) : full;
}
/** The units a system really gets: with less power than was asked for, everyone goes short alike */
export function supplied(st: ShipState, id: SystemId): number {
  const asked = SYSTEMS.reduce((n, s) => n + st.power[s], 0);
  const has = output(st);
  return asked <= has ? st.power[id] : (st.power[id] * has) / asked;
}
function level(st: ShipState, id: SystemId): number {
  const n = supplied(st, id);
  const lo = Math.floor(n);
  const curve = CURVE[id];
  return curve[lo] + ((curve[lo + 1] ?? curve[lo]) - curve[lo]) * (n - lo);
}
/** How well a system does, with 1 as it should: its power and the state of its machine */
export function effect(st: ShipState, id: SystemId): number {
  const trim = plantHooks.trim(st, id);
  if (id === "shields") return trim * level(st, id) * best(machinesOf(st, ShieldGenerator));
  if (id === "sensors") {
    // A cutter's dish is part of her console, and there is nothing else to break
    const arrays = machinesOf(st, SensorArray);
    return trim * level(st, id) * (arrays.length || st.spec.flagship ? Math.max(0.25, best(arrays)) : 1);
  }
  return trim * level(st, id);
}
export const maxShields = (st: ShipState) => Math.round(st.spec.shields * effect(st, "shields"));

/** Gives a system more or less. More than she makes is refused */
export function setPower(st: ShipState, id: SystemId, units: number): boolean {
  if (!Number.isFinite(units)) return false;
  const n = Math.max(0, Math.min(MAX_POWER, Math.round(units)));
  const others = SYSTEMS.filter((s) => s !== id).reduce((sum, s) => sum + st.power[s], 0);
  if (n > st.power[id] && others + n > output(st)) return false;
  st.power[id] = n;
  return true;
}

export function raiseShields(st: ShipState, up: boolean): string | null {
  if (up === st.shieldsUp) return null;
  if (up) {
    if (!inSpace(st.S)) return "Shields can't be raised in dock.";
    if (st.silent) return "Shields would give us away. Stop running silent first.";
    if (!maxShields(st)) return "The shield generator isn't answering.";
    st.shields = Math.min(st.shields, maxShields(st));
  }
  st.shieldsUp = up;
  for (const G of machinesOf(st, ShieldGenerator)) {
    G.playSound(up ? "sound/vm/space/shield_up.ogg" : "sound/vm/space/shield_down.ogg", 60, false, 6);
    G.updateIcon();
  }
  note(st, up ? "Shields up." : "Shields down.");
  return null;
}
export function runSilent(st: ShipState, on: boolean) {
  if (on === st.silent) return;
  if (on) raiseShields(st, false);
  st.silent = on;
  note(st, on ? "Running silent: lights low, guns cold, half ahead." : "Running silent no longer.");
  tellShip(st, on ? "Running silent. Keep it down." : "Secure from silent running.", "sound/vm/space/power_shift.ogg", 40);
}
export function redAlert(st: ShipState, on: boolean) {
  if (on === st.alert) return;
  st.alert = on;
  note(st, on ? "Red alert." : "Stood down from red alert.", on);
  tellShip(st, on ? "<b style='color:#ff6060'>Red alert. All hands to your stations.</b>" : "Stand down from red alert.", on ? "sound/vm/space/red_alert.ogg" : "sound/vm/space/alert_clear.ogg", 55);
}

// ---- seeing and being seen ----
/** How far her sensors reach, in sectors */
export function sensorRange(st: ShipState): number {
  let r = st.spec.sensors * effect(st, "sensors") * (knows(st.faction, "chart") ? 1.2 : 1);
  const at = hazardAt(st.S.x, st.S.y);
  if (at === "storm") r *= 0.4;
  if (inNebula(st.S.x, st.S.y)) r *= 0.5;
  return Math.max(1, r);
}
/** How far off she is seen, as a part of the looker's range */
export function signature(st: ShipState): number {
  if (world.time < st.loudUntil) return 2;
  let n = st.spec.signature * (knows(st.faction, "quiet") ? 0.75 : 1);
  if (st.silent) n *= 0.4;
  if (inNebula(st.S.x, st.S.y)) n *= 0.4;
  if (st.shieldsUp) n *= 1.15;
  return n;
}

// ---- a second aboard ----
/** Once a second for each ship: shields, what she is flying through, and whatever that does to her */
export function tickShips() {
  for (const [id, st] of [...states]) {
    if (ships.get(id) !== st.S) {
      states.delete(id);
      continue;
    }
    const flying = inSpace(st.S);
    if (!flying && st.shieldsUp) raiseShields(st, false);
    const max = maxShields(st);
    if (st.shieldsUp && !max) {
      raiseShields(st, false);
      note(st, "Shields lost: the generator has failed.", true);
    }
    if (st.shields > max) st.shields = Math.max(max, st.shields - 4);
    else if (world.time >= st.shieldsRest && st.shields < max) st.shields = Math.min(max, st.shields + max * (st.shieldsUp ? 0.012 : 0.03) * (knows(st.faction, "screens") ? 1.5 : 1));
    if (st.silent && flying && speedOf(st.S) > maxSpeed(st.S) * 0.55) {
      // She coasted into it too fast: slowed to what silence allows
      const k = (maxSpeed(st.S) * 0.55) / speedOf(st.S);
      st.S.vx *= k;
      st.S.vy *= k;
    }
    const at = flying ? hazardAt(st.S.x, st.S.y) : null;
    if (at !== st.hazard) {
      st.hazard = at;
      if (at) {
        note(st, HAZARD_INFO[at].warning, true);
        overmapHooks.announce(st.S, HAZARD_INFO[at].warning, "sound/vm/space/sensor_contact.ogg");
      }
    }
    if (at) hazardHooks.suffer(st, at);
    if (st.crippled && st.hull >= st.spec.integrity * 0.3) {
      st.crippled = false;
      tellShip(st, "The frame is braced. The reactor is back to full output.", "sound/vm/space/alert_clear.ogg");
    }
  }
}
/** What a hazard does to a ship in it, each second (combat.ts, which knows what a hit is) */
export const hazardHooks = { suffer: (_st: ShipState, _kind: HazardKind) => {} };

/** Power to the engines, silence and a broken frame all tell on her speed */
export function speedFactor(S: OvermapShip): number {
  const st = stateOf(S);
  if (!st) return 1;
  return effect(st, "engines") * st.tune.engines * (st.silent ? 0.5 : 1) * (st.crippled ? 0.6 : 1);
}

// ---- the machines ----
/** What every machine of a ship shares: it is wrecked, never destroyed, and is put back with cable and a welder */
export function shipMachineDamage(m: Machinery) {
  if (m.stat & BROKEN) return;
  m.stat |= BROKEN;
  m.objIntegrity = Math.max(1, m.objIntegrity);
  doSparks(5, false, m);
  m.playSound("sound/effects/glassbr3.ogg", 70, true);
  m.visibleMessage(`<span class='danger'>${e(m.name)} sparks and goes dead!</span>`);
  m.updateIcon();
  const st = stateAboard(m);
  if (st) {
    note(st, `${m.name[0].toUpperCase()}${m.name.slice(1)} out of action.`, true);
    tellShip(st, `<span class='danger'>${e(m.name[0].toUpperCase() + m.name.slice(1))} out of action!</span> It needs cable and a welder.`);
  }
}
export function repairLines(m: Machinery): string[] {
  const part = Math.round((m.objIntegrity / m.maxIntegrity) * 100);
  if (m.stat & BROKEN) return ["<span class='warning'>It is wrecked. Run <b>5 lengths of cable</b> through it, then <b>weld</b> it.</span>"];
  return part < 100 ? [`<span class='notice'>It is at ${part}% and could be <b>welded</b> back into shape.</span>`] : [];
}
/** Cable into a wrecked one, then a welder. Null when the item has nothing to do with it */
export function mend(m: Machinery, item: Item, user: Mob): Promise<boolean> | null {
  if (item instanceof CableCoil && m.stat & BROKEN) {
    return (async () => {
      if (item.amount < 5) return user.toChat("<span class='warning'>It wants five lengths of cable.</span>"), true;
      user.visibleMessage(`<span class='notice'>${e(user.name)} starts rewiring ${e(m.name)}.</span>`, `<span class='notice'>You start rewiring ${e(m.name)}...</span>`);
      m.playSound("sound/items/deconstruct.ogg", 50, true);
      if (!(await user.doAfter(50, m)) || !(m.stat & BROKEN) || !item.use(5)) return true;
      m.stat &= ~BROKEN;
      m.objIntegrity = Math.max(m.objIntegrity, m.maxIntegrity * 0.4);
      m.updateIcon();
      user.visibleMessage(`<span class='notice'>${e(m.name)} hums back to life.</span>`);
      const st = stateAboard(m);
      if (st) note(st, `${m.name[0].toUpperCase()}${m.name.slice(1)} answering again.`);
      return true;
    })();
  }
  if (item.toolBehaviour === "welder" && user.intent !== Intent.Harm) {
    return (async () => {
      if (m.stat & BROKEN) return user.toChat("<span class='warning'>Its wiring is burnt out: run cable through it first.</span>"), true;
      if (m.objIntegrity >= m.maxIntegrity) return user.toChat(`<span class='notice'>${e(m.name)} doesn't need mending.</span>`), true;
      while (m.objIntegrity < m.maxIntegrity) {
        if (!(await item.useTool(m, user, 25, 50, 1))) break;
        m.objIntegrity = Math.min(m.maxIntegrity, m.objIntegrity + m.maxIntegrity * 0.2);
        m.updateIcon();
      }
      if (m.objIntegrity >= m.maxIntegrity) user.toChat(`<span class='notice'>${e(m.name)} is as good as it was.</span>`);
      return true;
    })();
  }
  return null;
}

export class ShipMachine extends Machinery {
  override type = SHIP_MACHINE;
  override initialize() {
    super.initialize();
    this.integrityFailure = this.maxIntegrity * 0.25;
  }
  ship(): ShipState | null {
    return stateAboard(this);
  }
  get wrecked() {
    return !!(this.stat & BROKEN);
  }
  override objBreak() {
    shipMachineDamage(this);
  }
  /** Never past a wreck: somebody has to be able to mend it */
  override objDestruction() {
    this.objIntegrity = 1;
    shipMachineDamage(this);
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), ...repairLines(this)];
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    return mend(this, item, user) ?? super.attackBy(item, user, params);
  }
  /** Its picture: `<base>_broken` wrecked, `<base>_off` idle */
  protected base() {
    return String(initial(this.type, "iconState") ?? "");
  }
}
registerType(SHIP_MACHINE, ShipMachine);

defineType("/datum/looping_sound/ship_reactor", "/datum/looping_sound", { midSounds: "sound/vm/space/reactor_hum.ogg", midLength: 60, volume: 22 });

/** The reactor: units for the four systems, and watts for the wiring under it */
export class Reactor extends PowerMachine implements UIHost {
  override type = REACTOR;
  uiKind = "ship_reactor";
  uiSize: [number, number] = [620, 640];
  uiTitle() {
    return `${stateAboard(this)?.spec.name ?? "Ship"}: reactor`;
  }
  uiData(): unknown {
    const st = stateAboard(this);
    return st ? { name: this.name, broken: !!(this.stat & BROKEN), output: output(st), full: st.spec.power, ...plantHooks.window(st) } : { dead: true };
  }
  async uiAct(user: Mob, action: string, p: Record<string, unknown>) {
    const st = stateAboard(this);
    if (!st) return false;
    const said = await plantHooks.act(this, st, user, action, p);
    if (said === undefined) return false;
    if (said) user.toChat(`<span class='warning'>${e(said)}</span>`);
    return true;
  }
  override attackHand(user: Mob): boolean {
    return openUI(user, this);
  }
  private hum: LoopingSound | null = null;
  override initialize() {
    super.initialize();
    this.integrityFailure = this.maxIntegrity * 0.25;
    this.connectToNetwork();
    this.updateIcon();
    this.hum = new LoopingSound("/datum/looping_sound/ship_reactor", [this], true);
  }
  override destroy() {
    this.hum?.qdel();
    this.hum = null;
    super.destroy();
  }
  override shouldHaveNode() {
    return true;
  }
  override process() {
    if (!this.powernet) this.connectToNetwork();
    if (this.stat & BROKEN) {
      if (prob(8)) doSparks(3, false, this);
      radiationPulse(this, 90);
      return undefined;
    }
    // Enough for a big ship's lights, doors, air and every machine of hers at once
    const st = stateAboard(this);
    this.addAvail((st?.spec.world ? 900000 : 250000) * (0.4 + 0.6 * (this.objIntegrity / this.maxIntegrity)) * (st ? plantHooks.watts(st) : 1));
    if (this.objIntegrity < this.maxIntegrity * 0.5) radiationPulse(this, 40);
    return undefined;
  }
  override objBreak() {
    shipMachineDamage(this);
    this.lightRange = 0;
    this.hum?.stop();
  }
  override objDestruction() {
    this.objIntegrity = 1;
    this.objBreak();
  }
  override updateIcon() {
    const st = stateAboard(this);
    const out = !!st && !plantHooks.icon(st);
    this.lightRange = this.stat & BROKEN || out ? 0 : Number(initial(this.type, "lightRange") ?? 4);
    this.iconState = this.stat & BROKEN ? "reactor_broken" : out ? "reactor_off" : this.objIntegrity < this.maxIntegrity * 0.5 ? "reactor_low" : "reactor";
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const st = stateAboard(this);
    if (st) out.push(`Its plate says it makes <b>${output(st)}</b> of ${st.spec.power} units.`, ...plantHooks.lines(st));
    if (this.objIntegrity < this.maxIntegrity * 0.5) out.push("<span class='danger'>The cage is cracked, and the light coming out of it feels warm on your skin.</span>");
    return [...out, ...repairLines(this)];
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const fed = plantHooks.use(this, item, user);
    if (fed) return fed;
    // Cable mends it when it is wrecked; otherwise it is laid under it, as with any generator
    const r = mend(this, item, user);
    if (!r) return super.attackBy(item, user, params);
    return r.then((ok) => {
      if (!(this.stat & BROKEN)) {
        this.lightRange = Number(initial(this.type, "lightRange") ?? 4);
        this.hum?.start();
      }
      return ok;
    });
  }
}
registerType(REACTOR, Reactor);

export class ShieldGenerator extends ShipMachine {
  override type = SHIELD_GENERATOR;
  override updateIcon() {
    this.iconState = this.wrecked ? "shield_broken" : this.ship()?.shieldsUp ? "shield" : "shield_off";
    super.updateIcon();
  }
  override attackHand(user: Mob): boolean {
    const st = this.ship();
    if (st) user.toChat(`<span class='notice'>Its dial reads <b>${Math.round(st.shields)}</b> of ${maxShields(st)}. Shields are ${st.shieldsUp ? "up" : "down"}.</span>`);
    return true;
  }
}
registerType(SHIELD_GENERATOR, ShieldGenerator);

export class SensorArray extends ShipMachine {
  override type = SENSOR_ARRAY;
  override updateIcon() {
    this.iconState = this.wrecked ? "sensor_array_broken" : "sensor_array";
    super.updateIcon();
  }
}
registerType(SENSOR_ARRAY, SensorArray);

/** A console's own screen, by its iconState in the ship parts sheet: on the console, and over the dark */
export const partScreen = (icon: string, state: string): Overlay[] => [{ icon, state, layer: 0.2 }, { icon, state, layer: 0.2, plane: 16, alpha: 128 }];

/** Whether a console has power and works */
export const working = (m: Machinery) => !(m.stat & (NOPOWER | BROKEN));
