// Exosuit utility equipment (other_tools.dm): the teleporter, the wormhole generator, the gravitational catapult, the
// armor booster modules, the repair droid, the tesla energy relay and the generators.
import { type Overlay } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Movable, MOVE_FORCE_EXTREMELY_STRONG } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { POWER_EQUIP, POWER_ENVIRON, POWER_LIGHT, type PowerChannel, type Area } from "../../engine/area";
import { Mob as MobClass } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { globalProc } from "../../engine/datum";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { log, LogCategory } from "../../log";
import { keyName, areaCoord } from "../investigate";
import { messageAdmins, messageAdminsHtml } from "../announce";
import { adminLookupFlw, adminVerboseJmp } from "../admin_links";
import { isCentcomLevel } from "../levels";
import { radiationPulse } from "../radiation";
import { createPortalPair } from "../effects/portals";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { newStack, type Stack } from "../items/items";
import type { Living } from "../mobs/living";
import { href, sendByjax } from "../browse";
import { pick, prob, rand } from "../util";
import { MechEquipment, MECHA_MELEE, MECHA_RANGED } from "./equipment_base";
import { MECHA_INT_SHORT_CIRCUIT, MECHA_INT_TANK_BREACH, MECHA_INT_TEMP_CONTROL, type Mecha } from "./mecha";

/** MINERAL_MATERIAL_AMOUNT: a sheet's perunit */
const SHEET_PERUNIT = 2000;

const sleep = (ds: number) => new Promise<void>((r) => globalProc.addTimer(r, ds));

// ---- teleporter ----

/** /obj/item/mecha_parts/mecha_equipment/teleporter */
export class MechTeleporter extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/teleporter";
  override range = MECHA_RANGED;

  override action(target: Atom): unknown {
    if (!this.actionChecks(target) || isCentcomLevel(this.loc!.z)) return undefined;
    const T = target.getTurf();
    if (T) {
      doTeleport(this.chassis!, T, { precision: 4, channel: TELEPORT_CHANNEL_BLUESPACE });
      return 1;
    }
    return undefined;
  }
}

// ---- wormhole generator ----

/** /obj/item/mecha_parts/mecha_equipment/wormhole_generator */
export class WormholeGenerator extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/wormhole_generator";
  override range = MECHA_RANGED;

  override action(target: Atom): unknown {
    if (!this.actionChecks(target) || isCentcomLevel(this.loc!.z)) return undefined;
    const c = this.chassis!;
    // get_areas_in_range(100, chassis)
    const theareas: Area[] = [];
    for (const T of world.turfsInRange(c.getTurf()!, 100)) if (!theareas.includes(T.area)) theareas.push(T.area);
    if (!theareas.length) return undefined;
    const thearea = pick(theareas);
    const L: Turf[] = [];
    const pos = this.getTurf()!;
    // get_area_turfs(thearea.type)
    for (const A of world.areas.values()) {
      if (A.type !== thearea.type) continue;
      for (const T of A.turfs) {
        if (!T.density && pos.z === T.z) {
          let clear = 1;
          for (const O of T.contents) {
            if (O instanceof Obj && O.density) {
              clear = 0;
              break;
            }
          }
          if (clear) L.push(T);
        }
      }
    }
    if (!L.length) return undefined;
    const targetTurf = pick(L);
    if (!targetTurf) return undefined;
    const created = createPortalPair(this.getTurf(), targetTurf, null, 300, 1, "/obj/effect/portal/anom");
    const T = target.getTurf();
    messageAdminsHtml(`${c.occupant ? adminLookupFlw(c.occupant) : "nobody"} used a Wormhole Generator in ${adminVerboseJmp(T)}`);
    log(LogCategory.Game, `${keyName(c.occupant)} used a Wormhole Generator in ${areaCoord(T)}`);
    // QDEL_LIST_IN(created, rand(150,300))
    const delay = rand(150, 300);
    if (created) globalProc.addTimer(() => created.forEach((P) => P.qdel()), delay);
    return 1;
  }
}

