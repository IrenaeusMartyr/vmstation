// Backpack tanks, from game/objects/items/tanks/watertank.dm: wear the tank on your back and pull its nozzle into
// your hand; the nozzle only ever sits in the tank or in its wearer's hands. The water tank, the janitor's cleaner
// tank and the operator's tank spray through a mister; the firefighter tank's nozzle is an extinguisher that swaps
// to a resin launcher and a resin foamer. The backpack chemical injector doses its wearer while it's on
import { Effect } from "../effects/effects";
import { world } from "../../engine/world";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import type { Overlay } from "@vmstation/shared";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { ReagentContainer, Spray } from "../reagents/containers";
import { Extinguisher } from "./gear";
import { ItemAction, type ActionItem } from "../action";
import { Human } from "../mobs/human";
import { SSobj } from "../../controllers/subsystems";
import { stepTowards } from "../effects/anomalies";
import { keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import type { Foam } from "../effects/foam";

/** /datum/action/item_action/toggle_mister */
class ToggleMisterAction extends ItemAction {
  override name = "Toggle Mister";
}

/** The nozzles that are really the tank's hose */
interface TankNozzle extends Item {
  tank: WaterTank | null;
}

/** forceMove() for a nozzle (its doMove()): anywhere but its wearer's hands puts it back on the tank */
function nozzleDestination(N: TankNozzle, destination: Atom | null): Atom | null {
  const tank = N.tank;
  if (!tank || !destination) return destination;
  if (destination !== tank.loc || !(destination instanceof Mob)) {
    if (N.loc !== tank && tank.loc instanceof Mob) tank.loc.toChat(N instanceof AtmosNozzle ? "<span class='notice'>The nozzle snaps back onto the tank!</span>" : "<span class='notice'>The mister snaps back onto the watertank.</span>");
    return tank;
  }
  return destination;
}

/** /obj/item/watertank */
export class WaterTank extends Item implements ActionItem {
  override type = "/obj/item/watertank";
  volume = 500;
  reagents!: Reagents;
  noz: TankNozzle | null = null;
  readonly actions: ItemAction[] = [];
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.volume, this, ReagentFlag.OpenContainer);
    this.fillTank();
    this.noz = this.makeNoz();
    this.actions.push(new ToggleMisterAction(this));
  }
  /** What the kind of tank starts with, added in its Initialize() */
  protected fillTank(): void {}
  /** make_noz() */
  protected makeNoz(): TankNozzle {
    return world.spawn<Mister>("/obj/item/reagent_containers/spray/mister", this);
  }
  uiActionClick(user: Mob) {
    this.toggleMister(user);
  }
  /** toggle_mister(): the nozzle into a free hand, or back onto the tank */
  toggleMister(user: Mob) {
    if (!(user instanceof Human)) return;
    if (user.slots.back !== this) {
      user.toChat("<span class='warning'>The watertank must be worn properly to use!</span>");
      return;
    }
    if (user.incapacitated()) return;
    if (!this.noz || this.noz.destroyed) this.noz = this.makeNoz();
    if (this.noz.loc === this) {
      if (!user.putInHands(this.noz)) {
        user.toChat("<span class='warning'>You need a free hand to hold the mister!</span>");
        return;
      }
    } else this.removeNoz();
  }
  /** Toggle Mister, from the Object verbs */
  contextVerbs() {
    return [{ name: "toggle_mister", label: "Toggle Mister" }];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "toggle_mister") this.toggleMister(user);
  }
  /** remove_noz() */
  removeNoz() {
    const N = this.noz;
    if (!N || N.destroyed) return;
    if (N.loc instanceof Mob) N.loc.unequip(N, true);
    N.forceMove(this);
  }
  /** equipped(): the button only on the back; anywhere else the nozzle goes back */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "back") for (const A of this.actions) A.grant(user);
    else {
      for (const A of this.actions) A.remove(user);
      this.removeNoz();
    }
  }
  override dropped(user: Mob) {
    for (const A of this.actions) A.remove(user);
    super.dropped(user);
    this.removeNoz();
  }
  override attackHand(user: Mob) {
    if (user instanceof Human && user.slots.back === this) {
      this.toggleMister(user);
      return true;
    }
    return super.attackHand(user);
  }
  override attackBy(W: Item, user: Mob) {
    if (W === this.noz) {
      this.removeNoz();
      return true;
    }
    return super.attackBy(W, user);
  }
  override destroy() {
    this.noz?.qdel();
    this.noz = null;
    for (const A of this.actions.splice(0)) A.qdel();
    super.destroy();
  }
}

