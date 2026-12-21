// What moves a ship on the overmap (a departure, docs/2026-12-20-space.md), after Shiptest's fuelled thrusters
// (code/game/machinery/shuttle/shuttle_engine_types.dm, shuttle_heater.dm) and Baystation12's gas thrusters
// (code/modules/overmap/ships/engines/gas_thruster.dm): a propulsion engine burns plasma out of the engine heater
// beside it, and with no plasma it gives no thrust. Heaters that touch are one bank and share what they hold.
//
// The original's heaters stand behind the cabin's windows, out of reach, so every ship has a fuel port in the cabin
// beside each bank. It takes a plasma tank, sheets of solid plasma, or a canister wrenched onto it, and keeps only
// the plasma. Basic shuttles (arrivals, escape, cargo, the ferry, the pods) don't use any of this.
import { CARDINALS, NORTH, turnAround } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { SPACE_OBJECTS } from "./sprites";
import { PortablesConnector } from "../atmos/unary_devices";
import { Stack } from "../items/items";
import { Tank } from "../items/tanks";
import { EngineState, ShuttleEngine } from "../shuttle/engines";
import { containingShuttle, type Shuttle } from "../shuttle/shuttle";

/** The gas the thrusters burn */
export const FUEL = "plasma";
/** Moles of plasma one heater holds */
export const HEATER_CAPACITY = 600;
/** Moles a sheet of solid plasma gives: what it gives off when it burns (plasma/fire_act()) */
export const SHEET_FUEL = 10;
/** Moles one thruster burns in a second of full thrust */
export const BURN_FUEL = 2;
/** Moles one thruster burns lifting off a dock, and how many times that off a planet's ground */
export const LAUNCH_FUEL = 4;
export const PLANET_LAUNCH = 3;
/** Moles one thruster burns setting down */
export const DOCK_FUEL = 2;
/** Moles a fuel port draws from a canister each time the air ticks */
const PUMP_RATE = 40;

const HEATER = "/obj/structure/shuttle/engine/heater";
const PROPULSION = "/obj/structure/shuttle/engine/propulsion";
export const FUEL_PORT = "/obj/machinery/atmospherics/components/unary/portables_connector/fuel_port";

/** /obj/structure/shuttle/engine/heater: holds the plasma the thruster beside it burns */
export class EngineHeater extends ShuttleEngine {
  override type = HEATER;
  /** Moles of plasma in it */
  fuel = 0;
  capacity = HEATER_CAPACITY;

  get welded() {
    return this.state === EngineState.Welded && !this.destroyed;
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const bank = bankOf(this);
    out.push(`Its gauge reads ${gauge(bankFuel(bank), bankCapacity(bank))}${bank.length > 1 ? `, shared by ${bank.length} heaters` : ""}.`);
    return out;
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (refuel(bankOf(this), item, user, this)) return true;
    return super.attackBy(item, user, params);
  }
}
registerType(HEATER, EngineHeater);

/** /obj/structure/shuttle/engine/propulsion: thrust, for as long as its heater has plasma */
export class Thruster extends ShuttleEngine {
  override type = PROPULSION;

  get welded() {
    return this.state === EngineState.Welded && !this.destroyed;
  }

  /** set_heater(): the heater on a tile beside it */
  heater(): EngineHeater | null {
    const T = this.getTurf();
    if (!T) return null;
    for (const d of CARDINALS) {
      const H = T.getStep(d)?.contents.find((a): a is EngineHeater => a instanceof EngineHeater && a.welded);
      if (H) return H;
    }
    return null;
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const H = this.heater();
    if (!this.welded) out.push("It isn't welded down, and gives no thrust.");
    else if (!H) out.push("<span class='warning'>There is no engine heater beside it to feed it.</span>");
    else if (bankFuel(bankOf(H)) <= 0) out.push("<span class='warning'>Its heater is dry.</span>");
    else out.push("It is fed and ready to burn.");
    return out;
  }
}
registerType(PROPULSION, Thruster);