// ---- gravitational catapult ----

/** mob_negates_gravity() */
const negatesGravity = (A: Atom) => A instanceof MobClass && !!(A as Living).mobNegatesGravity?.();

/** /obj/item/mecha_parts/mecha_equipment/gravcatapult */
export class GravCatapult extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/gravcatapult";
  override range = MECHA_MELEE | MECHA_RANGED;
  locked: Movable | null = null;
  /** 1 - gravsling 2 - gravpush */
  mode = 1;

  override action(target: Atom): unknown {
    if (!this.actionChecks(target)) return undefined;
    const c = this.chassis!;
    switch (this.mode) {
      case 1:
        if (!this.locked) {
          if (!(target instanceof Movable) || target.anchored || target.moveResist >= MOVE_FORCE_EXTREMELY_STRONG) {
            this.occupantMessage(`Unable to lock on ${e(target.name)}`);
            return undefined;
          }
          if (negatesGravity(target)) {
            this.occupantMessage(`Unable to lock on ${e(target.name)}`);
            return undefined;
          }
          this.locked = target;
          this.occupantMessage(`Locked on ${e(target.name)}`);
          sendByjax(c.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
        } else if (target !== this.locked) {
          if (world.view(c, 7).includes(this.locked)) {
            const targ = target.getTurf();
            const orig = this.locked.getTurf();
            this.locked.throwAt(target, 14, 1.5);
            this.locked = null;
            sendByjax(c.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
            // locked is already null when it's logged
            log(LogCategory.Game, `${keyName(c.occupant)} used a Gravitational Catapult to throw  (From ${areaCoord(orig)}) at ${target.name} (${areaCoord(targ)}).`);
            return true;
          }
          this.locked = null;
          this.occupantMessage("Lock on  disengaged.");
          sendByjax(c.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
        }
        break;
      case 2: {
        const atoms: Atom[] = target.isTurf() ? [...world.inRange(target, 3)] : [...world.inRange(target, 3)].filter((A) => A !== target && A !== target.getTurf());
        for (const A of atoms) {
          if (!(A instanceof Movable)) continue;
          if (A.anchored || A.moveResist >= MOVE_FORCE_EXTREMELY_STRONG) continue;
          if (negatesGravity(A)) continue;
          void this.doScatter(A, target);
        }
        const T = target.getTurf();
        log(LogCategory.Game, `${keyName(c.occupant)} used a Gravitational Catapult repulse wave on ${areaCoord(T)}`);
        return true;
      }
    }
    return undefined;
  }

  /** do_scatter() */
  async doScatter(A: Movable, target: Atom) {
    const iter = 5 - Math.max(Math.abs(A.x - target.x), Math.abs(A.y - target.y));
    for (let i = 0; i <= iter; i++) {
      A.stepAway(target);
      await sleep(2);
    }
  }

  override getEquipInfo(): string | null {
    return `${super.getEquipInfo()} ${this.mode === 1 ? `(${this.locked ? e(this.locked.name) : "Nothing"})` : ""} [<a ${href(this, { mode: 1 })}>S</a>|<a ${href(this, { mode: 2 })}>P</a>]`;
  }

  override topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    super.topic(usr, hrefList);
    if (hrefList.mode) {
      this.mode = Number(hrefList.mode);
      sendByjax(this.chassis?.occupant ?? null, "exosuit.browser", String(this.id), this.getEquipInfo());
    }
    return undefined;
  }
}

// ---- armor booster modules ----

/** /obj/item/mecha_parts/mecha_equipment/anticcw_armor_booster: what is that noise? A BAWWW from TK mutants. */
export class AntiCCWArmorBooster extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/anticcw_armor_booster";
  override range = 0;
  deflectCoeff = 1.15;
  damageCoeff = 0.8;

  /** attack_react() */
  attackReact(): boolean {
    if (this.actionChecks(this)) {
      this.startCooldown();
      return true;
    }
    return false;
  }
}