/** /obj/item/reagent_containers/spray/mister: a spray bottle that is really the tank's hose */
export class Mister extends Spray implements TankNozzle {
  override type = "/obj/item/reagent_containers/spray/mister";
  tank: WaterTank | null = null;
  override initialize() {
    super.initialize();
    if (!(this.loc instanceof WaterTank)) {
      this.qdel();
      return;
    }
    this.tank = this.loc;
    // This mister is just a proxy for the tank's reagents
    this.reagents = this.tank.reagents;
  }
  override attackSelf(_user: Mob) {}
  override forceMove(dest: Atom | null): boolean {
    return super.forceMove(nozzleDestination(this, dest));
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    // So you don't fill it with mutagen and then blast yourself in the face
    if (target.loc === this.loc) return;
    super.afterAttack(target, user, proximity);
  }
}

/** /obj/item/watertank/janitor */
export class JanitorWaterTank extends WaterTank {
  override type = "/obj/item/watertank/janitor";
  protected override fillTank() {
    this.reagents.add("/datum/reagent/space_cleaner", 500);
  }
  protected override makeNoz(): TankNozzle {
    return world.spawn<Mister>("/obj/item/reagent_containers/spray/mister/janitor", this);
  }
}
/** /obj/item/reagent_containers/spray/mister/janitor: five units a spray, ten with the nozzle off */
export class JanitorMister extends Mister {
  override type = "/obj/item/reagent_containers/spray/mister/janitor";
  override attackSelf(user: Mob) {
    this.amountPerTransferFromThis = this.amountPerTransferFromThis === 10 ? 5 : 10;
    user.toChat(`<span class='notice'>You ${this.amountPerTransferFromThis === 10 ? "remove" : "fix"} the nozzle. You'll now use ${this.amountPerTransferFromThis} units per spray.</span>`);
  }
}

/** The firefighter nozzle's modes */
export enum NozzleMode {
  Extinguisher = 0,
  ResinLauncher = 1,
  ResinFoam = 2,
}

/** /obj/item/watertank/atmos */
export class AtmosWaterTank extends WaterTank {
  override type = "/obj/item/watertank/atmos";
  protected override fillTank() {
    this.reagents.add("/datum/reagent/water", 200);
  }
  protected override makeNoz(): TankNozzle {
    return world.spawn<AtmosNozzle>("/obj/item/extinguisher/mini/nozzle", this);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.iconState = "waterbackpackatmos";
    if (this.noz instanceof AtmosNozzle) this.noz.nozzleMode = NozzleMode.Extinguisher;
  }
}

