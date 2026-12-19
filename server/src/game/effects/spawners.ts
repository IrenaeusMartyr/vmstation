// The map spawners that aren't a plain loot table or a list of windows: bundles and the costumes made of them
// (effects/spawners/bundle.dm), the random costume and the three course meal (lootdrop.dm) and the random trap (traps.dm)
import { registerType } from "../../engine/registry";
import { pathOf, subtypesOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { pick } from "../util";
import { Effect, LootSpawner } from "./effects";

type Path = string | { $type: string };

/** /obj/effect/spawner/bundle: one of each of its items */
export class BundleSpawner extends Effect {
  override type = "/obj/effect/spawner/bundle";
  items: Path[] = [];
  override initialize() {
    super.initialize();
    for (const item of this.items ?? []) {
      const path = pathOf(item);
      if (path) world.spawn(path, this.loc);
    }
    this.qdel();
  }
}

/** /obj/effect/spawner/lootdrop/costume: any of the costume bundles */
export class CostumeSpawner extends LootSpawner {
  override type = "/obj/effect/spawner/lootdrop/costume";
  protected override lootTable() {
    return new Map(subtypesOf("/obj/effect/spawner/bundle/costume").map((path) => [path, 1]));
  }
}

/** /obj/effect/spawner/lootdrop/three_course_meal: a soup, a salad and a main */
export class ThreeCourseMealSpawner extends LootSpawner {
  override type = "/obj/effect/spawner/lootdrop/three_course_meal";
  soups: Path[] = [];
  salads: Path[] = [];
  mains: Path[] = [];
  protected override lootTable() {
    return new Map([this.soups, this.salads, this.mains].map((course) => [pathOf(pick(course))!, 1]));
  }
}

/** /obj/effect/spawner/trap: any trap but capture the flag's */
export class TrapSpawner extends Effect {
  override type = "/obj/effect/spawner/trap";
  override initialize() {
    super.initialize();
    world.spawn(pick(subtypesOf("/obj/structure/trap").filter((path) => !path.startsWith("/obj/structure/trap/ctf"))), this.getTurf());
    this.qdel();
  }
}

registerType("/obj/effect/spawner/bundle", BundleSpawner);
registerType("/obj/effect/spawner/lootdrop/costume", CostumeSpawner);
registerType("/obj/effect/spawner/lootdrop/three_course_meal", ThreeCourseMealSpawner);
registerType("/obj/effect/spawner/trap", TrapSpawner);
