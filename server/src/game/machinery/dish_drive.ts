// The dish drive, from game/machinery/dish_drive.dm: a kitchen machine that beams plates, bowls, glasses, forks and
// shards into storage, vacuums up nearby dishes, and every minute beams the disposable ones into a nearby disposal bin.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery, NO_POWER_USE } from "./machinery";
import { componentParts } from "./construction";
import { beam } from "../effects/beam";
import { pick } from "../util";

const COLLECTABLE = ["/obj/item/trash/waffles", "/obj/item/trash/plate", "/obj/item/trash/tray", "/obj/item/reagent_containers/glass/bowl", "/obj/item/reagent_containers/food/drinks/drinkingglass", "/obj/item/kitchen/fork", "/obj/item/shard", "/obj/item/broken_bottle"];
const DISPOSABLE = ["/obj/item/trash/waffles", "/obj/item/trash/plate", "/obj/item/trash/tray", "/obj/item/shard", "/obj/item/broken_bottle"];
const isIn = (i: Item, list: string[]) => list.some((p) => i.isType(p));
const dirToward = (fx: number, fy: number, tx: number, ty: number) => (ty > fy ? 1 : ty < fy ? 2 : 0) | (tx > fx ? 4 : tx < fx ? 8 : 0);

export class DishDrive extends Machinery {
  override type = "/obj/machinery/dish_drive";
  timeSinceDishes = 0;
  suctionEnabled = true;
  transmitEnabled = true;
  override initialize() {
    super.initialize();
    this.refreshParts();
  }
  /** RefreshParts(): better parts use less power, and a full set of tier-three parts uses none at all */
  refreshParts() {
    this.idlePowerUsage = Number(initial(this.type, "idlePowerUsage") ?? 8);
    this.activePowerUsage = Number(initial(this.type, "activePowerUsage") ?? 13);
    this.usePower = Number(initial(this.type, "usePower") ?? 1);
    const parts = componentParts(this);
    const total = parts.filter((p) => p.isType("/obj/item/stock_parts")).reduce((n, p) => n + Number((p as Item & { rating?: number }).rating ?? 1), 0);
    if (total >= 9) {
      this.activePowerUsage = 0;
      this.usePower = NO_POWER_USE;
    } else {
      this.idlePowerUsage = Math.max(0, this.idlePowerUsage - total);
      this.activePowerUsage = Math.max(0, this.activePowerUsage - total);
    }
    if (this.circuit) {
      this.suctionEnabled = initial(this.circuit, "suction") !== false && initial(this.circuit, "suction") !== 0;
      this.transmitEnabled = initial(this.circuit, "transmit") !== false && initial(this.circuit, "transmit") !== 0;
    }
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this)) l.push("<span class='notice'>Alt-click it to beam its contents to any nearby disposal bins.</span>");
    return l;
  }
  private beamFlick() {
    this.playSound("sound/items/pshoom.ogg", 50, true);
    world.fx({ kind: "flick", id: this.id, state: "synthesizer_beam", duration: 600 }, this);
  }
  override attackHand(user: Mob) {
    const items = this.contents.filter((c): c is Item => c instanceof Item);
    if (!items.length) {
      user.toChat(`<span class='warning'>There's nothing in ${e(this.name)}!</span>`);
      return true;
    }
    // the most recently added item
    const i = items[items.length - 1];
    user.putInHands(i);
    user.toChat(`<span class='notice'>You take out ${e(i.name)} from ${e(this.name)}.</span>`);
    this.beamFlick();
    return true;
  }
  override attackAI(user: Mob) {
    if (this.stat) return false;
    user.toChat(`<span class='notice'>You send a disposal transmission signal to ${e(this.name)}.</span>`);
    this.doTheDishes(true);
    return true;
  }
  altClick(user: Mob) {
    if (!user.adjacent(this) && !user.isType("/mob/living/silicon")) return false;
    this.doTheDishes(true);
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (isIn(item, COLLECTABLE) && user.intent !== "harm") {
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You put ${e(item.name)} in ${e(this.name)}, and it's beamed into energy!</span>`);
      this.beamFlick();
      return true;
    }
    // default_unfasten_wrench()
    if (item.isTool("wrench")) {
      user.toChat(`<span class='notice'>You begin ${this.anchored ? "un" : ""}securing ${e(this.name)}...</span>`);
      if (!(await item.useTool(this, user, 20, 50))) return true;
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override process(seconds: number) {
    const r = super.process(seconds);
    if (this.timeSinceDishes <= world.time && this.transmitEnabled) this.doTheDishes();
    if (!this.suctionEnabled) return r;
    const t = this.getTurf();
    if (!t) return r;
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = -4; dy <= 4; dy++) {
        const turf = world.turfAt(t.x + dx, t.y + dy, t.z);
        if (!turf || !world.inView(this, turf, 4)) continue;
        for (const i of [...turf.contents]) {
          if (!(i instanceof Item) || !isIn(i, COLLECTABLE)) continue;
          const reagents = (i as Item & { reagents?: { total: number } }).reagents;
          if (reagents && reagents.total) continue;
          if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
            this.visibleMessage(`<span class='notice'>${e(this.name)} beams up ${e(i.name)}!</span>`);
            i.forceMove(this);
            this.beamFlick();
          } else {
            i.step(dirToward(turf.x, turf.y, t.x, t.y));
          }
        }
      }
    }
    return r;
  }
  /** do_the_dishes(): beam the disposable dishes into a disposal bin in view */
  doTheDishes(manual = false) {
    const stored = this.contents.filter((c): c is Item => c instanceof Item);
    if (!stored.length) return;
    const t = this.getTurf();
    let bin: Machinery | null = null;
    if (t) {
      for (let r = 0; r <= 7 && !bin; r++) {
        for (let dx = -r; dx <= r && !bin; dx++) {
          for (let dy = -r; dy <= r && !bin; dy++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const turf = world.turfAt(t.x + dx, t.y + dy, t.z);
            const found = turf?.contents.find((c) => c.isType("/obj/machinery/disposal/bin"));
            if (found && world.inView(this, found, 7)) bin = found as Machinery;
          }
        }
      }
    }
    if (!bin) {
      if (manual) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} buzzes. There are no disposal bins in range!</span>`);
        this.playSound("sound/machines/buzz-sigh.ogg", 50, true);
      }
      return;
    }
    let disposed = 0;
    for (const i of stored) {
      if (!isIn(i, DISPOSABLE)) continue;
      i.forceMove(bin);
      this.usePowerOnce(this.activePowerUsage);
      disposed++;
    }
    if (disposed) {
      this.visibleMessage(`<span class='notice'>${e(this.name)} ${pick(["whooshes", "bwooms", "fwooms", "pshooms"])} and beams ${disposed} stored item${disposed === 1 ? "" : "s"} into the nearby ${e(bin.name)}.</span>`);
      this.beamFlick();
      bin.playSound("sound/items/pshoom.ogg", 50, true);
      beam(this, bin, "rped_upgrade", "icons/effects/beam.dmi", 5);
      bin.updateIcon();
    }
    this.timeSinceDishes = world.time + 600;
  }
}
registerType("/obj/machinery/dish_drive", DishDrive);