/** /obj/item/extinguisher/mini/nozzle: extinguisher, resin launcher, resin foamer */
export class AtmosNozzle extends Extinguisher implements TankNozzle {
  override type = "/obj/item/extinguisher/mini/nozzle";
  tank: WaterTank | null = null;
  nozzleMode = NozzleMode.Extinguisher;
  /** How many foam batches are being synthesized */
  metalSynthesisCooldown = 0;
  resinCooldown = false;
  override initialize() {
    super.initialize();
    if (!(this.loc instanceof WaterTank)) {
      this.qdel();
      return;
    }
    this.tank = this.loc;
    this.reagents = this.tank.reagents;
    this.maxWater = this.tank.volume;
  }
  override forceMove(dest: Atom | null): boolean {
    return super.forceMove(nozzleDestination(this, dest));
  }
  override attackSelf(user: Mob) {
    const tank = this.tank;
    if (!tank) return;
    switch (this.nozzleMode) {
      case NozzleMode.Extinguisher:
        this.nozzleMode = NozzleMode.ResinLauncher;
        tank.iconState = "waterbackpackatmos_1";
        user.toChat("Swapped to resin launcher");
        return;
      case NozzleMode.ResinLauncher:
        this.nozzleMode = NozzleMode.ResinFoam;
        tank.iconState = "waterbackpackatmos_2";
        user.toChat("Swapped to resin foamer");
        return;
      case NozzleMode.ResinFoam:
        this.nozzleMode = NozzleMode.Extinguisher;
        tank.iconState = "waterbackpackatmos_0";
        user.toChat("Swapped to water extinguisher");
        return;
    }
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    if (this.nozzleMode === NozzleMode.Extinguisher) {
      super.afterAttack(target, user, proximity);
      return;
    }
    const adj = user.adjacent(target);
    if (adj) this.attemptRefill(target, user);
    if (this.nozzleMode === NozzleMode.ResinLauncher) {
      // So you don't blast yourself trying to refill the tank
      if (adj) return;
      void this.launchResin(target, user);
      return;
    }
    if (!adj || !target.isTurf()) return;
    if (target.contents.some((S) => S.isType("/obj/effect/particle_effect/foam/metal/resin") || S.isType("/obj/structure/foamedmetal/resin"))) {
      user.toChat("<span class='warning'>There's already resin here!</span>");
      return;
    }
    if (this.metalSynthesisCooldown < 500) {
      const F = world.spawn<Foam>("/obj/effect/particle_effect/foam/metal/resin", target);
      F.amount = 0;
      this.metalSynthesisCooldown++;
      this.addTimer(() => this.metalSynthesisCooldown--, 10000);
    } else user.toChat("<span class='warning'>Resin foam mix is still being synthesized...</span>");
  }
  /** The resin launcher: a container flies five tiles at the target and bursts into foam */
  private async launchResin(target: Atom, user: Mob) {
    const R = this.reagents;
    if (R.total < 100) {
      user.toChat("<span class='warning'>You need at least 100 units of water to use the resin launcher!</span>");
      return;
    }
    if (this.resinCooldown) {
      user.toChat("<span class='warning'>Resin launcher is still recharging...</span>");
      return;
    }
    this.resinCooldown = true;
    R.removeAny(100);
    const A = world.spawn<ResinContainer>("/obj/effect/resin_container", this.getTurf());
    log(LogCategory.Game, `${keyName(user)} used Resin Launcher at ${user.getTurf()?.area.name} (${user.x}, ${user.y}, ${user.z}).`);
    this.playSound("sound/items/syringeproj.ogg", 40, true);
    for (let a = 0; a < 5; a++) {
      stepTowards(A, target, true);
      await new Promise<void>((r) => this.addTimer(r, 200));
    }
    A.smoke();
    this.addTimer(() => (this.resinCooldown = false), 10000);
  }
}

/** /obj/effect/resin_container */
export class ResinContainer extends Effect {
  override type = "/obj/effect/resin_container";
  /** Smoke(): four tiles' worth of resin foam */
  smoke() {
    const S = world.spawn<Foam>("/obj/effect/particle_effect/foam/metal/resin", this.getTurf());
    S.amount = 4;
    this.playSound("sound/effects/bamf.ogg", 100, true);
    this.qdel();
  }
}

/** /obj/item/watertank/op: the operator's cocktail */
export class OpWaterTank extends WaterTank {
  override type = "/obj/item/watertank/op";
  protected override fillTank() {
    this.reagents.add("/datum/reagent/toxin/mutagen", 350);
    this.reagents.add("/datum/reagent/napalm", 125);
    this.reagents.add("/datum/reagent/fuel", 125);
    this.reagents.add("/datum/reagent/clf3", 300);
    this.reagents.add("/datum/reagent/cryptobiolin", 350);
    this.reagents.add("/datum/reagent/toxin/plasma", 250);
    this.reagents.add("/datum/reagent/consumable/condensedcapsaicin", 500);
  }
  protected override makeNoz(): TankNozzle {
    return world.spawn<Mister>("/obj/item/reagent_containers/spray/mister/op", this);
  }
}

