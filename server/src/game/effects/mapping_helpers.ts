// Mapping helpers: little invisible markers mappers drop on airlocks to say "bolt this", "cycle with the
// door over there", "anyone can open this from the north", and others that say what lies under an area's floors, where
// the lava may not run, which morgue has bodies in it and where Ian's birthday is held. Ported from
// modules/mapping/mapping_helpers.dm
import { registerType } from "../../engine/registry";
import { Effect } from "./effects";
import { Airlock } from "../machinery/airlock";
import { log, LogCategory } from "../../log";
import { world } from "../../engine/world";
import { initial, pathOf } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { addInfective } from "../disease/infective";
import { makeDisease, type Disease } from "../disease/disease";
import { addArchaeology, addBeetlejuice, addMagneticCatch } from "../components/unreached";
import { addWaddling } from "../components/waddling";
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { Human } from "../mobs/human";
import { BodyContainer } from "../machinery/station";
import { organs, ORGAN_FROZEN } from "../medical/organs";
import { NO_LAVA_GEN } from "../mining/lavaland_gen";
import { isHoliday } from "../holidays";
import { pick, pickNTake, prob } from "../util";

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

/** /obj/effect/mapping_helpers/no_lava: no lava river runs over this turf */
export class NoLavaHelper extends Effect {
  override type = "/obj/effect/mapping_helpers/no_lava";
  override initialize() {
    super.initialize();
    this.invisibility = 101;
    const T = this.getTurf();
    if (T) NO_LAVA_GEN.add(`${T.x},${T.y},${T.z}`);
    this.qdel();
  }
}

/** /obj/effect/baseturf_helper: sets what lies under every turf of the area it is in */
export class BaseturfHelper extends Effect {
  override type = "/obj/effect/baseturf_helper";
  baseturf: unknown = null;
  /** baseturf_to_replace */
  private static readonly REPLACED = ["/turf/open/space", "/turf/baseturf_bottom"];
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
  lateInitialize() {
    const here = this.getTurf();
    const baseturf = pathOf(this.baseturf);
    if (here && baseturf) for (const T of areaTurfs(this)) this.replaceBaseturf(T, baseturf);
    this.qdel();
  }
  private replaceBaseturf(T: Turf, baseturf: string) {
    const replaced = (path: string) => BaseturfHelper.REPLACED.some((r) => path === r || path.startsWith(`${r}/`));
    if (Array.isArray(T.baseturfs)) {
      T.baseturfs = T.baseturfs.filter((path) => !replaced(path));
      if (!T.baseturfs.length) T.assembleBaseturfs(baseturf);
      else T.placeOnBottom(null, baseturf);
    } else if (replaced(T.baseturfs)) T.assembleBaseturfs(baseturf);
    else T.placeOnBottom(null, baseturf);
  }
}

/** /obj/effect/mapping_helpers/dead_body_placer: a couple of bodies in the area's morgue trays, organs missing */
export class DeadBodyPlacer extends Effect {
  override type = "/obj/effect/mapping_helpers/dead_body_placer";
  bodycount = 2;
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
  lateInitialize() {
    const trays = areaContents(this).filter((a): a is BodyContainer => a instanceof BodyContainer && a.isType("/obj/structure/bodycontainer/morgue"));
    if (!trays.length) return log(LogCategory.Game, `[mapping] ${this.type} at ${this.x},${this.y} could not find any morgues.`);
    for (let i = 0; i < this.bodycount; i++) {
      const tray = pick(trays);
      const H = world.spawn<Human>("/mob/living/carbon/human", tray);
      H.death();
      for (const O of organs(H)) {
        if (prob(40)) O.qdel();
        else O.organFlags |= ORGAN_FROZEN;
      }
      tray.updateIcon();
    }
    this.qdel();
  }
}

/** How each component type is attached, for the component injector: the port's components are attached by a function each */
const COMPONENT_APPLIERS: Record<string, (A: Atom, ...args: unknown[]) => void> = {
  "/datum/component/infective": (A, D) => void addInfective(A, D as Disease),
  "/datum/component/magnetic_catch": (A) => addMagneticCatch(A),
  "/datum/component/beetlejuice": (A) => void (A instanceof Movable && addBeetlejuice(A)),
  "/datum/component/archaeology": (A) => void addArchaeology(A),
  "/datum/component/waddling": (A) => void (A instanceof Movable && addWaddling(A)),
};

/**
 * /obj/effect/mapping_helpers/component_injector: applies a component to something on its turf, picked by name or type.
 * No map of the original has one
 */
export class ComponentInjector extends Effect {
  override type = "/obj/effect/mapping_helpers/component_injector";
  targetType: unknown = null;
  targetName: string | null = null;
  componentType: unknown = null;
  override initialize() {
    super.initialize();
    this.invisibility = 101;
    this.componentType ??= initial(this.type, "componentType");
    if (!world.mapload) this.lateInitialize();
  }
  /** Late init so everything is likely ready and loaded (no warranty) */
  lateInitialize() {
    const componentType = pathOf(this.componentType);
    const apply = componentType ? COMPONENT_APPLIERS[componentType] : undefined;
    if (!componentType || !apply) return log(LogCategory.Game, `[mapping] Wrong component type in ${this.type} - ${componentType ?? "null"} is not a component the injector can apply`);
    const targetType = pathOf(this.targetType);
    const T = this.getTurf();
    for (const A of T ? T.getAllContents() : []) {
      if (A === this) continue;
      if (this.targetName && A.name !== this.targetName) continue;
      if (targetType && !A.isType(targetType)) continue;
      const cargs = this.buildArgs();
      if (!cargs) return;
      apply(A, ...cargs);
      this.qdel();
      return;
    }
  }
  /** build_args(): what the component is given besides its type; null stops the injection */
  protected buildArgs(): unknown[] | null {
    return [];
  }
}

