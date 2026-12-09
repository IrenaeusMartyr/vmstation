// Tools that switch into another tool in hand: the jaws of life (pry jaws and cutting jaws), the hand drill
// (screwdriver and bolt driver), and the advanced surgical tools: the laser scalpel (scalpel and saw), the mechanical
// pinches (retractor and hemostat) and the searing tool (drill and cautery). From items/tools/*.dm and
// modules/surgery/tools.dm. Advanced tools that glow keep their light.
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Human } from "../mobs/human";
import { screwdriverAttack } from "./hand_tools";

interface Swap {
  to: string;
  sound: string;
  msg: (name: string) => string;
  light?: [number, string];
}
const SWAPS: Record<string, Swap> = {
  "/obj/item/crowbar/power": { to: "/obj/item/wirecutters/power", sound: "sound/items/change_jaws.ogg", msg: (n) => `You attach the cutting jaws to ${n}.` },
  "/obj/item/wirecutters/power": { to: "/obj/item/crowbar/power", sound: "sound/items/change_jaws.ogg", msg: (n) => `You attach the pry jaws to ${n}.` },
  "/obj/item/screwdriver/power": { to: "/obj/item/wrench/power", sound: "sound/items/change_drill.ogg", msg: (n) => `You attach the bolt driver bit to ${n}.` },
  "/obj/item/wrench/power": { to: "/obj/item/screwdriver/power", sound: "sound/items/change_drill.ogg", msg: (n) => `You attach the screw driver bit to ${n}.` },
  "/obj/item/scalpel/advanced": { to: "/obj/item/circular_saw/advanced", sound: "sound/machines/click.ogg", msg: () => "You incease the power, now it can cut bones.", light: [1, "#64C864"] },
  "/obj/item/circular_saw/advanced": { to: "/obj/item/scalpel/advanced", sound: "sound/machines/click.ogg", msg: () => "You lower the power.", light: [2, "#64C864"] },
  "/obj/item/retractor/advanced": { to: "/obj/item/hemostat/advanced", sound: "sound/items/change_drill.ogg", msg: (n) => `You set the ${n} to hemostat mode.` },
  "/obj/item/hemostat/advanced": { to: "/obj/item/retractor/advanced", sound: "sound/items/change_drill.ogg", msg: (n) => `You set the ${n} to retractor mode.` },
  "/obj/item/surgicaldrill/advanced": { to: "/obj/item/cautery/advanced", sound: "sound/weapons/tap.ogg", msg: () => "You dilate the lenses, setting it to mending mode.", light: [1, "#FA8282"] },
  "/obj/item/cautery/advanced": { to: "/obj/item/surgicaldrill/advanced", sound: "sound/items/welderdeactivate.ogg", msg: () => "You focus the lensess, it is now set to drilling mode.", light: [1, "#FA8282"] },
};

export class ModeTool extends Item {
  override initialize() {
    super.initialize();
    const light = SWAPS[this.type]?.light;
    if (light) {
      this.lightColor = light[1];
      this.lightRange = light[0];
    }
  }
  override attackSelf(user: Mob) {
    const s = SWAPS[this.type];
    if (!s) return super.attackSelf(user);
    world.playSound(user, s.sound, 50, true);
    const next = world.spawn<Item>(s.to, this.getTurf());
    user.toChat(`<span class='notice'>${s.msg(e(this.name))}</span>`);
    this.qdel();
    user.putInActiveHand(next);
  }
  /** the screw bit goes for the eyes as a screwdriver does; the cutting jaws make short work of handcuffs */
  override attack(target: Mob, user: Mob) {
    if (this.type === "/obj/item/screwdriver/power" && screwdriverAttack(this, target, user)) return;
    if (this.type === "/obj/item/wirecutters/power" && target instanceof Human && target.slots.handcuffed) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} cuts ${e(target.name)}'s restraints with ${e(this.name)}!</span>`);
      const cuffs = target.slots.handcuffed;
      target.unequip(cuffs, true);
      cuffs.qdel();
      return;
    }
    return super.attack(target, user);
  }
}
for (const p of Object.keys(SWAPS)) registerType(p, ModeTool);
