// Barricades, from game/machinery/deployable.dm: chest-high cover that stops most bullets, wooden plank barricades
// you can board up into a wall, sandbags, the deployable security barrier and the barrier grenade that throws them
// down in a line.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { Structure } from "./structures";
import type { Stack } from "../items/items";
import { Carbon } from "../mobs/human";
import { Grenade, Projectile } from "../combat/weapons";
import { prob } from "../util";

const METAL = 1;
const WOOD = 2;
const SAND = 3;

export class Barricade extends Structure {
  override type = "/obj/structure/barricade";
  override density = true;
  override anchored = true;
  override maxIntegrity = 100;
  /** How many projectiles get past the cover. Lower means stronger cover */
  projPassRate = 50;
  barMaterial = METAL;
  /** CanPass(): bullets fly over sometimes, and always from right behind it */
  override canPass(mover: Movable) {
    if (mover.getTurf()?.contents.some((c) => c instanceof Barricade)) return true;
    if (mover instanceof Projectile) {
      if (!this.anchored) return true;
      const firer = mover.firer;
      if (firer && world.adjacent(this, firer)) return true;
      return prob(this.projPassRate);
    }
    return !this.density;
  }
  /** make_debris() */
  makeDebris() {}
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) this.makeDebris();
    super.deconstruct(disassembled);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("welder") && user.intent !== Intent.Harm && this.barMaterial === METAL) {
      void this.repair(item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** A welder patches metal ones up, twenty points at a time */
  private async repair(welder: Item, user: Mob) {
    if (this.objIntegrity >= this.maxIntegrity || !welder.toolStartCheck(user)) return;
    user.toChat(`<span class='notice'>You begin repairing ${e(this.name)}...</span>`);
    if (await welder.useTool(this, user, 4000, 40)) this.objIntegrity = Math.min(this.objIntegrity + 20, this.maxIntegrity);
  }
}
registerType("/obj/structure/barricade", Barricade);

export class WoodenBarricade extends Barricade {
  override type = "/obj/structure/barricade/wooden";
  override barMaterial = WOOD;
  dropAmount = 3;
  override makeDebris() {
    world.spawn("/obj/item/stack/sheet/mineral/wood", this.getTurf(), { amount: this.dropAmount });
  }
  /** Five planks board it up into a wall */
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/sheet/mineral/wood")) {
      const planks = item as Stack;
      if (planks.amount < 5) {
        user.toChat("<span class='warning'>You need at least five wooden planks to make a wall!</span>");
        return true;
      }
      user.toChat(`<span class='notice'>You start adding ${e(item.name)} to ${e(this.name)}...</span>`);
      void user.doAfter(5000, this).then((ok) => {
        if (!ok || this.destroyed || !planks.use(5)) return;
        const t = this.getTurf();
        this.qdel();
        t?.changeTurf("/turf/closed/wall/mineral/wood/nonmetal");
      });
      return true;
    }
    return super.attackBy(item, user);
  }
}
registerType("/obj/structure/barricade/wooden", WoodenBarricade);

export class Sandbags extends Barricade {
  override type = "/obj/structure/barricade/sandbags";
  override barMaterial = SAND;
  override climbable = true;
}
registerType("/obj/structure/barricade/sandbags", Sandbags);

/** The security barrier: unfolds a few seconds after it lands */
export class SecurityBarricade extends Barricade {
  override type = "/obj/structure/barricade/security";
  override density = false;
  override anchored = false;
  deployTime = 4000;
  deployMessage = true;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.deploy(), this.deployTime);
  }
  deploy() {
    if (this.destroyed) return;
    this.iconState = "barrier1";
    this.density = true;
    this.anchored = true;
    this.updateIcon();
    if (this.deployMessage) this.visibleMessage(`<span class='warning'>${e(this.name)} deploys!</span>`);
  }
}
registerType("/obj/structure/barricade/security", SecurityBarricade);

/** The barrier grenade: one barrier, or a line of three */
export class BarrierGrenade extends Grenade {
  override type = "/obj/item/grenade/barrier";
  mode: "single" | "vertical" | "horizontal" = "single";
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Alt-click to toggle modes.</span>");
    return l;
  }
  override altClick(user: Mob) {
    if (user instanceof Carbon && user.canUseTopic(this, true)) this.toggleMode(user);
  }
  /** ui_action_click(): the Toggle Barrier Spread button */
  uiActionClick(user: Mob) {
    this.toggleMode(user);
  }
  toggleMode(user: Mob) {
    this.mode = this.mode === "single" ? "vertical" : this.mode === "vertical" ? "horizontal" : "single";
    user.toChat(`${e(this.name)} is now in ${this.mode} mode.`);
  }
  override detonate() {
    const t = this.getTurf();
    if (t) {
      world.spawn("/obj/structure/barricade/security", t);
      const dirs = this.mode === "vertical" ? [1, 2] : this.mode === "horizontal" ? [4, 8] : [];
      for (const d of dirs) {
        const n = t.getStep(d);
        if (n && !n.isBlocked()) world.spawn("/obj/structure/barricade/security", n);
      }
    }
    this.qdel();
  }
}
registerType("/obj/item/grenade/barrier", BarrierGrenade);