/** /obj/effect/mapping_helpers/component_injector/infective: makes its target carry a disease */
export class InfectiveInjector extends ComponentInjector {
  override type = "/obj/effect/mapping_helpers/component_injector/infective";
  diseaseType: unknown = null;
  protected override buildArgs() {
    const diseaseType = pathOf(this.diseaseType);
    if (!diseaseType || !diseaseType.startsWith("/datum/disease")) {
      log(LogCategory.Game, `[mapping] Wrong disease type passed in to ${this.type}.`);
      return null;
    }
    return [makeDisease(diseaseType)];
  }
}

/** /obj/effect/mapping_helpers/ianbirthday: confetti, cake and balloons in the Head of Personnel's office on the day */
export class IanBirthdayHelper extends Effect {
  override type = "/obj/effect/mapping_helpers/ianbirthday";
  balloonClusters = 2;
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
  lateInitialize() {
    if (isHoliday("Ian's Birthday")) this.birthday();
    this.qdel();
  }
  birthday() {
    const tables: Atom[] = [];
    const openTurfs: Turf[] = [];
    // Confetti and a corgi balloon
    for (const T of areaTurfs(this)) {
      for (const thing of T.contents) if (thing.isType("/obj/structure/table/reinforced")) tables.push(thing);
      if (!T.isType("/turf/open")) continue;
      world.spawn("/obj/effect/decal/cleanable/confetti", T);
      if (T.locate("/obj/structure/bed/dogbed/ian")) world.spawn("/obj/item/toy/balloon/corgi", T);
      else openTurfs.push(T);
    }
    // Cake and a knife to cut it
    const foodTurf = tables.length ? pick(tables).getTurf() : null;
    if (foodTurf) {
      world.spawn("/obj/item/kitchen/knife", foodTurf);
      world.spawn("/obj/item/reagent_containers/food/snacks/store/cake/birthday", foodTurf).desc = "Happy birthday, Ian!";
    }
    // Some balloons: one on an open turf and a few on the turfs around it, pulled in towards it
    for (let i = 0; i < this.balloonClusters && openTurfs.length; i++) {
      const spot = pickNTake(openTurfs)!;
      world.spawn("/obj/item/toy/balloon", spot);
      const dirs = [NORTH, SOUTH, EAST, WEST];
      for (let left = 3; left > 0; left--) {
        const dir = pickNTake(dirs)!;
        const T = spot.getStep(dir);
        if (!T?.isType("/turf/open")) {
          world.spawn("/obj/item/toy/balloon", spot);
          continue;
        }
        const B = world.spawn("/obj/item/toy/balloon", T);
        if (dir === NORTH) B.pixelY -= 10;
        else if (dir === SOUTH) B.pixelY += 10;
        else if (dir === EAST) B.pixelX -= 10;
        else B.pixelX += 10;
      }
    }
  }
}
/** /obj/effect/mapping_helpers/ianbirthday/admin: any room, any day */
export class BirthdayHelper extends IanBirthdayHelper {
  override type = "/obj/effect/mapping_helpers/ianbirthday/admin";
  override initialize() {
    super.initialize();
    // Spawned by an admin, nothing else calls LateInitialize()
    if (!world.mapload) this.lateInitialize();
  }
  override lateInitialize() {
    if (this.destroyed) return;
    this.birthday();
    this.qdel();
  }
}

/** The turfs of the area it is in, on its own level */
function areaTurfs(A: Atom): Turf[] {
  const here = A.getTurf();
  return here ? [...here.area.turfs].filter((T) => T.z === here.z) : [];
}
const areaContents = (A: Atom): Atom[] => areaTurfs(A).flatMap((T) => [...T.contents]);

registerType("/obj/effect/mapping_helpers/airlock/cyclelink_helper", CyclelinkHelper);
registerType("/obj/effect/mapping_helpers/airlock/locked", LockedHelper);
registerType("/obj/effect/mapping_helpers/airlock/unres", UnresHelper);
registerType("/obj/effect/mapping_helpers/airlock/abandoned", AbandonedHelper);
registerType("/obj/effect/mapping_helpers/no_lava", NoLavaHelper);
registerType("/obj/effect/baseturf_helper", BaseturfHelper);
registerType("/obj/effect/mapping_helpers/dead_body_placer", DeadBodyPlacer);
registerType("/obj/effect/mapping_helpers/component_injector", ComponentInjector);
registerType("/obj/effect/mapping_helpers/component_injector/infective", InfectiveInjector);
registerType("/obj/effect/mapping_helpers/ianbirthday", IanBirthdayHelper);
registerType("/obj/effect/mapping_helpers/ianbirthday/admin", BirthdayHelper);
