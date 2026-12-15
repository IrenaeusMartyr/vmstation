// Power cells. Ported from modules/power/cell.dm.
// A cell holds charge in units of CELLRATE energy (one unit is 1 kJ). Plasma injected into a cell rigs it to explode
// the next time it is charged or drawn from; explosions and EMPs drain or corrupt it.
import { StockPart } from "../machinery/construction";
import { Item } from "../../engine/item";
import { ReagentFlag } from "../reagents/reagent_flags";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Reagents } from "../reagents/holder";
import { explosion } from "../explosion";
import { prob, rand, clamp } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";


/** /obj/item/stock_parts/cell */
export class Cell extends StockPart {
  override type = "/obj/item/stock_parts/cell";
  /** Converted from a percentage to actual charge in Initialize */
  charge = 0;
  maxcharge = 1000;
  /** Set when plasma in the cell rigs it to explode */
  rigged = false;
  /** How much charge a recharger gives it each tick */
  chargerate = 100;
  /** Recharges itself over time (slime cores) */
  selfRecharge = 0;
  /** Adds the capacity to the description */
  ratingdesc = true;
  /** A grown battery (the potato) shows wires */
  grownBattery = false;
  reagents!: Reagents;
  /** Initialize(override_maxcharge) */
  overrideMaxcharge = 0;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
    this.reagents = new Reagents(5, this, ReagentFlag.Injectable | ReagentFlag.Drainable);
    if (this.overrideMaxcharge) this.maxcharge = this.overrideMaxcharge;
    this.charge = this.maxcharge;
    if (this.ratingdesc) this.desc += ` This one has a rating of ${displayEnergy(this.maxcharge)}, and you should not swallow it.`;
    // The subtypes that start empty (cell/empty, high/empty...) and the potato with its own charge
    if (this.type.endsWith("/empty")) this.charge = 0;
    else if (this.isType("/obj/item/stock_parts/cell/potato")) this.charge = 100;
    if (this.isType("/obj/item/stock_parts/cell/emergency_light")) {
      // For naturally depowered areas, emergency light cells start empty
      const A = this.getTurf()?.area;
      if (A && (!A.lightswitch || !A.lightPower)) this.charge = 0;
    }
    this.updateIcon();
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  getCell() {
    return this;
  }

  process() {
    if (this.selfRecharge) this.give(this.chargerate * 0.25);
    else return PROCESS_KILL;
    return undefined;
  }

  override buildOverlays() {
    const o: { icon: string; state: string; layer?: number }[] = [];
    if (this.grownBattery) o.push({ icon: "icons/obj/power.dmi", state: "grown_wires" });
    if (this.isType("/obj/item/stock_parts/cell/infinite/abductor")) return o;
    if (this.charge < 0.01) return o;
    o.push({ icon: this.icon, state: this.charge / this.maxcharge >= 0.995 ? "cell-o2" : "cell-o1" });
    return o;
  }

  /** percent(): the charge as a percentage */
  percent() {
    return (100 * this.charge) / this.maxcharge;
  }

  /** use(): draw from the cell. Fails (and doesn't draw) if there isn't enough */
  override use(amount: number): boolean {
    if (this.isType("/obj/item/stock_parts/cell/infinite")) return true;
    if (this.rigged && amount > 0) {
      this.explode();
      return false;
    }
    if (this.charge < amount) return false;
    this.charge -= amount;
    if (!this.loc?.isType("/obj/machinery/power/apc")) SSblackbox.recordFeedback(FeedbackType.Tally, "cell_used", 1, this.type);
    return true;
  }

  /** give(): recharge the cell. Returns how much it took */
  give(amount: number): number {
    if (this.rigged && amount > 0) {
      this.explode();
      return 0;
    }
    if (this.maxcharge < amount) amount = this.maxcharge;
    const powerUsed = Math.min(this.maxcharge - this.charge, amount);
    this.charge += powerUsed;
    return powerUsed;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.rigged) l.push("<span class='danger'>This power cell seems to be faulty!</span>");
    else l.push(`The charge meter reads ${Math.round(this.percent())}%.`);
    return l;
  }

  /** on_reagent_change(): five units of plasma rig it */
  onReagentChange() {
    this.rigged = this.reagents.has("/datum/reagent/toxin/plasma", 5);
  }

  /** explode(): the bigger the charge, the bigger the bang */
  explode() {
    const T = this.getTurf();
    if (this.charge === 0) return;
    const devastationRange = -1;
    const heavyImpactRange = Math.floor(Math.sqrt(this.charge) / 60);
    const lightImpactRange = Math.floor(Math.sqrt(this.charge) / 30);
    const flashRange = lightImpactRange;
    if (lightImpactRange === 0) {
      this.rigged = false;
      this.corrupt();
      return;
    }
    explosion(T, devastationRange, heavyImpactRange, lightImpactRange, flashRange);
    this.qdel();
  }

  /** corrupt(): halve the charge and the capacity, and sometimes leave it dangerous */
  corrupt() {
    if (this.isType("/obj/item/stock_parts/cell/emproof") || this.isType("/obj/item/stock_parts/cell/beam_rifle")) return;
    this.charge /= 2;
    this.maxcharge = Math.max(this.maxcharge / 2, this.chargerate);
    if (prob(10)) this.rigged = true;
  }

  override empAct(severity: number) {
    if (this.isType("/obj/item/stock_parts/cell/emproof/empty")) return;
    if (this.isType("/obj/item/stock_parts/cell/beam_rifle")) {
      this.charge = clamp(this.charge - 10000 / severity, 0, this.maxcharge);
      return;
    }
    this.charge -= 1000 / severity;
    if (this.charge < 0) this.charge = 0;
  }

  override exAct(severity: number) {
    super.exAct(severity);
    if (this.destroyed) return;
    if (severity === 2) {
      if (prob(50)) this.corrupt();
    } else if (severity === 3) {
      if (prob(25)) this.corrupt();
    }
  }

  override blobAct() {
    this.exAct(1);
  }

  /** get_electrocute_damage() */
  getElectrocuteDamage() {
    if (this.charge >= 1000) return clamp(20 + Math.floor(this.charge / 25000), 20, 195) + rand(-5, 5);
    return 0;
  }

  /** get_part_rating() */
  override getPartRating() {
    return this.rating * this.maxcharge;
  }
}

/** DisplayEnergy() (power.ts has the same helper; cells load before the power core, so they keep their own copy) */
function displayEnergy(units: number) {
  const j = (units * 20 * 0.1) / 0.002;
  const r = (x: number, s: number) => Math.round(x / s) * s;
  if (j < 1000) return `${r(j, 0.1)} J`;
  if (j < 1000000) return `${r(j * 0.001, 0.01)} kJ`;
  if (j < 1000000000) return `${r(j * 0.000001, 0.01)} MJ`;
  return `${r(j * 0.000000001, 0.01)} GJ`;
}

registerType("/obj/item/stock_parts/cell", Cell);