/** /obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster */
export class AntiProjArmorBooster extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster";
  override range = 0;
  deflectCoeff = 1.15;
  damageCoeff = 0.8;

  /** projectile_react() */
  projectileReact(): boolean {
    if (this.actionChecks(this)) {
      this.startCooldown();
      return true;
    }
    return false;
  }
}

// ---- repair droid ----

/** /obj/item/mecha_parts/mecha_equipment/repair_droid */
export class RepairDroid extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/repair_droid";
  override range = 0;
  healthBoost = 1;
  droidOverlay: Overlay | null = null;
  repairableDamage = [MECHA_INT_TEMP_CONTROL, MECHA_INT_TANK_BREACH];

  override destroy() {
    SSobj.processing.delete(this);
    if (this.chassis && this.droidOverlay) this.chassis.cutOverlay(this.droidOverlay);
    super.destroy();
  }

  override attach(M: Mecha) {
    super.attach(M);
    this.droidOverlay = { icon: this.icon, state: "repair_droid" };
    M.addOverlay(this.droidOverlay);
  }

  override detach(moveto: Atom | null = null) {
    if (this.droidOverlay) this.chassis!.cutOverlay(this.droidOverlay);
    SSobj.processing.delete(this);
    super.detach(moveto);
  }

  override getEquipInfo(): string | null {
    if (!this.chassis) return null;
    return `<span style="color:${this.equipReady ? "#0f0" : "#f00"};">*</span>&nbsp; ${e(this.name)} - <a ${href(this, { toggle_repairs: 1 })}>${this.equipReady ? "A" : "Dea"}ctivate</a>`;
  }

  override topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    super.topic(usr, hrefList);
    const c = this.chassis;
    if (hrefList.toggle_repairs && c) {
      if (this.droidOverlay) c.cutOverlay(this.droidOverlay);
      if (this.equipReady) {
        SSobj.processing.add(this);
        this.droidOverlay = { icon: this.icon, state: "repair_droid_a" };
        this.logMessage("Activated.");
        this.setReadyState(0);
      } else {
        SSobj.processing.delete(this);
        this.droidOverlay = { icon: this.icon, state: "repair_droid" };
        this.logMessage("Deactivated.");
        this.setReadyState(1);
      }
      c.addOverlay(this.droidOverlay);
      sendByjax(c.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
    }
    return undefined;
  }

  process(): unknown {
    const c = this.chassis;
    if (!c) {
      this.setReadyState(1);
      return PROCESS_KILL;
    }
    let hBoost = this.healthBoost;
    let repaired = 0;
    if (c.internalDamage & MECHA_INT_SHORT_CIRCUIT) hBoost *= -2;
    else if (c.internalDamage && prob(15)) {
      for (const intDamFlag of this.repairableDamage) {
        if (c.internalDamage & intDamFlag) {
          c.clearInternalDamage(intDamFlag);
          repaired = 1;
          break;
        }
      }
    }
    if (hBoost < 0 || c.objIntegrity < c.maxIntegrity) {
      c.objIntegrity += Math.min(hBoost, c.maxIntegrity - c.objIntegrity);
      repaired = 1;
    }
    if (repaired) {
      if (!c.usePower(this.energyDrain)) {
        this.setReadyState(1);
        return PROCESS_KILL;
      }
    } else {
      // no repair needed, we turn off
      this.setReadyState(1);
      if (this.droidOverlay) c.cutOverlay(this.droidOverlay);
      this.droidOverlay = { icon: this.icon, state: "repair_droid" };
      c.addOverlay(this.droidOverlay);
      return PROCESS_KILL;
    }
    return undefined;
  }
}

// ---- tesla energy relay ----

