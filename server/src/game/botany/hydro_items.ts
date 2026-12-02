// Hydroponics tools, from modules/hydroponics/hydroitemdefines.dm. Most of them are plain typetree items that the
// tray and the produce check for (the plant analyzer, cultivators, hatchets, the weed and pest sprays). What
// needs code: the scythe sweeps through a fan of kudzu in one swing, and nutrient bottles and honey frames land at
// a random offset.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { GlassContainer } from "../reagents/containers";
import { meleeAttackChain } from "../click";
import { rand } from "../util";

/** scythe/pre_attack(): swinging at kudzu cuts the vines in a five-way fan in front of you */
export class Scythe extends Item {
  override type = "/obj/item/scythe";
  swiping = false;
  override preAttack(target: Atom, user: Mob, params?: Record<string, unknown>): boolean {
    const ut = user.getTurf();
    if (this.swiping || !target.isType("/obj/structure/spacevine") || target.getTurf() === ut || !ut) return super.preAttack(target, user, params);
    const tt = target.getTurf()!;
    const dir = dirBetween(ut.x, ut.y, tt.x, tt.y);
    this.swiping = true;
    for (const angle of [0, 45, 90, -45, -90]) {
      const T = ut.getStep(turnDir(dir, angle));
      for (const V of [...(T?.contents ?? [])]) if (V.isType("/obj/structure/spacevine") && user.adjacent(V)) meleeAttackChain(this, user, V, (params ?? {}) as unknown as Parameters<typeof meleeAttackChain>[3]);
    }
    this.swiping = false;
    return true;
  }
}
const DIRS = [1, 5, 4, 6, 2, 10, 8, 9];
function dirBetween(fx: number, fy: number, tx: number, ty: number) {
  return (ty > fy ? 1 : ty < fy ? 2 : 0) | (tx > fx ? 4 : tx < fx ? 8 : 0);
}
/** turn(dir, angle): counterclockwise for positive angles, like BYOND */
function turnDir(dir: number, angle: number) {
  const i = DIRS.indexOf(dir);
  if (i < 0) return dir;
  return DIRS[(i - angle / 45 + 800) % 8];
}

/** Nutrient and killer bottles land at a random offset */
export class NutrientBottle extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/bottle/nutrient";
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
  }
}

/** honey_frame.dm: a scaffold for bees to build honeycomb on */
export class HoneyFrame extends Item {
  override type = "/obj/item/honey_frame";
  honeycombCapacity = 10;
  override initialize() {
    super.initialize();
    this.pixelX = rand(-8, 8);
    this.pixelY = rand(-8, 8);
  }
}

registerType("/obj/item/scythe", Scythe);
registerType("/obj/item/reagent_containers/glass/bottle/nutrient", NutrientBottle);
registerType("/obj/item/honey_frame", HoneyFrame);
void world;
