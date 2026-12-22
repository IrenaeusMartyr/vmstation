// What an engineer does all round (a departure, docs/2026-12-21-frontier.md). A flagship's reactor is a thing that is
// kept: it burns four fuel rods at a time, runs as hot as it is pushed, is cooled by a tank that has to be topped up,
// and drifts out of tune, so that somebody who watches it gets more out of it for less. A cutter's is a sealed unit
// that does none of this.
//
// Its throttle has four stops. Banked it hardly burns; opened right up it gives a third more than it was built to, and
// gets there by getting hot. Past a hundred the interlock drops the rods (a scram) and the ship is on her cells until
// it has cooled and been lit again. With the interlock pulled it doesn't stop, and it comes apart instead.
//
// Nobody can be stranded by it. The cells keep two units and the lights going for eight minutes; after that somebody
// can turn the crank, plasma can be fed to spent rods, and a ship with no power at all still has the engines' own.
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { initial } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { settings } from "../../config";
import { BROKEN } from "../machinery/machinery";
import { Stack } from "../items/items";
import { Living } from "../mobs/living";
import { Structure } from "../objects/structures";
import { inSpace } from "../overmap/overmap";
import { radiationPulse } from "../radiation";
import { pick, rand } from "../util";
import { membersOf } from "./factions";
import { knows } from "./knowledge";
import { frontierHooks } from "./round";
import { COOLANT_DRUM, COOLANT_TANK, FUEL_ROD, ROD_RACK, SHIP_PLANT } from "./parts";
import { Reactor, ShipMachine, aboard, machinesOf, note, plantHooks, stateAboard, states, tellShip, type ShipState } from "./systems";

export const THROTTLES = ["banked", "easy", "full", "over"] as const;
export type Throttle = (typeof THROTTLES)[number];
/** What each stop gives of the ship's rated units, how much heat it makes and how fast it burns, full being one */
const STOPS: Record<Throttle, { units: number; heat: number; burn: number }> = {
  banked: { units: 0.4, heat: 0.15, burn: 0.15 },
  easy: { units: 0.8, heat: 0.6, burn: 0.6 },
  full: { units: 1, heat: 1, burn: 1 },
  over: { units: 1.3, heat: 2.1, burn: 1.9 },
};
/** Seconds four rods last at full, tuned no better than it tunes itself */
const ROD_LIFE = 4200;
/** Seconds the cells last with the reactor out */
const CELL_LIFE = 480;
/** What the cells can be asked for at once: so many units, for so long, at this much of their charge */
export const BOOST = { units: 3, seconds: 30, cost: 50 };
/** The dials: how the field is fed, how tight it is and where it is in its swing. Each has a place it wants to be */
export const DIALS = ["feed", "field", "phase"] as const;
export const DIAL_TOP = 20;
/** At this much of perfect the reactor is singing, and gives a unit more */
export const IN_TUNE = 0.95;

export interface Plant {
  /** What is left of each rod, from 1 to 0, or null where there is none */
  rods: (number | null)[];
  throttle: Throttle;
  lit: boolean;
  heat: number;
  coolant: number;
  cells: number;
  interlock: boolean;
  dials: [number, number, number];
  wants: [number, number, number];
  driftAt: number;
  boostUntil: number;
  /** Warnings given and not yet taken back */
  said: Set<string>;
  /** For the report */
  tuned: number;
  seconds: number;
  scrams: number;
  mended: number;
}
const plants = new WeakMap<ShipState, Plant>();
/** A flagship's plant, made the first time somebody asks. A cutter has none */
export function plantOf(st: ShipState): Plant | null {
  if (!st.spec.flagship) return null;
  let P = plants.get(st);
  if (!P) {
    const w = () => rand(4, 16);
    const wants: Plant["wants"] = [w(), w(), w()];
    P = {
      rods: [1, 1, 1, 1], throttle: "full", lit: true, heat: 40, coolant: 100, cells: 100, interlock: true,
      dials: wants.map((n) => n + pick([-5, -4, 4, 5])) as Plant["dials"], wants, driftAt: 0, boostUntil: 0, said: new Set(), tuned: 0, seconds: 0, scrams: 0, mended: 0,
    };
    for (let i = 0; i < 3; i++) P.dials[i] = Math.max(0, Math.min(DIAL_TOP, P.dials[i]));
    plants.set(st, P);
  }
  return P;
}
/** How well tuned, from a half to one */
export const tune = (P: Plant) => Math.max(0.5, 1 - P.dials.reduce((n, d, i) => n + Math.abs(d - P.wants[i]), 0) * 0.02);
const burning = (P: Plant) => P.rods.filter((r) => r !== null && r > 0).length;
/** Somebody is there to keep it: a ship nobody is playing looks after herself */
export const kept = (st: ShipState) => settings.game.frontierUpkeep && membersOf(st.faction).length > 0;
/** In dock or on the ground nothing much is drawing on it, and it burns as if banked */
const drawn = (st: ShipState, P: Plant): Throttle => (inSpace(st.S) ? P.throttle : "banked");

