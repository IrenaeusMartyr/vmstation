// Service odds and ends from the original that had no behaviour yet:
//  - soda cans (food_and_drinks/drinks/drinks.dm): pop the tab before drinking, crush an empty one on your forehead,
//    shots burst them
//  - cream pies (food/snacks_pie.dm): thrown, they splat on whoever they hit and leave them creamed until washed
import { BulletAct } from "../../engine/atom";
import { ReagentFlag } from "../reagents/reagent_flags";
import type { Projectile } from "../combat/weapons";
import type { Item } from "../../engine/item";
import type { ThrownThing } from "../../engine/movable";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { SuicideDamage } from "../../engine/item";
import { resolvedVars } from "../../engine/typetree";
import { Drink, Snack } from "../reagents/containers";
import { ReagentMethod } from "../reagents/reagent";
import { Human } from "../mobs/human";
import { addMoodEvent } from "../mood";
import { pick, rand, pTheyre, getEdgeTargetTurf } from "../util";
import { ALL_DIRS } from "@vmstation/shared";

const e = escapeHtml;

export class SodaCan extends Drink {
  override type = "/obj/item/reagent_containers/food/drinks/soda_cans";
  /** open_soda() */
  openSoda(user: Mob | null) {
    user?.toChat(`You pull back the tab of ${e(this.name)} with a satisfying pop.`);
    this.reagents.flags |= ReagentFlag.OpenContainer;
    this.playSound("can_open", 50, true);
    this.spillable = true;
  }
  override attackSelf(user: Mob) {
    if (!this.isDrainable()) this.openSoda(user);
  }
  /** suicide_act(): one big sip, some old-timer's talk, and the young die of it */
  override async suicideAct(H: Mob): Promise<SuicideDamage> {
    const wait = (ms: number) => new Promise<void>((r) => H.addTimer(r, ms));
    if (!this.reagents.total) {
      H.visibleMessage(`<span class='warning'>${e(H.name)} is trying to take a big sip from ${e(this.name)}... The can is empty!</span>`);
      return SuicideDamage.Shame;
    }
    if (!this.isDrainable()) {
      this.openSoda(null);
      await wait(1000);
    }
    H.visibleMessage(`<span class='suicide'>${e(H.name)} takes a big sip from ${e(this.name)}! It looks like ${pTheyre(H)} trying to commit suicide!</span>`);
    H.playSound("sound/items/drink.ogg", 80, true);
    // A big sip
    if (H instanceof Human) this.reagents.transferTo(H.reagents, this.reagents.total);
    await wait(500);
    H.say(pick(["Now, Outbomb Cuban Pete, THAT was a game.", "All these new fangled arcade games are too slow. I prefer the classics.", "They don't make 'em like Orion Trail anymore.", "You know what they say. Worst day of spess carp fishing is better than the best day at work.", "They don't make 'em like good old fashioned singularity engines anymore."]));
    if (H instanceof Human && H.age >= 30) {
      H.stun(5000);
      await wait(5000);
      H.playSound("sound/items/drink.ogg", 80, true);
      H.say(pick(["Another day, another dollar.", "I wonder if I should hold?", "Diversifying is for young'ns.", "Yeap, times were good back then."]));
      return SuicideDamage.ManualNonlethal;
    }
    // Dramatic pause
    await wait(2000);
    return SuicideDamage.Tox;
  }
  override async attack(target: Mob, user: Mob) {
    // Crushing an empty can on your forehead
    if (target === user && !this.reagents.total && user.intent === Intent.Harm && user.zoneSelected === "head") {
      user.visibleMessage(`<span class='warning'>${e(user.name)} crushes the can of ${e(this.name)} on their forehead!</span>`, `<span class='notice'>You crush the can of ${e(this.name)} on your forehead.</span>`);
      user.playSound("sound/weapons/pierce.ogg", rand(10, 50), true);
      const can = world.spawn<Atom>("/obj/item/trash/can", user.getTurf());
      can.iconState = this.iconState;
      this.qdel();
      return;
    }
    return super.attack(target, user);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    if (!P.nodamage && P.damageType === "brute" && !this.destroyed) {
      const crushedCan = world.spawn<Item>("/obj/item/trash/can", this.loc);
      crushedCan.iconState = this.iconState;
      const throwTarget = getEdgeTargetTurf(crushedCan, pick(ALL_DIRS));
      if (throwTarget) crushedCan.throwAt(throwTarget, rand(1, 2), 7, null);
      this.qdel();
      return false;
    }
    return r;
  }
}

export class CreamPie extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/pie/cream";
  stunning = true;
  /** throw_impact(): it splats unless caught */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hit, TT);
    if (!caught) this.splat(hit);
    return caught;
  }
  /** splat() */
  splat(hit: Atom) {
    if (this.loc && !this.loc.isTurf()) return; // someone caught us!
    const t = hit.getTurf();
    if (t) world.spawn("/obj/effect/decal/cleanable/food/pie_smudge", t);
    if (this.reagents?.total) this.reagents.reaction(hit, ReagentMethod.Touch);
    if (hit instanceof Human) {
      if (this.stunning) hit.paralyze(2000);
      hit.eyeBlurry = Math.max(hit.eyeBlurry, 1);
      hit.visibleMessage(`<span class='warning'>${e(hit.name)} is creamed by ${e(this.name)}!</span>`, `<span class='userdanger'>You've been creamed by ${e(this.name)}!</span>`);
      hit.playSound("desceration", 50, true);
      // one layer at a time
      if (!hit.creamed) {
        hit.creamed = true;
        hit.updateIcon();
        addMoodEvent(hit, "creampie", "/datum/mood_event/creampie");
      }
    }
    this.qdel();
  }
  override initialize() {
    super.initialize();
    this.stunning = resolvedVars(this.type).stunning !== false;
  }
}
world.events.on("humanOverlays", (h: Human, o: { icon: string; state: string; layer?: number }[]) => {
  if (h.creamed) o.push({ icon: "icons/effects/creampie", state: h.speciesId === "lizard" ? "creampie_lizard" : "creampie_human", layer: 30 });
});
// Washing (showers, soap, space cleaner) takes the cream off: wash_cream()
world.events.on("cleanAct", (a: Atom) => {
  if (a instanceof Human) a.washCream();
});

/** soda_cans/lemon_lime: the vending machine calls it orange soda */
export class LemonLimeCan extends SodaCan {
  override type = "/obj/item/reagent_containers/food/drinks/soda_cans/lemon_lime";
  override initialize() {
    super.initialize();
    this.name = "lemon-lime soda";
  }
}

registerType("/obj/item/reagent_containers/food/drinks/soda_cans", SodaCan);
registerType("/obj/item/reagent_containers/food/drinks/soda_cans/lemon_lime", LemonLimeCan);
registerType("/obj/item/reagent_containers/food/snacks/pie/cream", CreamPie);
