// Working exosuits: working.dm and ripley.dm. The goliath hide plates (armor_plate.dm) are in mining/gear.ts.
import { dirTo, type Overlay } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { href } from "../browse";
import { airOf } from "../atmos/air";
import { prob, pick } from "../util";
import type { Living } from "../mobs/living";
import { Mecha, MECHA_INT_TANK_BREACH, MECHA_INT_TEMP_CONTROL } from "./mecha";
import type { MechEquipment } from "./equipment_base";

/** LAVALAND_EQUIPMENT_EFFECT_PRESSURE */
const LAVALAND_EQUIPMENT_EFFECT_PRESSURE = 50;

/** lavaland_equipment_pressure_check() */
function lavalandEquipmentPressureCheck(T: Turf | null): boolean {
  if (!T) return false;
  const environment = airOf(T);
  if (!environment) return false;
  return environment.pressure() <= LAVALAND_EQUIPMENT_EFFECT_PRESSURE;
}

/** /obj/mecha/working */
export class WorkingMecha extends Mecha {
  override type = "/obj/mecha/working";
}

/** /obj/mecha/working/ripley */
export class Ripley extends WorkingMecha {
  override type = "/obj/mecha/working/ripley";
  /** step_in while in low pressure conditions */
  fastPressureStepIn = 150;
  /** step_in while in normal pressure conditions */
  slowPressureStepIn = 200;
  cargo: Movable[] = [];
  cargoCapacity = 15;
  hides = 0;
  /** the armor_plate component's amount */
  hidePlates = 0;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/mecha/working/ripley/deathripley")) {
      world.spawn<MechEquipment>("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill", null).attach(this);
      if (this.isType("/obj/mecha/working/ripley/deathripley/real")) {
        for (const E of [...this.equipment]) {
          E.detach();
          E.qdel();
        }
        this.equipment.length = 0;
        world.spawn<MechEquipment>("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill/real", null).attach(this);
      }
    }
    if (this.isType("/obj/mecha/working/ripley/mining")) this.setupMining();
  }

  /** /obj/mecha/working/ripley/mining/Initialize() */
  private setupMining() {
    // Starts at very low charge
    if (this.cell) this.cell.charge = Math.floor(this.cell.charge * 0.25);
    // Maybe add a drill
    if (prob(70)) {
      // Possible diamond drill... Feeling lucky?
      if (prob(15)) world.spawn<MechEquipment>("/obj/item/mecha_parts/mecha_equipment/drill/diamonddrill", null).attach(this);
      else world.spawn<MechEquipment>("/obj/item/mecha_parts/mecha_equipment/drill", null).attach(this);
    }
    // Add plasma cutter if no drill
    else world.spawn<MechEquipment>("/obj/item/mecha_parts/mecha_equipment/weapon/energy/plasma", null).attach(this);
    // Add ore box to cargo
    this.cargo.push(world.spawn<Obj>("/obj/structure/ore_box", this));
    // Attach hydraulic clamp
    world.spawn<MechEquipment>("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp", null).attach(this);
    // Deletes the beacon so it can't be found easily
    for (const B of [...this.trackers]) B.qdel();
    world.spawn<MechEquipment>("/obj/item/mecha_parts/mecha_equipment/mining_scanner", null).attach(this);
  }

  /** Move(): ore collected on a step, and the pressure checked whatever happened */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.collectOre();
    this.updatePressure();
  }

  /** collect_ore() */
  collectOre() {
    if (!this.equipment.some((E) => E.isType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp"))) return;
    const oreBox = this.cargo.find((c) => c.isType("/obj/structure/ore_box"));
    if (!oreBox) return;
    const T = this.getTurf();
    if (!T) return;
    for (const ore of world.inRange(T, 1)) {
      if (!ore.isType("/obj/item/stack/ore")) continue;
      // we can reach it and it's in front of us? grab it!
      if ((ore as Movable).adjacent(this) && (dirTo(this.x, this.y, ore.x, ore.y) & this.dir || ore.loc === this.loc)) (ore as Movable).forceMove(oreBox);
    }
  }

  override destroy() {
    for (const A of [...this.cargo]) {
      A.forceMove(this.dropLocation());
      A.step(pick([1, 2, 4, 8, 5, 6, 9, 10]));
    }
    this.cargo.length = 0;
    super.destroy();
  }

  override goOut(forced = false, newloc: Atom | null = this.loc) {
    super.goOut(forced, newloc);
    this.updateIcon();
  }

  override movedInside(H: Parameters<Mecha["movedInside"]>[0]): boolean {
    const r = super.movedInside(H);
    this.updateIcon();
    return r;
  }

  /** update_icon(): with goliath hide plates on, every overlay is cut and the plates drawn over the cockpit */
  override updateIcon() {
    if (this.hidePlates) {
      if (this.hidePlates < 3) this.addedOverlays = [{ icon: this.icon, state: this.occupant ? "ripley-g" : "ripley-g-open" }];
      else this.addedOverlays = [{ icon: this.icon, state: this.occupant ? "ripley-g-full" : "ripley-g-full-open" }];
    }
    super.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    return this.hidePlates ? [] : super.buildOverlays();
  }

  /** check_for_internal_damage(): an open cockpit "removes" the temperature control and tank breach, which subtracts their sum, 10, from a list with no 10 in it */
  override checkForInternalDamage(possibleIntDamage: number[], ignoreThreshold = false) {
    if (!this.enclosed) {
      const at = possibleIntDamage.indexOf(MECHA_INT_TEMP_CONTROL + MECHA_INT_TANK_BREACH);
      if (at >= 0) possibleIntDamage = possibleIntDamage.filter((_, i) => i !== at);
    }
    super.checkForInternalDamage(possibleIntDamage, ignoreThreshold);
  }

  override async topic(usr: Mob, hrefList: Record<string, string>) {
    await super.topic(usr, hrefList);
    if (hrefList.drop_from_cargo) {
      const O = this.cargo.find((c) => c.id === Number(hrefList.drop_from_cargo));
      if (O) {
        this.occupantMessage(`<span class='notice'>You unload ${e(O.name)}.</span>`);
        O.forceMove(this.dropLocation());
        this.cargo.splice(this.cargo.indexOf(O), 1);
        this.logMessage(`Unloaded ${O.name}. Cargo compartment capacity: ${this.cargoCapacity - this.cargo.length}`);
      }
    }
  }

  override contentsExplosion(severity: number, target?: Atom) {
    for (const O of [...this.cargo]) {
      if (prob(30 / severity)) {
        this.cargo.splice(this.cargo.indexOf(O), 1);
        O.forceMove(this.dropLocation());
      }
    }
    super.contentsExplosion(severity, target);
  }

  override getStatsPart(): string {
    let output = super.getStatsPart();
    output += "<b>Cargo Compartment Contents:</b><div style=\"margin-left: 15px;\">";
    if (this.cargo.length) {
      for (const O of this.cargo) output += `<a ${href(this, { drop_from_cargo: O.id })}>Unload</a> : ${e(O.name)}<br>`;
    } else output += "Nothing";
    output += "</div>";
    return output;
  }

  /** update_pressure() */
  updatePressure() {
    const T = this.loc?.getTurf() ?? null;
    if (lavalandEquipmentPressureCheck(T)) {
      this.stepIn = this.fastPressureStepIn;
      for (const drill of this.equipment) if (drill.isType("/obj/item/mecha_parts/mecha_equipment/drill")) drill.equipCooldown = (initial<number>(drill.type, "equipCooldown") ?? 0) / 2;
    } else {
      this.stepIn = this.slowPressureStepIn;
      for (const drill of this.equipment) if (drill.isType("/obj/item/mecha_parts/mecha_equipment/drill")) drill.equipCooldown = initial<number>(drill.type, "equipCooldown") ?? 0;
    }
  }

  /** relay_container_resist(): pushing a crate out of the hold from inside it */
  async relayContainerResist(user: Living, O: Movable) {
    user.toChat(`<span class='notice'>You lean on the back of ${e(O.name)} and start pushing so it falls out of ${e(this.name)}.</span>`);
    if (await user.doAfter(30000, O)) {
      if (!user || user.stat !== Stat.Conscious || user.loc !== this || O.loc !== this) return;
      user.toChat(`<span class='notice'>You successfully pushed ${e(O.name)} out of ${e(this.name)}!</span>`);
      O.forceMove(this.dropLocation());
      const at = this.cargo.indexOf(O);
      if (at >= 0) this.cargo.splice(at, 1);
    } else if (user.loc === this) {
      // so we don't get the message if we resisted multiple times and succeeded.
      user.toChat(`<span class='warning'>You fail to push ${e(O.name)} out of ${e(this.name)}!</span>`);
    }
  }
}

registerType("/obj/mecha/working", WorkingMecha);
registerType("/obj/mecha/working/ripley", Ripley);