/** Units it makes, before anybody shares them out; `sound` is how sound the machine is, from none to one */
function units(st: ShipState, sound: number): number {
  const P = plantOf(st);
  if (!P) return sound ? Math.max(2, Math.round(st.spec.power * sound)) : 2;
  const boost = world.time < P.boostUntil ? BOOST.units : 0;
  if (!sound || !P.lit || !burning(P)) return (P.cells > 0 ? 2 : 0) + boost;
  return Math.max(2, Math.round(st.spec.power * sound * STOPS[P.throttle].units * (burning(P) / 4))) + (tune(P) >= IN_TUNE ? 1 : 0) + boost;
}
/** What of its watts it puts in the wiring: all of them lit, a trickle off the cells, and nothing after that */
function watts(st: ShipState): number {
  const P = plantOf(st);
  if (!P) return 1;
  if (P.lit && burning(P)) return Math.max(0.5, burning(P) / 4);
  return P.cells > 0 ? 0.15 : 0;
}

function once(st: ShipState, P: Plant, key: string, when: boolean, over: boolean, text: string, sound: string | null = "sound/vm/space/plant_alarm.ogg") {
  if (over) P.said.delete(key);
  else if (when && !P.said.has(key)) {
    P.said.add(key);
    note(st, text, true);
    tellShip(st, `<span class='danger'>${text}</span>`, sound, 45);
  }
}
/** The rods drop and the fire goes out */
export function scram(st: ShipState, why: string) {
  const P = plantOf(st);
  if (!P || !P.lit) return;
  P.lit = false;
  P.scrams++;
  note(st, why, true);
  tellShip(st, `<b style='color:#ff6060'>${e(why)}</b> We are on the cells: about ${Math.round((P.cells / 100) * (CELL_LIFE / 60))} minutes.`, "sound/vm/space/scram.ogg", 60);
  for (const R of machinesOf(st, Reactor)) R.updateIcon();
}
/** What it wants before it will light, or null */
export function wontLight(st: ShipState, P: Plant): string | null {
  const R = machinesOf(st, Reactor)[0];
  if (!R || R.stat & BROKEN) return "It is wrecked. Cable, then a welder.";
  if (P.lit) return "It is lit.";
  if (!burning(P)) return "There is nothing in it to light. It wants a rod.";
  if (P.heat > 45) return `Too hot to light: it is at ${Math.round(P.heat)}, and wants to be under 45.`;
  if (P.cells < 8) return "The cells haven't the kick to light it. Turn the crank.";
  return null;
}
export function relight(st: ShipState): string | null {
  const P = plantOf(st);
  if (!P) return "A sealed unit lights itself.";
  const no = wontLight(st, P);
  if (no) return no;
  P.cells -= 8;
  P.lit = true;
  P.heat = Math.max(P.heat, 20);
  P.said.delete("dark");
  note(st, "Reactor lit.");
  tellShip(st, "Reactor lit. We have power.", "sound/vm/space/relight.ogg", 55);
  for (const R of machinesOf(st, Reactor)) R.updateIcon();
  return null;
}
/** The cells' whole charge at once, near enough: more to share out, for half a minute */
export function boost(st: ShipState): string | null {
  const P = plantOf(st);
  if (!P) return "She hasn't the cells for it.";
  if (world.time < P.boostUntil) return "The cells are already open.";
  if (P.cells < BOOST.cost) return `That takes ${BOOST.cost}% of the cells. There is ${Math.round(P.cells)}%.`;
  P.cells -= BOOST.cost;
  P.boostUntil = world.time + BOOST.seconds * 10;
  note(st, `Cells open: ${BOOST.units} more units for ${BOOST.seconds} seconds.`);
  tellShip(st, `Cells open: ${BOOST.units} more units for ${BOOST.seconds} seconds. Spend them.`, "sound/vm/space/power_shift.ogg", 50);
  return null;
}
/** Coolant over the side, and the heat with it */
export function flush(st: ShipState): string | null {
  const P = plantOf(st);
  if (!P) return undefined as never;
  if (P.coolant < 25) return "There isn't enough coolant left to throw away.";
  P.coolant -= 25;
  P.heat = Math.max(15, P.heat - 40);
  st.loudUntil = Math.max(st.loudUntil, world.time + 100);
  note(st, "Coolant flushed overboard. Everyone near will have seen that.");
  for (const T of machinesOf(st, CoolantTank)) T.playSound("sound/effects/spray2.ogg", 60, true);
  return null;
}
export function setThrottle(st: ShipState, to: string): string | null {
  const P = plantOf(st);
  if (!P) return "A sealed unit runs at the one speed.";
  if (!THROTTLES.includes(to as Throttle)) return undefined as never;
  if (P.throttle === to) return null;
  P.throttle = to as Throttle;
  note(st, `Reactor ${to === "banked" ? "banked" : to === "easy" ? "eased back" : to === "full" ? "at full" : "wide open"}.`, to === "over");
  if (to === "over") tellShip(st, "The reactor is wide open. Watch the heat.", "sound/vm/space/power_shift.ogg", 40);
  return null;
}
/** A knock puts it out of tune, and sometimes starts something (faults.ts) */
export function jolt(st: ShipState) {
  const P = plantOf(st);
  if (P) for (let i = 0; i < 2; i++) drift(P);
}
function drift(P: Plant) {
  const i = rand(0, 2);
  P.wants[i] = Math.max(2, Math.min(DIAL_TOP - 2, P.wants[i] + pick([-3, -2, 2, 3])));
}

