// Exosuit utility equipment (mecha/equipment/tools/other_tools.dm): the teleporter, the wormhole generator, the
// gravitational catapult (sling one thing, or push everything back), the passive armour boosters, the repair droid,
// the tesla energy relay that charges the cell from the area's power, and the plasma and uranium generators
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { dirTo, turnAround } from "@vmstation/shared";
import type { Overlay } from "@vmstation/shared";
import { SSobj } from "../../controllers/subsystems";
import { radiationPulse } from "../radiation";
import { Portal } from "../items/hand_tele";
import { log, LogCategory } from "../../log";
import { MechEquipment, MECHA_MELEE, MECHA_RANGED } from "./equipment_base";
import { Mecha, MECHA_INT_SHORT_CIRCUIT, MECHA_INT_TEMP_CONTROL, MECHA_INT_TANK_BREACH } from "./mecha";
import { pick, prob, rand } from "../util";

const e = escapeHtml;
const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
const onCentcom = (a: Atom) => world.levelsWithTrait("centcom").some((l) => l.z === a.z);

/** do_teleport(): somewhere within `precision` tiles of the destination */
function teleport(thing: Movable, dest: Turf, precision: number) {
  const opts = [...world.turfsInRange(dest, precision)].filter((t) => !t.density);
  const to = opts.length ? pick(opts) : dest;
  world.events.emit("sparks", thing);
  thing.forceMove(to);
  world.events.emit("sparks", thing);
  thing.playSound("sound/effects/phasein.ogg", 50, true);
}

export class MechTeleporter extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/teleporter";
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target) || onCentcom(c)) return false;
    const t = target.getTurf();
    if (!t) return false;
    teleport(c, t, 4);
    return true;
  }
}

export class WormholeGenerator extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/wormhole_generator";
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target) || onCentcom(c)) return false;
    const here = c.getTurf()!;
    // A random area within a hundred tiles, and a clear spot in it
    const areas = new Set([...world.turfsInRange(here, 100)].map((t) => t.area).filter(Boolean));
    if (!areas.size) return false;
    const area = pick([...areas]);
    const spots = [...world.turfsInRange(here, 100)].filter((t) => t.area === area && !t.density && !t.contents.some((o) => o.density));
    if (!spots.length) return false;
    const a = world.spawn<Portal>("/obj/effect/portal", here);
    const b = world.spawn<Portal>("/obj/effect/portal", pick(spots));
    a.partner = b;
    b.partner = a;
    a.iconState = b.iconState = "anom";
    for (const p of [a, b]) p.addTimer(() => p.qdel(), rand(150, 300));
    log(LogCategory.Game, `${c.occupant?.ckey} used a Wormhole Generator at ${here.x},${here.y},${here.z}`);
    return true;
  }
}

