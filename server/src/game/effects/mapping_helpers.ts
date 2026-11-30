// Mapping helpers: little invisible markers mappers drop on airlocks to say "bolt this", "cycle with the
// door over there", "anyone can open this from the north". ported from modules/mapping/mapping_helpers.dm
import { registerType } from "../../engine/registry";
import { Effect } from "./effects";
import { Airlock } from "../machinery/doors";
import { log, LogCategory } from "../../log";

abstract class AirlockHelper extends Effect {
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
  /** After the whole map loaded, so the airlock under us definitely exists */
  lateInitialize() {
    const door = this.getTurf()?.contents.find((c): c is Airlock => c instanceof Airlock);
    if (!door) log(LogCategory.Game, `[mapping] ${this.type} at ${this.x},${this.y},${this.z} failed to find an airlock`);
    else this.payload(door);
    this.qdel();
  }
  abstract payload(door: Airlock): void;
}

export class CyclelinkHelper extends AirlockHelper {
  override type = "/obj/effect/mapping_helpers/airlock/cyclelink_helper";
  payload(door: Airlock) {
    if (door.cyclelinkeddir) return;
    door.cyclelinkeddir = this.dir;
    door.linkCycle();
  }
}
export class LockedHelper extends AirlockHelper {
  override type = "/obj/effect/mapping_helpers/airlock/locked";
  payload(door: Airlock) {
    door.locked = true;
    door.updateIcon();
  }
}
export class UnresHelper extends AirlockHelper {
  override type = "/obj/effect/mapping_helpers/airlock/unres";
  payload(door: Airlock) {
    door.unresSides ^= this.dir;
  }
}
export class AbandonedHelper extends AirlockHelper {
  override type = "/obj/effect/mapping_helpers/airlock/abandoned";
  payload(door: Airlock) {
    door.makeAbandoned();
  }
}

registerType("/obj/effect/mapping_helpers/airlock/cyclelink_helper", CyclelinkHelper);
registerType("/obj/effect/mapping_helpers/airlock/locked", LockedHelper);
registerType("/obj/effect/mapping_helpers/airlock/unres", UnresHelper);
registerType("/obj/effect/mapping_helpers/airlock/abandoned", AbandonedHelper);