const rodLife = (st: ShipState) => ROD_LIFE * (knows(st.faction, "rods") ? 1.5 : 1);
/** One second of a reactor's life */
export function tickPlant(st: ShipState) {
  const P = plantOf(st);
  if (!P) return;
  const R = machinesOf(st, Reactor)[0];
  if (P.lit && (!R || R.stat & BROKEN)) scram(st, "The reactor is wrecked.");
  if (!kept(st)) {
    // Whoever flies her for herself keeps it as it should be
    if (R && !(R.stat & BROKEN)) P.lit = true;
    P.cells = Math.min(100, P.cells + 0.2);
    return;
  }
  P.seconds++;
  const t = tune(P);
  P.tuned += t;
  P.driftAt ||= world.time + 3000;
  if (world.time >= P.driftAt) {
    drift(P);
    P.driftAt = world.time + rand(1800, 3600) / (P.throttle === "over" ? 2 : 1);
  }
  const at = STOPS[drawn(st, P)];
  if (P.lit && !burning(P)) scram(st, "The last rod is spent. The reactor is out.");
  if (P.lit) {
    // Out of tune it burns more for the same light
    const burn = (at.burn * (1.35 - 0.5 * t)) / rodLife(st);
    P.rods = P.rods.map((r) => (r === null ? null : Math.max(0, r - burn)));
    P.coolant = Math.max(0, P.coolant - 0.005 * at.heat - (P.heat > 80 ? 0.012 : 0));
    P.cells = Math.min(100, P.cells + 0.12);
  } else P.cells = Math.max(0, P.cells - 100 / CELL_LIFE);
  // Heat in, by the throttle and worse out of tune; heat out, by how much coolant is going round
  const tank = machinesOf(st, CoolantTank)[0];
  const flow = tank && tank.stat & BROKEN ? 0.12 : P.coolant / 100;
  const made = P.lit ? at.heat * (1.3 - 0.4 * t) * (knows(st.faction, "cooling") ? 0.75 : 1) : 0;
  P.heat = Math.max(15, Math.min(140, P.heat + made - 1.5 * Math.max(0.08, flow) * (P.heat / 65)));
  if (P.lit && P.heat >= 100) {
    if (P.interlock) scram(st, "Reactor scrammed: too hot.");
    else if (R) {
      R.takeDamage(R.maxIntegrity * 0.02, "burn", "energy");
      if (world.time % 40 < 10) radiationPulse(R, 160);
      once(st, P, "melt", true, false, "The interlock is out and the reactor is coming apart.");
    }
  }
  if (P.heat < 90) P.said.delete("melt");
  once(st, P, "hot", P.heat >= 80 && P.lit, P.heat < 65, `Reactor running hot: ${Math.round(P.heat)} of 100.`);
  once(st, P, "coolant", P.coolant < 35, P.coolant > 45, "Coolant low. The tank wants filling.");
  const left = P.rods.reduce<number>((n, r) => n + (r ?? 0), 0) / 4;
  once(st, P, "rods", left < 0.2, left > 0.3, `Fuel rods at ${Math.round(left * 100)}%. There should be more in the rack, and Candlewick sells them.`);
  once(st, P, "dark", !P.lit && P.cells <= 0, P.cells > 5, "The cells are flat. There is a crank on the side of the reactor.");
}