/** /obj/item/mecha_parts/mecha_equipment/tesla_energy_relay */
export class TeslaEnergyRelay extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay";
  override range = 0;
  coeff = 100;
  useChannels: PowerChannel[] = [POWER_EQUIP, POWER_ENVIRON, POWER_LIGHT];

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  override detach(moveto: Atom | null = null) {
    SSobj.processing.delete(this);
    super.detach(moveto);
  }

  /** get_charge(): making magic */
  getCharge(): number | undefined {
    // disabled
    if (this.equipReady) return undefined;
    const A = this.chassis?.getTurf()?.area ?? null;
    const powChan = this.getPowerChannel(A);
    if (powChan) return 1000;
    return undefined;
  }

  /** GET_MUTATION_POWER_channel() */
  getPowerChannel(A: Area | null): PowerChannel | null {
    let powChan: PowerChannel | null = null;
    if (A) {
      for (const c of this.useChannels) {
        if (A.powered(c)) {
          powChan = c;
          break;
        }
      }
    }
    return powChan;
  }

  override topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    super.topic(usr, hrefList);
    if (hrefList.toggle_relay) {
      // inactive
      if (this.equipReady) {
        SSobj.processing.add(this);
        this.setReadyState(0);
        this.logMessage("Activated.");
      } else {
        SSobj.processing.delete(this);
        this.setReadyState(1);
        this.logMessage("Deactivated.");
      }
    }
    return undefined;
  }

  override getEquipInfo(): string | null {
    if (!this.chassis) return null;
    return `<span style="color:${this.equipReady ? "#0f0" : "#f00"};">*</span>&nbsp; ${e(this.name)} - <a ${href(this, { toggle_relay: 1 })}>${this.equipReady ? "A" : "Dea"}ctivate</a>`;
  }

  process(): unknown {
    const c = this.chassis;
    if (!c || c.internalDamage & MECHA_INT_SHORT_CIRCUIT) {
      this.setReadyState(1);
      return PROCESS_KILL;
    }
    const curCharge = c.getCharge();
    if (curCharge === null || !c.cell) {
      this.setReadyState(1);
      this.occupantMessage("No powercell detected.");
      return PROCESS_KILL;
    }
    if (curCharge < c.cell.maxcharge) {
      const A = c.getTurf()?.area ?? null;
      if (A) {
        let powChan: PowerChannel | null = null;
        for (const ch of [POWER_EQUIP, POWER_ENVIRON, POWER_LIGHT] as PowerChannel[]) {
          if (A.powered(ch)) {
            powChan = ch;
            break;
          }
        }
        if (powChan) {
          const delta = Math.min(20, c.cell.maxcharge - curCharge);
          c.givePower(delta);
          A.usePower(delta * this.coeff, powChan);
        }
      }
    }
    return undefined;
  }
}

// ---- generators ----