// ---- banks of heaters ----
/** The heaters that touch this one, and so share their plasma */
export function bankOf(H: EngineHeater): EngineHeater[] {
  const seen = new Set<EngineHeater>([H]);
  const queue = [H];
  while (queue.length) {
    const T = queue.pop()!.getTurf();
    if (!T) continue;
    for (const d of CARDINALS) {
      for (const a of T.getStep(d)?.contents ?? []) {
        if (a instanceof EngineHeater && a.welded && !seen.has(a)) {
          seen.add(a);
          queue.push(a);
        }
      }
    }
  }
  return [...seen];
}
export const bankFuel = (bank: EngineHeater[]) => bank.reduce((n, H) => n + H.fuel, 0);
export const bankCapacity = (bank: EngineHeater[]) => bank.reduce((n, H) => n + H.capacity, 0);

/** What a bank holds, spread over its heaters by their size */
function level(bank: EngineHeater[], total: number) {
  const cap = bankCapacity(bank) || 1;
  for (const H of bank) H.fuel = (total * H.capacity) / cap;
}
/** Plasma into a bank: how much went in */
export function addFuel(bank: EngineHeater[], moles: number): number {
  const have = bankFuel(bank);
  const added = Math.max(0, Math.min(moles, bankCapacity(bank) - have));
  level(bank, have + added);
  return added;
}
/** Plasma burned out of a bank: how much there was to burn */
export function takeFuel(bank: EngineHeater[], moles: number): number {
  const have = bankFuel(bank);
  const taken = Math.max(0, Math.min(moles, have));
  level(bank, have - taken);
  return taken;
}

export function gauge(fuel: number, capacity: number) {
  return `${Math.round(fuel)} of ${Math.round(capacity)} mol of plasma (${capacity ? Math.round((fuel / capacity) * 100) : 0}%)`;
}

// ---- a ship's engines ----
/** Its thrusters that are welded down, whether they have plasma or not */
export function thrustersOf(sh: Shuttle): Thruster[] {
  return sh.engines().filter((E): E is Thruster => E instanceof Thruster && E.welded);
}
export function heatersOf(sh: Shuttle): EngineHeater[] {
  return sh.engines().filter((E): E is EngineHeater => E instanceof EngineHeater && E.welded);
}
/** The thrusters that would fire now: fed by a heater whose bank has plasma */
export function readyThrusters(sh: Shuttle): Thruster[] {
  return thrustersOf(sh).filter((T) => {
    const H = T.heater();
    return !!H && bankFuel(bankOf(H)) > 0;
  });
}
/** All the plasma aboard that feeds a thruster, and how much it could hold */
export function fuelOf(sh: Shuttle): { fuel: number; capacity: number } {
  const heaters = heatersOf(sh);
  return { fuel: heaters.reduce((n, H) => n + H.fuel, 0), capacity: heaters.reduce((n, H) => n + H.capacity, 0) };
}

/**
 * burn_engine(): every thruster burns this many moles out of its heater's bank. Returns how many thrusters' worth
 * of thrust came of it: a thruster short of plasma gives the part it could pay for
 */
export function fire(sh: Shuttle, molesEach: number): number {
  let thrust = 0;
  for (const T of thrustersOf(sh)) {
    const H = T.heater();
    if (!H) continue;
    if (molesEach <= 0) {
      if (bankFuel(bankOf(H)) > 0) thrust++;
      continue;
    }
    thrust += takeFuel(bankOf(H), molesEach) / molesEach;
  }
  return thrust;
}
/** Whether every thruster that has a heater can pay this much */
export function canFire(sh: Shuttle, molesEach: number): boolean {
  const banks: { members: Set<EngineHeater>; left: number }[] = [];
  let any = false;
  for (const T of thrustersOf(sh)) {
    const H = T.heater();
    if (!H) continue;
    any = true;
    let bank = banks.find((B) => B.members.has(H));
    if (!bank) {
      const members = bankOf(H);
      banks.push((bank = { members: new Set(members), left: bankFuel(members) }));
    }
    bank.left -= molesEach;
    if (bank.left < -1e-6) return false;
  }
  return any;
}