// ---- rods ----
const pct = (n: number) => `${Math.round(n * 100)}%`;
export class FuelRod extends Item {
  override type = FUEL_ROD;
  charge = 1;
  override initialize() {
    super.initialize();
    this.look();
  }
  look() {
    this.iconState = this.charge > 0.02 ? "fuel_rod" : "fuel_rod_spent";
    this.updateIcon();
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), this.charge > 0.02 ? `There is <b>${pct(this.charge)}</b> of it left to burn.` : "It is spent. A rod rack will press new plasma into it."];
  }
}
registerType(FUEL_ROD, FuelRod);

/** Plasma sheets to fill an empty rod */
export const SHEETS_A_ROD = 20;
export class RodRack extends Structure {
  override type = ROD_RACK;
  /** What each rod in it holds, the best last */
  held: number[] = [];
  override initialize() {
    super.initialize();
    this.held = new Array<number>(Number(initial(this.type, "rods") ?? 4)).fill(1);
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.held.map((c, i) => ({ icon: SHIP_PLANT, state: c > 0.02 ? "rack_rod" : "rack_rod_spent", px: (i % 4) * 6, py: i < 4 ? 0 : -13, layer: 0.05 }));
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    out.push(this.held.length ? `It holds ${this.held.length}: ${this.held.map(pct).join(", ")}.` : "It is empty.");
    return [...out, `The press along the bottom takes sheets of plasma, ${SHEETS_A_ROD} to a rod.`];
  }
  /** Takes out the fullest */
  take(): number | null {
    this.held.sort((a, b) => a - b);
    const c = this.held.pop() ?? null;
    this.updateIcon();
    return c;
  }
  put(c: number): boolean {
    if (this.held.length >= 8) return false;
    this.held.push(c);
    this.updateIcon();
    return true;
  }
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    const c = this.take();
    if (c === null) return user.toChat("<span class='warning'>The rack is empty.</span>"), true;
    const R = world.spawn<FuelRod>(FUEL_ROD, this.getTurf());
    R.charge = c;
    R.look();
    user.putInHands(R);
    this.playSound("sound/items/deconstruct.ogg", 40, true);
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item instanceof FuelRod) {
      if (!this.put(item.charge)) return user.toChat("<span class='warning'>The rack is full.</span>"), true;
      item.qdel();
      this.playSound("sound/items/ratchet.ogg", 40, true);
      return true;
    }
    if (item instanceof Stack && item.isType("/obj/item/stack/sheet/mineral/plasma")) return this.press(item, user);
    return super.attackBy(item, user, params);
  }
  private pressing = false;
  private async press(sheets: Stack, user: Mob): Promise<boolean> {
    if (this.pressing) return true;
    if (!this.held.some((c) => c < 0.99)) return user.toChat("<span class='notice'>Every rod in it is full. Put a spent one in.</span>"), true;
    this.pressing = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} feeds plasma into ${e(this.name)}'s press.</span>`, "<span class='notice'>You feed plasma into the press...</span>");
    while (!sheets.destroyed && (await user.doAfter(10, this))) {
      // The one nearest to full, so that a few sheets make one good rod and not eight poor ones
      const i = this.held.reduce((b, c, k) => (c < 0.99 && (b < 0 || c > this.held[b]) ? k : b), -1);
      if (i < 0 || !sheets.use(1)) break;
      this.held[i] = Math.min(1, this.held[i] + 1 / SHEETS_A_ROD);
      this.playSound("sound/items/ratchet.ogg", 25, true);
      this.updateIcon();
    }
    this.pressing = false;
    user.toChat(`<span class='notice'>It holds ${this.held.map(pct).join(", ")}.</span>`);
    return true;
  }
}
registerType(ROD_RACK, RodRack);