/** /datum/action/item_action/activate_injector */
class ActivateInjectorAction extends ItemAction {
  override name = "Activate Injector";
}

/** /obj/item/reagent_containers/chemtank: injects its wearer a little at a time, five units' effect for each one used */
export class ChemTank extends ReagentContainer implements ActionItem {
  override type = "/obj/item/reagent_containers/chemtank";
  on = false;
  /** Five units' worth for each one taken out */
  usageRatio = 5;
  injectionAmount = 1;
  readonly actions: ItemAction[] = [];
  override initialize() {
    super.initialize();
    this.actions.push(new ActivateInjectorAction(this));
  }
  uiActionClick(user: Mob) {
    this.toggleInjection(user);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "back") for (const A of this.actions) A.grant(user);
    else for (const A of this.actions) A.remove(user);
  }
  override dropped(user: Mob) {
    for (const A of this.actions) A.remove(user);
    super.dropped(user);
  }
  /** toggle_injection() */
  toggleInjection(user: Mob) {
    if (!(user instanceof Human)) return;
    if (user.slots.back !== this) {
      user.toChat("<span class='warning'>The chemtank needs to be on your back before you can activate it!</span>");
      return;
    }
    if (this.on) this.turnOff();
    else this.turnOn();
  }
  /** update_filling(): ten, fifty or a hundred percent, in the reagents' colour */
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (!this.reagents?.total) return o;
    o.push(this.filling("backpack"));
    return o;
  }
  private filling(base: string): Overlay {
    const percent = Math.round((this.reagents.total / this.volume) * 100);
    const level = percent <= 15 ? "-10" : percent <= 60 ? "50" : "100";
    return { icon: "icons/obj/reagentfillings", state: base + level, color: this.reagents.mixColor() };
  }
  /** worn_overlays(): the same on its wearer's back */
  wornOverlays(layer = 0): Overlay[] {
    return this.reagents?.total ? [{ ...this.filling("backpackmob"), layer: layer + 0.003 }] : [];
  }
  turnOn() {
    this.on = true;
    SSobj.processing.add(this);
    if (this.loc instanceof Mob) this.loc.toChat(`<span class='notice'>${e(this.name)} turns on.</span>`);
  }
  turnOff() {
    this.on = false;
    SSobj.processing.delete(this);
    if (this.loc instanceof Mob) this.loc.toChat(`<span class='notice'>${e(this.name)} turns off.</span>`);
  }
  process() {
    const user = this.loc;
    if (!(user instanceof Human) || !this.reagents.total || user.slots.back !== this) {
      this.turnOff();
      return;
    }
    const usedAmount = this.injectionAmount / this.usageRatio;
    this.reagents.reaction(user, ReagentMethod.Inject, this.injectionAmount, false);
    this.reagents.transferTo(user.reagents, usedAmount, this.usageRatio);
    this.updateIcon();
    user.updateIcon();
  }
}

registerType("/obj/item/watertank", WaterTank);
registerType("/obj/item/watertank/janitor", JanitorWaterTank);
registerType("/obj/item/watertank/atmos", AtmosWaterTank);
registerType("/obj/item/watertank/op", OpWaterTank);
registerType("/obj/item/reagent_containers/spray/mister", Mister);
registerType("/obj/item/reagent_containers/spray/mister/janitor", JanitorMister);
registerType("/obj/item/extinguisher/mini/nozzle", AtmosNozzle);
registerType("/obj/effect/resin_container", ResinContainer);
registerType("/obj/item/reagent_containers/chemtank", ChemTank);
