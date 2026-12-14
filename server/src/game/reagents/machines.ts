// The big tanks (water, fuel); the chemistry machines are in chemistry_machinery/, re-exported here.
export { ChemDispenser } from "./chemistry_machinery/chem_dispenser";
export { ChemMaster, CondiMaster } from "./chemistry_machinery/chem_master";
import { logBomber } from "../../admin/secrets_logs";
import { ReagentFlag } from "./reagent_flags";
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import type { Overlay } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Structure } from "../objects/structures";
import type { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import type { UIHost } from "../ui";
import { openUI } from "../ui";
import { Reagents, REAGENTS, reagentName } from "./holder";
import { ReagentMethod } from "./reagent";
import { ReagentContainer, GlassContainer, Snack } from "./containers";
import { log, LogCategory } from "../../log";
import { clamp, prob, pTheir } from "../util";

const FUEL = "/datum/reagent/fuel";
import { explosion } from "../explosion";
import { SimpleSupplyPlumbing, TankPlumbing, plumbingOf } from "../plumbing/plumbing";

/** Water tanks, fuel tanks, beer kegs, pepper spray refillers... */
export class ReagentDispenserTank extends Structure {
  override type = "/obj/structure/reagent_dispensers";
  /** blob_act(): fuel tanks explode and beer kegs burst */
  override blobAct() {
    if (this.isType("/obj/structure/reagent_dispensers/fueltank")) this.boom();
    else if (this.isType("/obj/structure/reagent_dispensers/beerkeg")) {
      const t = this.getTurf();
      if (t) explosion(t, 0, 3, 5, 7, true);
      if (!this.destroyed) this.qdel();
    }
    return undefined;
  }
  tankVolume = 1000;
  reagentId: string | null = "/datum/reagent/water";
  reagents!: Reagents;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.tankVolume, this, ReagentFlag.Drainable | ReagentFlag.AmountVisible);
    if (this.reagentId) this.reagents.add(this.reagentId, this.tankVolume);
  }
  /** tesla_act(): a fuel tank extends the zap, then goes up */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<import("../../engine/atom").Atom>) {
    super.teslaAct(power, teslaFlags, shockedTargets);
    if (this.isType("/obj/structure/reagent_dispensers/fueltank")) this.boom();
  }
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    if (this.isType("/obj/structure/reagent_dispensers/fueltank")) {
      this.boom();
      return;
    }
    super.exAct(severity, target);
  }
  override fireAct() {
    if (this.isType("/obj/structure/reagent_dispensers/fueltank")) this.boom();
  }
  /** The fuel tank go boom. Classic */
  boom() {
    if (this.destroyed) return;
    const t = this.getTurf();
    log(LogCategory.Game, `fuel tank exploded at ${t?.x},${t?.y}`);
    this.qdel();
    if (t) explosion(t, 0, 1, 5, null, true, false, 5);
  }
  /** fueltank/attackby(): an unlit welder is refilled, a lit one sets the tank off */
  override attackBy(I: Item, user: Mob) {
    if (!this.isType("/obj/structure/reagent_dispensers/fueltank") || I.toolBehaviour !== "welder") return super.attackBy(I, user);
    if (!this.reagents.has(FUEL)) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is out of fuel!</span>`);
      return true;
    }
    const W = I as Item & { welding: boolean; maxFuel: number; reagents: Reagents };
    if (!W.welding) {
      if (W.reagents.has(FUEL, W.maxFuel)) {
        user.toChat(`<span class='warning'>Your ${escapeHtml(W.name)} is already full!</span>`);
        return true;
      }
      this.reagents.transferTo(W.reagents, W.maxFuel);
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} refills ${pTheir(user)} ${escapeHtml(W.name)}.</span>`, `<span class='notice'>You refill ${escapeHtml(W.name)}.</span>`);
      this.playSound("sound/effects/refill.ogg", 50, true);
      W.updateIcon();
    } else {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} catastrophically fails at refilling ${pTheir(user)} ${escapeHtml(W.name)}!</span>`, "<span class='userdanger'>That was stupid of you.</span>");
      log(LogCategory.Game, `${user.userkey ?? user.name} detonated a fuel tank via welding tool`);
      this.boom();
    }
    return true;
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    // wasn't deleted by the projectile's effects
    if (this.isType("/obj/structure/reagent_dispensers/fueltank") && !this.destroyed && !P.nodamage && (P.damageType === "fire" || P.damageType === "brute")) {
      logBomber(`${(P.firer instanceof Mob ? P.firer.userkey : null) ?? "?"} detonated a ${this.name} via projectile at (${this.x},${this.y},${this.z})`);
      this.boom();
    }
    return r;
  }
}

/** The stationary plumbed water tank: wrenched down it supplies the ducts */
export class PlumbedReagentDispenser extends ReagentDispenserTank {
  override type = "/obj/structure/reagent_dispensers/plumbed";
  override initialize() {
    super.initialize();
    this.addPlumbing();
  }
  /** ComponentInitialize() */
  protected addPlumbing() {
    new SimpleSupplyPlumbing(this);
  }
  override wrenchAct(user: Mob, I: Item): boolean {
    super.wrenchAct(user, I);
    void this.defaultUnfastenWrench(user, I);
    return true;
  }
  override destroy() {
    plumbingOf(this)?.remove();
    super.destroy();
  }
}

/** The stationary storage tank: starts empty, takes from the ducts on one side and gives on the other */
export class PlumbedStorageTank extends PlumbedReagentDispenser {
  override type = "/obj/structure/reagent_dispensers/plumbed/storage";
  protected override addPlumbing() {
    new TankPlumbing(this);
  }
}

/** Prison tofu, from the issue list: it used to be flagged GROSS (instant disgust + vomiting).
 * Now its just bland and sad, which is what prison food should be */
export class PrisonTofu extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/tofu/prison";
  override initialize() {
    super.initialize();
    this.foodtype = 0;
    this.tastes = { "bland, slightly soggy tofu": 1 };
    this.desc = "A soggy block of prison tofu. Bland, but it won't make you sick.";
  }
}

registerType("/obj/structure/reagent_dispensers", ReagentDispenserTank);
registerType("/obj/structure/reagent_dispensers/plumbed", PlumbedReagentDispenser);
registerType("/obj/structure/reagent_dispensers/plumbed/storage", PlumbedStorageTank);
registerType("/obj/item/reagent_containers/food/snacks/tofu/prison", PrisonTofu);
void GlassContainer;
export { ChemHeater } from "./chemistry_machinery/chem_heater";
export { ChemSynthesizer } from "./chemistry_machinery/chem_synthesizer";
export { ReagentGrinder } from "./chemistry_machinery/reagentgrinder";
export { SmokeMachine } from "./chemistry_machinery/smoke_machine";