/** A rod into the emptiest place in the reactor, and whatever was there out into the hand */
export function loadRod(P: Plant, charge: number): number | null {
  let k = P.rods.findIndex((r) => r === null);
  if (k < 0) k = P.rods.reduce<number>((b, r, i) => ((r ?? 0) < (P.rods[b] ?? 0) ? i : b), 0);
  const was = P.rods[k];
  P.rods[k] = charge;
  return was;
}
async function swap(R: Reactor, st: ShipState, P: Plant, rod: FuelRod, user: Mob): Promise<boolean> {
  if (rod.charge <= 0.02) return user.toChat("<span class='warning'>That rod is spent.</span>"), true;
  const worst = P.rods.reduce<number>((n, r) => Math.min(n, r ?? 0), 1);
  if (worst >= rod.charge) return user.toChat("<span class='notice'>Every rod in there has more left in it than this one.</span>"), true;
  user.visibleMessage(`<span class='notice'>${e(user.name)} opens ${e(R.name)}'s breech and lowers a rod in.</span>`, "<span class='notice'>You open the breech and lower the rod in, at arm's length...</span>");
  if (P.lit) radiationPulse(R, 60);
  if (!(await user.doAfter(30, R)) || rod.destroyed || R.stat & BROKEN) return true;
  const was = loadRod(P, rod.charge);
  R.playSound("sound/vm/space/fuel_latch.ogg", 60, true);
  note(st, "Fresh rod in the reactor.");
  if (was === null) rod.qdel();
  else {
    rod.charge = was;
    rod.look();
    user.toChat(`<span class='notice'>The old one comes out with ${pct(was)} left in it.</span>`);
  }
  return true;
}

// ---- the tank ----
/** What a drum puts back, and what a hundred units of water, or a sheet of snow, will do at a pinch */
const DRUM = 50;
const WATER = 5;
export class CoolantTank extends ShipMachine {
  override type = COOLANT_TANK;
  override updateIcon() {
    const st = this.ship();
    const P = st && plantOf(st);
    this.iconState = this.wrecked ? "coolant_tank_broken" : P && P.coolant < 35 ? "coolant_tank_low" : "coolant_tank";
    super.updateIcon();
  }
  override process() {
    this.updateIcon();
    return undefined;
  }
  override examine(user: Mob): string[] {
    const st = this.ship();
    const P = st && plantOf(st);
    return [...super.examine(user), P ? `The glass reads <b>${Math.round(P.coolant)}%</b>. It takes coolant by the drum; water will do at a pinch, and snow is better than nothing.` : "It isn't joined to anything."];
  }
  override attackHand(user: Mob): boolean {
    for (const line of this.examine(user).slice(-1)) user.toChat(line);
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const st = this.ship();
    const P = st && plantOf(st);
    if (P && !this.wrecked) {
      const water = "/datum/reagent/water";
      const held = (item as Item & { reagents?: { amount(t: string): number; remove(t: string, n: number): number } | null }).reagents;
      const has = held?.amount(water) ?? 0;
      const drum = item.isType(COOLANT_DRUM);
      const snow = item instanceof Stack && item.isType("/obj/item/stack/sheet/mineral/snow");
      if (drum || snow || (has > 0 && item.isType("/obj/item/reagent_containers"))) {
        if (P.coolant >= 99) return user.toChat("<span class='notice'>The tank is full.</span>"), true;
        if (drum) {
          P.coolant = Math.min(100, P.coolant + DRUM);
          item.qdel();
        } else if (snow) {
          const n = Math.min((item as Stack).amount, Math.ceil(100 - P.coolant));
          (item as Stack).use(n);
          P.coolant = Math.min(100, P.coolant + n);
        } else {
          held!.remove(water, has);
          P.coolant = Math.min(100, P.coolant + (has / 100) * WATER);
        }
        this.playSound("sound/effects/refill.ogg", 50, true);
        user.toChat(`<span class='notice'>The glass rises to ${Math.round(P.coolant)}%.</span>`);
        this.updateIcon();
        return true;
      }
    }
    return super.attackBy(item, user, params);
  }
}
registerType(COOLANT_TANK, CoolantTank);

