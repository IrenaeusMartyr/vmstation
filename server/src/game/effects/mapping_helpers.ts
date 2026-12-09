// Mapping helpers: little invisible markers mappers drop on airlocks to say "bolt this", "cycle with the
// door over there", "anyone can open this from the north". ported from modules/mapping/mapping_helpers.dm
import { registerType } from "../../engine/registry";
import { Effect } from "./effects";
import { Airlock } from "../machinery/airlock";
import { log, LogCategory } from "../../log";
import { world } from "../../engine/world";

/** /obj/effect/mapping_helpers/airlock: sets its var on the airlock under it while the map loads */
abstract class AirlockHelper extends Effect {
  override initialize() {
    super.initialize();
    this.invisibility = 101;
    if (!world.mapload) {
      log(LogCategory.Game, `[mapping] ${this.type} spawned outside of mapload!`);
      return;
    }
    const door = this.getTurf()?.contents.find((c): c is Airlock => c instanceof Airlock);
    if (!door) log(LogCategory.Game, `[mapping] ${this.type} at ${this.x},${this.y},${this.z} failed to find an airlock`);
    else this.payload(door);
    // INITIALIZE_HINT_QDEL
    this.qdel();
  }
  abstract payload(door: Airlock): void;
}

export class CyclelinkHelper extends AirlockHelper {
  override type = "/obj/effect/mapping_helpers/airlock/cyclelink_helper";
  payload(door: Airlock) {
    if (door.cyclelinkeddir) log(LogCategory.Game, `[mapping] ${this.type} at ${this.x},${this.y},${this.z} tried to set ${door.name} cyclelinkeddir, but it's already set!`);
    else door.cyclelinkeddir = this.dir;
  }
}
export class LockedHelper extends AirlockHelper {
  override type = "/obj/effect/mapping_helpers/airlock/locked";
  payload(door: Airlock) {
    if (door.locked) log(LogCategory.Game, `[mapping] ${this.type} at ${this.x},${this.y},${this.z} tried to bolt ${door.name} but it's already locked!`);
    else door.locked = true;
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
    if (door.abandoned) log(LogCategory.Game, `[mapping] ${this.type} at ${this.x},${this.y},${this.z} tried to make ${door.name} abandoned but it's already abandoned!`);
    else door.abandoned = true;
  }
}

registerType("/obj/effect/mapping_helpers/airlock/cyclelink_helper", CyclelinkHelper);
registerType("/obj/effect/mapping_helpers/airlock/locked", LockedHelper);
registerType("/obj/effect/mapping_helpers/airlock/unres", UnresHelper);
registerType("/obj/effect/mapping_helpers/airlock/abandoned", AbandonedHelper);