/** The roar of the thrusters, heard at each one that fired */
export function thrusterSound(sh: Shuttle, file: string, volume = 45) {
  for (const T of readyThrusters(sh)) T.playSound(file, volume, true);
}

// ---- refuelling ----
/** A tank's plasma, or sheets of solid plasma, into a bank. True when the item was a fuel */
export function refuel(bank: EngineHeater[], item: Item, user: Mob, at: Atom): boolean {
  const free = bankCapacity(bank) - bankFuel(bank);
  if (item instanceof Tank) {
    const have = item.air.get(FUEL);
    if (have <= 0.01) {
      user.toChat(`<span class='warning'>There is no plasma in ${e(item.name)}.</span>`);
      return true;
    }
    if (free < 0.5) {
      user.toChat("<span class='warning'>The heaters are full.</span>");
      return true;
    }
    const moved = addFuel(bank, have);
    item.air.set(FUEL, have - moved);
    item.air.garbageCollect();
    at.playSound("sound/vm/space/fuel_latch.ogg", 55, true);
    at.playSound("sound/effects/refill.ogg", 40, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} empties ${e(item.name)} into ${e(at.name)}.</span>`, `<span class='notice'>You vent ${Math.round(moved)} mol of plasma from ${e(item.name)} into the heaters. ${fuelLine(bank)}</span>`);
    return true;
  }
  if (item instanceof Stack && item.isType("/obj/item/stack/sheet/mineral/plasma")) {
    const sheets = Math.min(item.amount, Math.floor(free / SHEET_FUEL));
    if (sheets <= 0) {
      user.toChat("<span class='warning'>The heaters are full.</span>");
      return true;
    }
    item.use(sheets);
    addFuel(bank, sheets * SHEET_FUEL);
    at.playSound("sound/vm/space/fuel_latch.ogg", 55, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} feeds solid plasma into ${e(at.name)}.</span>`, `<span class='notice'>You feed ${sheets} sheet${sheets === 1 ? "" : "s"} of plasma into the intake, where ${sheets === 1 ? "it sublimates" : "they sublimate"}. ${fuelLine(bank)}</span>`);
    return true;
  }
  return false;
}
const fuelLine = (bank: EngineHeater[]) => `The gauge reads ${gauge(bankFuel(bank), bankCapacity(bank))}.`;

defineType(FUEL_PORT, "/obj/machinery/atmospherics/components/unary/portables_connector", {
  name: "fuel port",
  desc: "The intake of a ship's engine heaters. It takes a plasma tank, sheets of solid plasma, or a canister wrenched onto it, and lets nothing but plasma through.",
});
/** The way into a bank of heaters from the cabin */
export class FuelPort extends PortablesConnector {
  override type = FUEL_PORT;
  private hissed = 0;

  /** A connector underneath, as it is one; over it the port's own plate, gauge and socket */
  override updateIconNopipes() {
    super.updateIconNopipes();
    this.deviceOverlays = [...this.deviceOverlays, { icon: SPACE_OBJECTS, state: "fuel_port", layer: 0.1 }];
  }

  /** The heaters it feeds: the bank beside it, or with none beside it every heater of its ship */
  bank(): EngineHeater[] {
    const T = this.getTurf();
    if (!T) return [];
    const out = new Set<EngineHeater>();
    for (const d of CARDINALS) {
      const H = T.getStep(d)?.contents.find((a): a is EngineHeater => a instanceof EngineHeater && a.welded);
      if (H) for (const B of bankOf(H)) out.add(B);
    }
    if (out.size) return [...out];
    const sh = containingShuttle(this);
    return sh ? heatersOf(sh) : [];
  }