// ---- the reactor's own window ----
/** What both the reactor and the engineering station show of it */
export function plantData(st: ShipState) {
  const P = plantOf(st);
  if (!P) return null;
  const left = P.rods.reduce<number>((n, r) => n + (r ?? 0), 0);
  const burn = (STOPS[drawn(st, P)].burn * (1.35 - 0.5 * tune(P))) / rodLife(st);
  return {
    rods: P.rods.map((r) => (r === null ? null : +r.toFixed(2))), throttle: P.throttle, lit: P.lit, heat: Math.round(P.heat), coolant: Math.round(P.coolant), cells: Math.round(P.cells), interlock: P.interlock,
    tune: Math.round(tune(P) * 100), inTune: tune(P) >= IN_TUNE, boost: Math.max(0, Math.ceil((P.boostUntil - world.time) / 10)), boostCost: BOOST.cost,
    minutes: P.lit && left ? Math.round(left / 4 / burn / 60) : 0, idle: !inSpace(st.S), wont: P.lit ? null : wontLight(st, P),
  };
}
function windowData(st: ShipState) {
  const P = plantOf(st);
  return P ? { ...plantData(st), dials: P.dials, wants: P.wants, top: DIAL_TOP } : { sealed: true };
}
const cranking = new WeakSet<Mob>();
async function act(R: Reactor, st: ShipState, user: Mob, action: string, p: Record<string, unknown>): Promise<string | null | undefined> {
  const P = plantOf(st);
  if (!P) return undefined;
  switch (action) {
    case "dial": {
      const i = DIALS.indexOf(p.dial as never);
      const to = Number(p.to);
      if (i < 0 || !Number.isFinite(to)) return undefined;
      P.dials[i] = Math.max(0, Math.min(DIAL_TOP, Math.round(to)));
      if (tune(P) >= IN_TUNE) R.playSound("sound/vm/space/in_tune.ogg", 25);
      return null;
    }
    case "throttle":
      return setThrottle(st, String(p.to));
    case "scram":
      scram(st, `Reactor put out by ${user.name}.`);
      return null;
    case "light":
      if (wontLight(st, P)) return wontLight(st, P);
      if (!(await user.doAfter(40, R))) return null;
      return relight(st);
    case "flush":
      return flush(st);
    case "boost":
      return boost(st);
    case "interlock":
      P.interlock = !P.interlock;
      note(st, P.interlock ? "Interlock back in." : `Interlock pulled by ${user.name}.`, !P.interlock);
      if (!P.interlock) tellShip(st, "<span class='danger'>Somebody has pulled the reactor's interlock. It will not put itself out now.</span>", "sound/vm/space/plant_alarm.ogg", 40);
      return null;
    case "crank": {
      if (cranking.has(user)) return null;
      cranking.add(user);
      user.visibleMessage(`<span class='notice'>${e(user.name)} starts turning the crank on ${e(R.name)}.</span>`, "<span class='notice'>You put your back into the crank...</span>");
      while (P.cells < 100 && (await user.doAfter(30, R))) {
        P.cells = Math.min(100, P.cells + 4);
        R.playSound("sound/vm/space/crank.ogg", 45, true);
      }
      cranking.delete(user);
      return null;
    }
  }
  return undefined;
}

Object.assign(plantHooks, {
  units, watts, act,
  window: windowData,
  icon: (st: ShipState) => {
    const P = plantOf(st);
    return !P || (P.lit && burning(P) > 0);
  },
  use: (R: Reactor, item: Item, user: Mob) => {
    const st = stateAboard(R);
    const P = st && plantOf(st);
    return P && item instanceof FuelRod && !(R.stat & BROKEN) ? swap(R, st, P, item, user) : null;
  },
  lines: (st: ShipState) => {
    const P = plantOf(st);
    if (!P) return ["It is a sealed unit. There is nothing to do to it but leave it alone."];
    return [`${P.lit ? `It is lit, at ${Math.round(P.heat)} degrees of a hundred` : "It is <b>out</b>"}, with ${burning(P)} of 4 rods burning. Use an empty hand on it to tend it, or a fuel rod to change the worst of them.`];
  },
});
frontierHooks.report.push((f) => {
  const out: string[] = [];
  for (const st of states.values()) {
    const P = st.faction === f ? plants.get(st) : null;
    if (P && P.seconds > 600) out.push(`${e(st.spec.name)}'s reactor was kept ${Math.round((P.tuned / P.seconds) * 100)}% in tune${P.scrams ? `, and went out ${P.scrams} time${P.scrams === 1 ? "" : "s"}` : ""}. Faults mended: ${P.mended}.`);
  }
  return out;
});
export const hands = (st: ShipState) => aboard(st).filter((M) => M.client && !M.stat).length;