export class GravCatapult extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/gravcatapult";
  locked: Movable | null = null;
  /** 1 sling, 2 push */
  mode = 1;
  override initialize() {
    super.initialize();
    this.range = MECHA_MELEE | MECHA_RANGED;
  }
  override equipInfo() {
    const l = (m: number, t: string) => `<a href='#' data-act='grav_mode' data-p='${e(JSON.stringify({ eq: this.id, mode: m }))}'>${t}</a>`;
    return `${super.equipInfo()} ${this.mode === 1 ? `(${e(this.locked?.name ?? "Nothing")})` : ""} [${l(1, "S")}|${l(2, "P")}]`;
  }
  negatesGravity(a: Atom) {
    return !!(a as Atom & { hasTrait?(t: string): boolean }).hasTrait?.("magboots") || !!(a as Mob & { slots?: Record<string, Item | null> }).slots?.shoes?.isType("/obj/item/clothing/shoes/magboots");
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target)) return false;
    if (this.mode === 1) {
      const m = target as Movable;
      if (!this.locked) {
        if (target.isTurf() || m.anchored || this.negatesGravity(target)) return this.occupantMessage(`Unable to lock on ${e(target.name)}`), false;
        this.locked = m;
        this.occupantMessage(`Locked on ${e(target.name)}`);
        c.refreshStats();
        return false;
      }
      if (target !== this.locked) {
        const l = this.locked;
        if (world.inView(c, l, 7)) {
          const to = target.getTurf();
          if (to) l.throwAt(to, 14, 1.5, c.occupant);
          this.locked = null;
          c.refreshStats();
          log(LogCategory.Attack, `${c.occupant?.ckey} used a Gravitational Catapult to throw ${l.name} at ${target.name}`);
          return true;
        }
        this.occupantMessage(`Lock on ${e(l.name)} disengaged.`);
        this.locked = null;
        c.refreshStats();
      }
      return false;
    }
    // Repulse: everything loose near the target pushed away from it
    const center = target.getTurf();
    if (!center) return false;
    for (const t of world.turfsInRange(center, 3)) for (const a of [...t.contents]) {
      const m = a as Movable;
      if (m === target && !target.isTurf()) continue;
      if (m.anchored || this.negatesGravity(m) || typeof m.step !== "function") continue;
      void (async () => {
        const n = 5 - Math.max(Math.abs(m.x - center.x), Math.abs(m.y - center.y));
        for (let i = 0; i <= n; i++) {
          m.step(dirTo(center.x, center.y, m.x, m.y) || turnAround(c.dir));
          await sleep(2);
        }
      })();
    }
    log(LogCategory.Attack, `${c.occupant?.ckey} used a Gravitational Catapult repulse wave at ${center.x},${center.y},${center.z}`);
    return true;
  }
}

/** Armour boosters: passive, each block on cooldown makes the next hit glance */
export class ArmorBooster extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/anticcw_armor_booster";
  deflectCoeff = 1.15;
  damageCoeff = 0.8;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.deflectCoeff = Number(v.deflectCoeff ?? 1.15);
    this.damageCoeff = Number(v.damageCoeff ?? 0.8);
    this.range = 0;
  }
  /** attack_react() / projectile_react() */
  react() {
    if (!this.actionChecks(this)) return false;
    this.startCooldown();
    return true;
  }
}

export class RepairDroid extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/repair_droid";
  healthBoost = 1;
  active = false;
  override initialize() {
    super.initialize();
    this.range = 0;
  }
  override attach(m: Mecha) {
    super.attach(m);
    m.updateIcon();
  }
  override detach(to?: Atom | null) {
    const c = this.chassis;
    SSobj.processing.delete(this);
    this.active = false;
    super.detach(to);
    c?.updateIcon();
  }
  overlay(): Overlay {
    return { icon: "icons/mecha/mecha_equipment", state: this.active ? "repair_droid_a" : "repair_droid", layer: 0.2 };
  }
  override equipInfo() {
    if (!this.chassis) return "";
    return `<span style="color:${this.equipReady ? "#0f0" : "#f00"};">*</span>&nbsp; ${e(this.name)} - <a href='#' data-act='toggle_droid' data-p='${e(JSON.stringify({ eq: this.id }))}'>${this.equipReady ? "A" : "Dea"}ctivate</a>`;
  }
  toggle() {
    if (this.equipReady) {
      this.active = true;
      SSobj.processing.add(this);
      this.setReady(false);
    } else {
      this.active = false;
      SSobj.processing.delete(this);
      this.setReady(true);
    }
    this.chassis?.updateIcon();
  }
  process() {
    const c = this.chassis;
    if (!c) {
      this.active = false;
      this.setReady(true);
      return "PROCESS_KILL";
    }
    let boost = this.healthBoost;
    let repaired = false;
    if (c.internalDamage & MECHA_INT_SHORT_CIRCUIT) boost *= -2;
    else if (c.internalDamage && prob(15)) {
      for (const f of [MECHA_INT_TEMP_CONTROL, MECHA_INT_TANK_BREACH]) if (c.internalDamage & f) {
        c.clearInternalDamage(f);
        repaired = true;
        break;
      }
    }
    if (boost < 0 || c.objIntegrity < c.maxIntegrity) {
      c.objIntegrity = Math.min(c.maxIntegrity, c.objIntegrity + Math.min(boost, c.maxIntegrity - c.objIntegrity));
      repaired = true;
    }
    if (repaired && c.usePower(this.energyDrain)) return undefined;
    this.active = false;
    this.setReady(true);
    c.updateIcon();
    return "PROCESS_KILL";
  }
  override destroy() {
    SSobj.processing.delete(this);
    const c = this.chassis;
    super.destroy();
    c?.updateIcon();
  }
}
// The droid sits on the mech's back
world.events.on("mechOverlays", (m: Mecha, o: Overlay[]) => {
  for (const d of m.equipment) if (d instanceof RepairDroid) o.push(d.overlay());
});