/** /obj/item/mecha_parts/mecha_equipment/generator */
export class MechGenerator extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/generator";
  override range = MECHA_MELEE;
  coeff = 100;
  fuel!: Stack;
  maxFuel = 150000;
  fuelPerCycleIdle = 25;
  fuelPerCycleActive = 200;
  powerPerCycle = 20;

  override initialize() {
    super.initialize();
    this.generatorInit();
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  /** generator_init() */
  generatorInit() {
    this.fuel = newStack("/obj/item/stack/sheet/mineral/plasma", this, 0);
  }

  override detach(moveto: Atom | null = null) {
    SSobj.processing.delete(this);
    super.detach(moveto);
  }

  override topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    super.topic(usr, hrefList);
    if (hrefList.toggle) {
      // inactive
      if (this.equipReady) {
        this.setReadyState(0);
        SSobj.processing.add(this);
        this.logMessage("Activated.");
      } else {
        this.setReadyState(1);
        SSobj.processing.delete(this);
        this.logMessage("Deactivated.");
      }
    }
    return undefined;
  }

  override getEquipInfo(): string | null {
    const output = super.getEquipInfo();
    if (output) return `${output} [${e(this.fuel.name)}: ${Math.round(this.fuel.amount * SHEET_PERUNIT * 10) / 10} cm<sup>3</sup>] - <a ${href(this, { toggle: 1 })}>${this.equipReady ? "A" : "Dea"}ctivate</a>`;
    return null;
  }

  override action(target: Atom): unknown {
    const c = this.chassis;
    if (c) {
      const result = this.loadFuel(target as Stack);
      if (result) sendByjax(c.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
    }
    return undefined;
  }

  /** load_fuel() */
  loadFuel(P: Stack): number | undefined {
    if (P.type === this.fuel.type && P.amount > 0) {
      const toLoad = Math.max(this.maxFuel - this.fuel.amount * SHEET_PERUNIT, 0);
      if (toLoad) {
        const units = Math.min(Math.max(Math.round(toLoad / SHEET_PERUNIT), 1), P.amount);
        this.fuel.amount += units;
        P.use(units);
        this.occupantMessage(`${units} unit${units === 1 ? "" : "s"} of ${e(this.fuel.name)} successfully loaded.`);
        return units;
      }
      this.occupantMessage("Unit is full.");
      return 0;
    }
    this.occupantMessage(`<span class='warning'>${e(this.fuel.name)} traces in target minimal! ${e(P.name)} cannot be used as fuel.</span>`);
    return undefined;
  }

  override async attackBy(weapon: Item, _user: Mob): Promise<boolean> {
    this.loadFuel(weapon as Stack);
    return true;
  }

  process(): unknown {
    const c = this.chassis;
    if (!c) {
      this.setReadyState(1);
      return PROCESS_KILL;
    }
    if (this.fuel.amount <= 0) {
      this.logMessage("Deactivated - no fuel.");
      this.setReadyState(1);
      return PROCESS_KILL;
    }
    const curCharge = c.getCharge();
    if (curCharge === null) {
      this.setReadyState(1);
      this.occupantMessage("No powercell detected.");
      this.logMessage("Deactivated.");
      return PROCESS_KILL;
    }
    let useFuel = this.fuelPerCycleIdle;
    if (curCharge < c.cell!.maxcharge) {
      useFuel = this.fuelPerCycleActive;
      c.givePower(this.powerPerCycle);
    }
    this.fuel.amount -= Math.min(useFuel / SHEET_PERUNIT, this.fuel.amount);
    this.updateEquipInfo();
    return 1;
  }
}

/** /obj/item/mecha_parts/mecha_equipment/generator/nuclear */
export class NuclearGenerator extends MechGenerator {
  override type = "/obj/item/mecha_parts/mecha_equipment/generator/nuclear";
  radPerCycle = 30;

  override generatorInit() {
    this.fuel = newStack("/obj/item/stack/sheet/mineral/uranium", this, 0);
  }

  override process(): unknown {
    const r = super.process();
    if (r === 1) radiationPulse(this.getTurf()!, this.radPerCycle);
    return r;
  }
}

registerType("/obj/item/mecha_parts/mecha_equipment/teleporter", MechTeleporter);
registerType("/obj/item/mecha_parts/mecha_equipment/wormhole_generator", WormholeGenerator);
registerType("/obj/item/mecha_parts/mecha_equipment/gravcatapult", GravCatapult);
registerType("/obj/item/mecha_parts/mecha_equipment/anticcw_armor_booster", AntiCCWArmorBooster);
registerType("/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster", AntiProjArmorBooster);
registerType("/obj/item/mecha_parts/mecha_equipment/repair_droid", RepairDroid);
registerType("/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay", TeslaEnergyRelay);
registerType("/obj/item/mecha_parts/mecha_equipment/generator", MechGenerator);
registerType("/obj/item/mecha_parts/mecha_equipment/generator/nuclear", NuclearGenerator);