  /** A canister on the port is drawn down into the heaters, its plasma only */
  override processAtmos() {
    const can = this.connectedDevice;
    if (!can) return undefined;
    const bank = this.bank();
    const have = can.airContents.get(FUEL);
    if (bank.length && have > 0.01) {
      const moved = addFuel(bank, Math.min(have, PUMP_RATE));
      if (moved > 0) {
        can.airContents.set(FUEL, have - moved);
        can.airContents.garbageCollect();
        if (world.time >= this.hissed) {
          this.hissed = world.time + 50;
          this.playSound("sound/machines/hiss.ogg", 25, true);
        }
      }
    }
    return super.processAtmos();
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const bank = this.bank();
    out.push(bank.length ? fuelLine(bank) : "<span class='warning'>It isn't joined to any engine heater.</span>");
    return out;
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const bank = this.bank();
    if (bank.length && refuel(bank, item, user, this)) return true;
    return super.attackBy(item, user, params);
  }

  override attackHand(user: Mob): boolean {
    const bank = this.bank();
    user.toChat(bank.length ? `<span class='notice'>${fuelLine(bank)}</span>` : "<span class='warning'>The fuel port isn't joined to any engine heater.</span>");
    return true;
  }
}
registerType(FUEL_PORT, FuelPort);

// ---- fitting a ship ----
/** Somewhere in the cabin beside one of the bank's heaters: open floor of the ship with nothing in the way */
function portSpot(sh: Shuttle, bank: EngineHeater[]): { turf: Turf; dir: number } | null {
  for (const H of bank) {
    const T = H.getTurf();
    if (!T) continue;
    for (const d of CARDINALS) {
      const N = T.getStep(d);
      if (!N || N.density || !sh.isInShuttleBounds(N) || !N.isType("/turf/open/floor")) continue;
      if (N.isType("/turf/open/floor/plating/airless")) continue;
      if (N.contents.some((a) => a.density || a.isType("/obj/structure/shuttle") || a.isType("/obj/machinery"))) continue;
      return { turf: N, dir: turnAround(d) };
    }
  }
  return null;
}

/** With no room beside the heaters (the original's sit walled in behind a window): the clear cabin floor nearest them */
function cabinSpot(sh: Shuttle, near: Turf): Turf | null {
  let best: Turf | null = null;
  let bestScore = Infinity;
  for (const T of sh.turfs()) {
    if (T.density || !T.isType("/turf/open/floor") || T.isType("/turf/open/floor/plating/airless")) continue;
    if (T.contents.some((a) => a.density || a.isType("/obj/structure") || a.isType("/obj/machinery"))) continue;
    // Not in a doorway's way: a canister stands on the port
    const byDoor = CARDINALS.some((d) => T.getStep(d)?.contents.some((a) => a.isType("/obj/machinery/door")));
    const score = Math.abs(T.x - near.x) + Math.abs(T.y - near.y) + (byDoor ? 100 : 0);
    if (score < bestScore) [best, bestScore] = [T, score];
  }
  return best;
}

/**
 * A ship's engines made ready: a fuel port in the cabin for every bank of heaters that has none, and the heaters
 * filled to the given part of what they hold. Banks with no room beside them share one port elsewhere in the cabin,
 * which feeds every heater aboard (FuelPort.bank())
 */
export function fitEngines(sh: Shuttle, fill = 1) {
  const done = new Set<EngineHeater>();
  let shared = sh.turfs().some((T) => T.contents.some((a) => a instanceof FuelPort && !CARDINALS.some((d) => T.getStep(d)?.contents.some((h) => h instanceof EngineHeater))));
  for (const H of heatersOf(sh)) {
    if (done.has(H)) continue;
    const bank = bankOf(H);
    for (const B of bank) done.add(B);
    level(bank, bankCapacity(bank) * Math.max(0, Math.min(1, fill)));
    const hasPort = bank.some((B) => CARDINALS.some((d) => B.getTurf()?.getStep(d)?.contents.some((a) => a instanceof FuelPort)));
    if (hasPort) continue;
    const spot = portSpot(sh, bank);
    if (spot) {
      world.spawn(FUEL_PORT, spot.turf, { dir: spot.dir });
      continue;
    }
    if (shared) continue;
    const T = H.getTurf();
    const cabin = T && cabinSpot(sh, T);
    if (cabin) {
      world.spawn(FUEL_PORT, cabin, { dir: sh.preferredDirection || NORTH });
      shared = true;
    }
  }
}