export class TeslaRelay extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay";
  coeff = 100;
  override initialize() {
    super.initialize();
    this.range = 0;
  }
  override equipInfo() {
    if (!this.chassis) return "";
    return `<span style="color:${this.equipReady ? "#0f0" : "#f00"};">*</span>&nbsp; ${e(this.name)} - <a href='#' data-act='toggle_relay' data-p='${e(JSON.stringify({ eq: this.id }))}'>${this.equipReady ? "A" : "Dea"}ctivate</a>`;
  }
  powerChannel() {
    const a = this.chassis?.getTurf()?.area;
    if (!a) return null;
    for (const ch of ["equip", "environ", "light"] as const) if (a.powered(ch)) return ch;
    return null;
  }
  /** get_charge(): an active relay in a powered area makes the mech think it has power */
  relayCharge() {
    if (this.equipReady) return 0;
    return this.powerChannel() ? 1000 : 0;
  }
  toggle() {
    if (this.equipReady) {
      SSobj.processing.add(this);
      this.setReady(false);
    } else {
      SSobj.processing.delete(this);
      this.setReady(true);
    }
  }
  process() {
    const c = this.chassis;
    if (!c || c.internalDamage & MECHA_INT_SHORT_CIRCUIT) {
      this.setReady(true);
      return "PROCESS_KILL";
    }
    if (!c.cell) {
      this.setReady(true);
      this.occupantMessage("No powercell detected.");
      return "PROCESS_KILL";
    }
    if (c.cell.charge < c.cell.maxcharge) {
      const ch = this.powerChannel();
      if (ch) {
        const delta = Math.min(20, c.cell.maxcharge - c.cell.charge);
        c.givePower(delta);
        c.getTurf()?.area.usePower(delta * this.coeff, ch);
      }
    }
    return undefined;
  }
  override detach(to?: Atom | null) {
    SSobj.processing.delete(this);
    super.detach(to);
  }
}

