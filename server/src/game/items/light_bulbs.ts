// Light tubes and bulbs as items (power/lighting.dm /obj/item/light). They shatter when thrown, swung, or stepped on,
// and a syringe with 5u of plasma rigs one to blow when it's switched on in a fixture
import type { Obj } from "../../engine/obj";
import { escapeHtml } from "../../engine/atom";
import { Trait } from "../../engine/traits";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable, ThrownThing } from "../../engine/movable";
import { caltropCrossed } from "../components/caltrop";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { hasGravity } from "../power/gravity";
import { airOf, airUpdate } from "../atmos/air";
import { LIGHT_OK, LIGHT_BROKEN, LIGHT_BURNED } from "../machinery/lights";

const e = escapeHtml;

export class LightBulb extends Item {
  override type = "/obj/item/light";
  status = LIGHT_OK;
  rigged = false;
  /** Number of times switched on */
  switchcount = 0;
  /** How much light it gives off */
  brightness = 2;
  override initialize() {
    super.initialize();
    this.update();
  }
  baseState() {
    return String(resolvedVars(this.type).baseState ?? this.iconState);
  }
  baseName() {
    return String(resolvedVars(this.type).name ?? "light");
  }
  /** update(): icon and description follow the status */
  update() {
    const base = this.baseState();
    if (this.status === LIGHT_BURNED) {
      this.iconState = `${base}-burned`;
      this.desc = `A burnt-out ${this.baseName()}.`;
    } else if (this.status === LIGHT_BROKEN) {
      this.iconState = `${base}-broken`;
      this.desc = `A broken ${this.baseName()}.`;
    } else {
      this.iconState = base;
      this.desc = `A replacement ${this.baseName()}.`;
    }
    this.changed();
  }
  /** shatter() */
  shatter() {
    if (this.status !== LIGHT_OK && this.status !== LIGHT_BURNED) return;
    this.visibleMessage(`<span class='danger'>${e(this.name)} shatters.</span>`, undefined, "<span class='italics'>You hear a small glass object shatter.</span>");
    this.status = LIGHT_BROKEN;
    this.force = 5;
    this.playSound("sound/effects/glasshit.ogg", 75, true);
    if (this.rigged) {
      const air = airOf(this.getTurf());
      if (air) {
        air.add("plasma", 5);
        airUpdate(this);
      }
    }
    this.update();
  }
  /** throw_impact(): it shatters unless caught */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (!super.throwImpact(hit, TT)) this.shatter();
    return false;
  }
  override async attack(target: Mob, user: Mob) {
    if (user.playerOnHelpIntent) return;
    await super.attack(target, user);
    this.shatter();
  }
  override attackObj(O: Obj, user: Mob) {
    if (user.playerOnHelpIntent) return;
    super.attackObj(O, user);
    this.shatter();
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/reagent_containers/syringe")) {
      const r = (item as Item & { reagents?: { has(p: string, n: number): boolean; clear(): void } }).reagents;
      user.toChat(`<span class='notice'>You inject the solution into \\the ${e(this.name)}.</span>`);
      if (r?.has("/datum/reagent/toxin/plasma", 5)) this.rigged = true;
      r?.clear();
      return true;
    }
    return super.attackBy(item, user);
  }
  override crossed(thing: Movable) {
    caltropCrossed(this, thing, this.force);
    if (!(thing instanceof Living) || !hasGravity(this.getTurf())) return;
    this.playSound("sound/effects/glass_step.ogg", thing.hasTrait(Trait.LightStep) ? 30 : 50, true);
    if (this.status === LIGHT_BURNED || this.status === LIGHT_OK) this.shatter();
  }
}

registerType("/obj/item/light", LightBulb);
