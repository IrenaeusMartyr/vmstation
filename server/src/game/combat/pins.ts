// Firing pins, from modules/projectiles/pins.dm (plus the abductor pin from abduction_gear.dm). Every gun is built
// with its type's pin inside it (combat/weapons.ts), and the pin decides whether the trigger works for whoever
// is pulling it. Some pins can be swapped out by any other pin; the clown pin forces its way in regardless.
// A failed check shows the pin's message, and the self-destructing pins blow the gun up.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { EMAGGED } from "../../engine/obj";
import { Human, Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { Gun } from "./weapons";
import { explosion } from "../explosion";
import { implantsOf } from "../items/implants";

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

export class FiringPin extends Item {
  override type = "/obj/item/firing_pin";
  failMessage = "<span class='warning'>INVALID USER.</span>";
  /** Explode when the user check fails */
  selfdestruct = 0;
  /** Can forcefully replace other pins */
  forceReplace = 0;
  /** Can be replaced by any pin */
  pinRemoveable = 0;
  get gun(): Gun | null {
    return this.loc instanceof Gun && this.loc.pin === this ? this.loc : null;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Gun)) return;
    const G = target;
    if (G.pin && (this.forceReplace || (G.pin as FiringPin).pinRemoveable)) {
      const old = G.pin as FiringPin;
      old.gunRemove(user);
      old.forceMove(G.getTurf());
      user.toChat(`<span class='notice'>You remove ${e(G.name)}'s old pin.</span>`);
    }
    if (!G.pin) {
      if (!user.unequip(this, true)) return;
      this.gunInsert(user, G);
      user.toChat(`<span class='notice'>You insert ${e(this.name)} into ${e(G.name)}.</span>`);
    } else user.toChat("<span class='notice'>This firearm already has a firing pin installed.</span>");
  }
  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    user?.toChat("<span class='notice'>You override the authentication mechanism.</span>");
    return true;
  }
  gunInsert(_user: Mob | null, G: Gun) {
    this.forceMove(G);
    G.pin = this;
  }
  gunRemove(_user: Mob | null) {
    const g = this.gun;
    if (g) g.pin = null;
  }
  pinAuth(_user: Mob): boolean {
    return true;
  }
  authFail(user: Mob) {
    user.toChat(this.failMessage);
    if (!this.selfdestruct) return;
    const g = this.gun;
    user.toChat("<span class='danger'>SELF-DESTRUCTING...</span><br>");
    user.toChat(`<span class='userdanger'>${e(g?.name ?? this.name)} explodes!</span>`);
    const t = (g ?? this).getTurf();
    if (t) explosion(t, -1, 0, 2, 3);
    g?.qdel();
  }
  override destroy() {
    this.gunRemove(null);
    super.destroy();
  }
}

/** Test pin: only near a firing range's magnetic controller */
export class TestRangePin extends FiringPin {
  override type = "/obj/item/firing_pin/test_range";
  override pinAuth(user: Mob) {
    if (!(user instanceof Living)) return false;
    for (const t of world.turfsInRange(user, 3)) if (t.contents.some((c) => c.isType("/obj/machinery/magnetic_controller"))) return true;
    return false;
  }
}

/** Implant pins: the user needs a particular implant */
export class ImplantPin extends FiringPin {
  override type = "/obj/item/firing_pin/implant";
  reqImplant: string | null = null;
  override pinAuth(user: Mob) {
    const req = pathOf(this.reqImplant);
    if (!req || !(user instanceof Human)) return false;
    return implantsOf(user).some((i) => i.type === req);
  }
}

/** The honk pin: never fires, always honks. It forces its way into any gun */
export class ClownPin extends FiringPin {
  override type = "/obj/item/firing_pin/clown";
  override pinAuth(_user: Mob) {
    this.playSound("sound/items/bikehorn.ogg", 50, true);
    return false;
  }
}
/** The ultra-honk pin: only clumsy people and clowns can fire it, and the gun stops caring who's clumsy */
export class UltraClownPin extends ClownPin {
  override type = "/obj/item/firing_pin/clown/ultra";
  override pinAuth(user: Mob) {
    this.getTurf()?.playSound("sound/items/bikehorn.ogg", 50, true);
    const clumsy = user instanceof Living && user.hasTrait(Trait.Clumsy);
    return clumsy || (user instanceof Human && user.job === "Clown");
  }
  override gunInsert(user: Mob | null, G: Gun) {
    super.gunInsert(user, G);
    G.clumsyCheck = false;
  }
  override gunRemove(user: Mob | null) {
    const g = this.gun;
    if (g) g.clumsyCheck = true;
    super.gunRemove(user);
  }
}

/** DNA-keyed pin: the first person to try it (or whoever it's pressed against) owns it */
export class DnaPin extends FiringPin {
  override type = "/obj/item/firing_pin/dna";
  uniqueEnzymes: string | null = null;
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (proximity && target instanceof Carbon) {
      const dna = (target as Carbon & { dnaUE?: string }).dnaUE;
      if (dna) {
        this.uniqueEnzymes = dna;
        user.toChat("<span class='notice'>DNA-LOCK SET.</span>");
      }
    }
  }
  override pinAuth(user: Mob) {
    const dna = (user as Mob & { dnaUE?: string }).dnaUE;
    return !!dna && dna === this.uniqueEnzymes;
  }
  override authFail(user: Mob) {
    if (!this.uniqueEnzymes) {
      const dna = (user as Mob & { dnaUE?: string }).dnaUE;
      if (dna) {
        this.uniqueEnzymes = dna;
        user.toChat("<span class='notice'>DNA-LOCK SET.</span>");
      }
    } else super.authFail(user);
  }
}

/** Laser tag pins: you have to be wearing your team's vest */
export class TagPin extends FiringPin {
  override type = "/obj/item/firing_pin/tag";
  suitRequirement: string | null = null;
  tagcolor = "";
  override pinAuth(user: Mob) {
    const req = pathOf(this.suitRequirement);
    if (user instanceof Human && req && user.slots.wear_suit?.isType(req)) return true;
    user.toChat(`<span class='warning'>You need to be wearing ${this.tagcolor} laser tag armor!</span>`);
    return false;
  }
}

/** abduction_gear.dm: only abductors can use alien guns */
export class AbductorPin extends FiringPin {
  override type = "/obj/item/firing_pin/abductor";
  override pinAuth(user: Mob) {
    return user instanceof Human && user.speciesId === "abductor";
  }
}

/** gun/unlock() for callers that only have an Item */
export function unlockGun(gun: Item) {
  if (gun instanceof Gun) gun.unlock();
}

registerType("/obj/item/firing_pin", FiringPin);
registerType("/obj/item/firing_pin/test_range", TestRangePin);
registerType("/obj/item/firing_pin/implant", ImplantPin);
registerType("/obj/item/firing_pin/clown", ClownPin);
registerType("/obj/item/firing_pin/clown/ultra", UltraClownPin);
registerType("/obj/item/firing_pin/dna", DnaPin);
registerType("/obj/item/firing_pin/tag", TagPin);
registerType("/obj/item/firing_pin/abductor", AbductorPin);
