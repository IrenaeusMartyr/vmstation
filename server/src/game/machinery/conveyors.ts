// Conveyor belts + switches, the recycler and the photocopier. Ported (simplified) from
// modules/recycling/conveyor2.dm, recycler.dm and objects/machinery/photocopier.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { SSfastprocess } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { Paper } from "../items/paperwork";
import { log, LogCategory } from "../../log";

/** -1 = reverse, 0 = off, 1 = forward. One shared state per conveyor id */
const beltState = new Map<string, number>();

export class Conveyor extends Machinery {
  override type = "/obj/machinery/conveyor";
  tick = 0;
  override initialize() {
    super.initialize();
    // Auto conveyors are always on
    if (this.isType("/obj/machinery/conveyor/auto")) beltState.set(this.key(), 1);
    SSfastprocess.processing.add(this);
    this.updateIcon();
  }
  key() {
    return `${this.z}:${this.mapId ?? ""}`;
  }
  state() {
    return this.stat & (NOPOWER | BROKEN) ? 0 : beltState.get(this.key()) ?? 0;
  }
  override updateIconState() {
    const s = this.state();
    this.iconState = s === 0 ? "conveyor0" : s > 0 ? "conveyor1" : "conveyor-1";
  }
  override process(seconds: number) {
    const s = this.state();
    if (!s) return undefined;
    // One tile a second, give or take
    this.tick += seconds;
    if (this.tick < 1) return undefined;
    this.tick = 0;
    const t = this.getTurf();
    // Bent belts have diagonal dirs; things leave along the vertical part. Reverse = the other way
    const fwd = [1, 2, 4, 8].includes(this.dir) ? this.dir : this.dir & 3 || 2;
    const out = s > 0 ? fwd : ({ 1: 2, 2: 1, 4: 8, 8: 4 } as Record<number, number>)[fwd];
    if (!t) return undefined;
    for (const c of [...t.contents]) if (c instanceof Movable && c !== this && !c.anchored && !(c instanceof Machinery)) c.step(out);
    return undefined;
  }
}

export class ConveyorSwitch extends Machinery {
  override type = "/obj/machinery/conveyor_switch";
  position = 0;
  last = -1; // So the first pull goes forward
  override attackHand(user: Mob) {
    // Off -> forward -> off -> reverse -> off, like the original lever
    if (this.position === 0) {
      this.position = this.isType("/obj/machinery/conveyor_switch/oneway") ? 1 : this.last > 0 ? -1 : 1;
      this.last = this.position;
    } else this.position = 0;
    beltState.set(`${this.z}:${this.mapId ?? ""}`, this.position);
    this.iconState = this.position === 0 ? "switch-off" : this.position > 0 ? "switch-fwd" : "switch-rev";
    for (const c of world.atoms.values()) if (c instanceof Conveyor && c.key() === `${this.z}:${this.mapId ?? ""}`) c.updateIcon();
    return true;
  }
}

export class Recycler extends Machinery {
  override type = "/obj/machinery/recycler";
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='warning'>You silently disable the recycler's safety sensors.</span>");
    return true;
  }
  /** Stuff crossing it gets eaten. People only if someone emagged it */
  override bumpedBy(thing: Movable) {
    this.eat(thing);
  }
  eat(thing: Movable) {
    if (this.stat & (NOPOWER | BROKEN)) return;
    if (thing instanceof Living) {
      if (!this.emagged) {
        thing.toChat("<span class='warning'>The recycler's safety sensors stop it from grinding you.</span>");
        return;
      }
      log(LogCategory.Attack, `${thing.ckey ?? "npc"}/${thing.name} was eaten by an emagged recycler`);
      thing.gib();
      return;
    }
    if (thing instanceof Item) {
      this.playSound("sound/items/welder.ogg", 30, true);
      thing.qdel();
    }
  }
}

export class Photocopier extends Machinery {
  override type = "/obj/machinery/photocopier";
  original: Paper | null = null;
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Paper && !this.original) {
      if (!user.transferItemTo(item, this)) return true;
      this.original = item;
      user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} in ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (!this.original) return user.toChat("<span class='notice'>There's nothing in it to copy.</span>"), true;
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const copy = world.spawn<Paper>("/obj/item/paper", this.getTurf());
    copy.info = this.original.info;
    copy.name = this.original.name;
    copy.color = "#e0e0e0";
    this.playSound("sound/machines/copier.ogg", 50, true);
    // Second click with nothing to copy gives the original back
    this.original.forceMove(this.getTurf());
    this.original = null;
    return true;
  }
}

registerType("/obj/machinery/conveyor", Conveyor);
registerType("/obj/machinery/conveyor_switch", ConveyorSwitch);
registerType("/obj/machinery/recycler", Recycler);
registerType("/obj/machinery/photocopier", Photocopier);
