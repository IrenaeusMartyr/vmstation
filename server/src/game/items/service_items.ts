// Service odds and ends from the original that had no behaviour yet:
//  - soda cans (food_and_drinks/drinks/drinks.dm): pop the tab before drinking, crush an empty one on your forehead,
//    shots burst them
//  - cream pies (food/snacks_pie.dm): thrown, they splat on whoever they hit and leave them creamed until washed
import type { ThrownThing } from "../../engine/movable";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Drink, Snack } from "../reagents/containers";
import { ReagentMethod } from "../reagents/reagent";
import { Human } from "../mobs/human";
import { addMoodEvent } from "../mood";
import { rand } from "../util";

const e = escapeHtml;
const DRAINABLE = 1 << 3;
const OPENCONTAINER = (1 << 2) | (1 << 3) | (1 << 4);

export class SodaCan extends Drink {
  override type = "/obj/item/reagent_containers/food/drinks/soda_cans";
  /** open_soda() */
  openSoda(user: Mob | null) {
    user?.toChat(`You pull back the tab of ${e(this.name)} with a satisfying pop.`);
    this.reagentFlags |= OPENCONTAINER;
    this.playSound("can_open", 50, true);
    this.spillable = true;
  }
  override attackSelf(user: Mob) {
    if (!(this.reagentFlags & DRAINABLE)) this.openSoda(user);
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
  override bulletAct(proj: Atom) {
    const p = proj as Atom & { nodamage?: boolean; damageType?: string; damtype?: string };
    const r = super.bulletAct(proj);
    if (!p.nodamage && (p.damageType ?? p.damtype ?? "brute") === "brute" && !this.destroyed) {
      const t = this.getTurf();
      if (t) {
        const can = world.spawn<Atom & { throwAt(t: Atom, r: number, s: number, th: Atom | null): boolean }>("/obj/item/trash/can", t);
        can.iconState = this.iconState;
        const far = world.turfAt(t.x + rand(-2, 2), t.y + rand(-2, 2), t.z);
        if (far) can.throwAt(far, rand(1, 2), 7, null);
      }
      this.qdel();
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
      if (this.stunning) hit.paralyze(20);
      hit.eyeBlurry = Math.max(hit.eyeBlurry, 1);
      hit.visibleMessage(`<span class='warning'>${e(hit.name)} is creamed by ${e(this.name)}!</span>`, `<span class='userdanger'>You've been creamed by ${e(this.name)}!</span>`);
      hit.playSound("desceration", 50, true);
      if (!creamed.has(hit)) {
        creamed.add(hit);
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
/** H.creamed: one layer at a time, until they wash it off */
export const creamed = new WeakSet<Human>();
world.events.on("humanOverlays", (h: Human, o: { icon: string; state: string; layer?: number }[]) => {
  if (creamed.has(h)) o.push({ icon: "icons/effects/creampie", state: h.speciesId === "lizard" ? "creampie_lizard" : "creampie_human", layer: 30 });
});
// Washing (showers, soap, space cleaner) takes the cream off: wash_cream()
world.events.on("cleanAct", (a: Atom) => {
  if (a instanceof Human && creamed.delete(a)) a.updateIcon();
});

registerType("/obj/item/reagent_containers/food/drinks/soda_cans", SodaCan);
registerType("/obj/item/reagent_containers/food/snacks/pie/cream", CreamPie);