export class MechGenerator extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/generator";
  fuelType = "/obj/item/stack/sheet/mineral/plasma";
  /** Sheets of fuel loaded */
  fuel = 0;
  maxFuel = 150000;
  fuelPerCycleIdle = 25;
  fuelPerCycleActive = 200;
  powerPerCycle = 20;
  radPerCycle = 0;
  /** perunit: material units per sheet */
  perunit = 2000;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    const nuclear = this.isType("/obj/item/mecha_parts/mecha_equipment/generator/nuclear");
    this.fuelType = nuclear ? "/obj/item/stack/sheet/mineral/uranium" : "/obj/item/stack/sheet/mineral/plasma";
    this.maxFuel = Number(v.maxFuel ?? (nuclear ? 50000 : 150000));
    this.fuelPerCycleIdle = Number(v.fuelPerCycleIdle ?? (nuclear ? 10 : 25));
    this.fuelPerCycleActive = Number(v.fuelPerCycleActive ?? (nuclear ? 30 : 200));
    this.powerPerCycle = Number(v.powerPerCycle ?? (nuclear ? 50 : 20));
    this.radPerCycle = nuclear ? Number(v.radPerCycle ?? 30) : 0;
    this.range = MECHA_MELEE;
  }
  fuelName() {
    return this.fuelType.endsWith("uranium") ? "uranium" : "plasma";
  }
  override equipInfo() {
    return `${super.equipInfo()} [${this.fuelName()}: ${Math.round(this.fuel * this.perunit * 10) / 10} cm<sup>3</sup>] - <a href='#' data-act='toggle_gen' data-p='${e(JSON.stringify({ eq: this.id }))}'>${this.equipReady ? "A" : "Dea"}ctivate</a>`;
  }
  /** load_fuel() */
  loadFuel(p: Item) {
    const stack = p as Item & { amount?: number; use?(n: number): boolean };
    if (p.type !== this.fuelType || !stack.amount) {
      this.occupantMessage(`<span class='warning'>${this.fuelName()} traces in target minimal! ${e(p.name)} cannot be used as fuel.</span>`);
      return 0;
    }
    const room = Math.max(this.maxFuel - this.fuel * this.perunit, 0);
    if (!room) return this.occupantMessage("Unit is full."), 0;
    const units = Math.min(Math.max(Math.round(room / this.perunit), 1), stack.amount);
    this.fuel += units;
    stack.use?.(units);
    this.occupantMessage(`${units} unit${units === 1 ? "" : "s"} of ${this.fuelName()} successfully loaded.`);
    this.chassis?.refreshStats();
    return units;
  }
  override async action(target: Atom) {
    if (this.chassis && target.isType("/obj/item/stack/sheet")) this.loadFuel(target as Item);
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/sheet")) {
      this.loadFuel(item);
      return true;
    }
    return super.attackBy(item, user);
  }
  toggle() {
    if (this.equipReady) {
      this.setReady(false);
      SSobj.processing.add(this);
    } else {
      this.setReady(true);
      SSobj.processing.delete(this);
    }
  }
  process() {
    const c = this.chassis;
    if (!c) {
      this.setReady(true);
      return "PROCESS_KILL";
    }
    if (this.fuel <= 0) {
      this.setReady(true);
      return "PROCESS_KILL";
    }
    if (!c.cell) {
      this.setReady(true);
      this.occupantMessage("No powercell detected.");
      return "PROCESS_KILL";
    }
    let use = this.fuelPerCycleIdle;
    if (c.cell.charge < c.cell.maxcharge) {
      use = this.fuelPerCycleActive;
      c.givePower(this.powerPerCycle);
    }
    this.fuel -= Math.min(use / this.perunit, this.fuel);
    if (this.radPerCycle) {
      const t = c.getTurf();
      if (t) radiationPulse(t, this.radPerCycle);
    }
    c.refreshStats();
    return undefined;
  }
  override detach(to?: Atom | null) {
    SSobj.processing.delete(this);
    super.detach(to);
  }
}

world.events.on("mechStatsAction", (m: Mecha, action: string, params: Record<string, unknown>) => {
  const eq = m.equipment.find((x) => x.id === Number(params.eq));
  if (action === "grav_mode" && eq instanceof GravCatapult) {
    eq.mode = Number(params.mode) === 2 ? 2 : 1;
    m.refreshStats();
  } else if (action === "toggle_droid" && eq instanceof RepairDroid) eq.toggle();
  else if (action === "toggle_relay" && eq instanceof TeslaRelay) eq.toggle();
  else if (action === "toggle_gen" && eq instanceof MechGenerator) eq.toggle();
});

registerType("/obj/item/mecha_parts/mecha_equipment/teleporter", MechTeleporter);
registerType("/obj/item/mecha_parts/mecha_equipment/wormhole_generator", WormholeGenerator);
registerType("/obj/item/mecha_parts/mecha_equipment/gravcatapult", GravCatapult);
registerType("/obj/item/mecha_parts/mecha_equipment/anticcw_armor_booster", ArmorBooster);
registerType("/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster", ArmorBooster);
registerType("/obj/item/mecha_parts/mecha_equipment/repair_droid", RepairDroid);
registerType("/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay", TeslaRelay);
registerType("/obj/item/mecha_parts/mecha_equipment/generator", MechGenerator);
