// Brass and bronze sheets (sheet_types.dm), and what Ratvar's presence makes of the furniture: brass windows
// (window.dm), cog grilles (grille.dm), brass tables (tables_racks.dm) and their frames (table_frames.dm), brass false
// walls (false_walls.dm), cog lattices and catwalks (lattice.dm)
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { INDESTRUCTIBLE, type Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { FalseWall } from "../objects/false_walls";
import { Grille } from "../objects/grilles";
import { Catwalk, Lattice } from "../objects/lattices";
import { TableFrame, type TableRecipe } from "../objects/frames";
import { CLOCKWORK_CLANG, ReinforcedTable } from "../objects/tables";
import { newStack } from "../items/items";
import { Tile } from "../items/sheets";
import type { Living } from "../mobs/living";
import { Window } from "../objects/windows";
import { rand } from "../util";
import { changeConstructionValue, isReebe, isServant } from "./clockcult";

/** narsie_act() on brass: hurt, and if it holds, red for a moment */
function narsieBurns(O: Obj, damage: number) {
  O.takeDamage(damage, "brute", null);
  if (O.destroyed) return;
  O.color = "#960000";
  O.addTimer(() => O.updateAtomColour(), 800);
}

/** /obj/item/stack/tile/brass: only Ratvar's servants can build with it */
export class BrassSheet extends Tile {
  override type = "/obj/item/stack/tile/brass";
  override initialize() {
    super.initialize();
    this.pixelX = this.pixelY = 0;
  }
  override attackSelf(user: Mob) {
    if (!isServant(user)) return user.toChat(`<span class='danger'>${e(this.name)} seems far too fragile and rigid to build with.</span>`);
    super.attackSelf(user);
  }
  narsieAct() {
    const at = this.loc;
    this.qdel();
    newStack("/obj/item/stack/sheet/runed_metal", at, this.amount);
  }
}

/** /obj/item/stack/tile/bronze: Ratvar's servants can tell the difference */
export class BronzeSheet extends Tile {
  override type = "/obj/item/stack/tile/bronze";
  override initialize() {
    super.initialize();
    this.pixelX = this.pixelY = 0;
  }
  override attackSelf(user: Mob) {
    if (isServant(user)) user.toChat("<span class='danger'>Wha... what is this cheap imitation crap? This isn't brass at all!</span>");
    super.attackSelf(user);
  }
}

registerType("/obj/item/stack/tile/brass", BrassSheet);
registerType("/obj/item/stack/tile/bronze", BronzeSheet);

export class ClockworkWindow extends Window {
  override type = "/obj/structure/window/reinforced/clockwork";

  override initialize() {
    world.spawn("/obj/effect/temp_visual/ratvar/window", this.getTurf());
    super.initialize();
    changeConstructionValue(this.fulltile ? 2 : 1);
  }
  override destroy() {
    changeConstructionValue(this.fulltile ? -2 : -1);
    super.destroy();
  }
  protected override spawnDebris(location: Atom | null): Movable[] {
    return Array.from({ length: 4 }, () => world.spawn<Movable>("/obj/item/clockwork/alloy_shards/medium/gear_bit", location));
  }
  /** ratvar_act(): mended, once he's here */
  override ratvarAct(awakened: boolean) {
    if (!awakened) return;
    this.objIntegrity = this.maxIntegrity;
    this.updateIcon();
  }
  override narsieAct() {
    narsieBurns(this, rand(25, 75));
  }
}

export class RatvarGrille extends Grille {
  override type = "/obj/structure/grille/ratvar";

  override initialize() {
    super.initialize();
    const T = this.getTurf();
    if (this.broken) world.spawn("/obj/effect/temp_visual/ratvar/grille/broken", T);
    else {
      world.spawn("/obj/effect/temp_visual/ratvar/grille", T);
      world.spawn("/obj/effect/temp_visual/ratvar/beam/grille", T);
    }
  }
  narsieAct() {
    narsieBurns(this, rand(1, 3));
  }
  override ratvarAct() {}
}

export class BrassTable extends ReinforcedTable {
  override type = "/obj/structure/table/reinforced/brass";

  override initialize() {
    super.initialize();
    changeConstructionValue(2);
  }
  override destroy() {
    changeConstructionValue(-2);
    super.destroy();
  }
  protected override tablepush(user: Living, pushed: Living) {
    super.tablepush(user, pushed);
    this.playSound(CLOCKWORK_CLANG, 50, true);
  }
  override narsieAct() {
    narsieBurns(this, rand(15, 45));
  }
  /** ratvar_act(): mended */
  override ratvarAct() {
    this.objIntegrity = this.maxIntegrity;
  }
}

class BrassTableFrame extends TableFrame {
  override type = "/obj/structure/table_frame/brass";

  override initialize() {
    super.initialize();
    changeConstructionValue(1);
  }
  override destroy() {
    changeConstructionValue(-1);
    super.destroy();
  }
  protected override recipes(): readonly TableRecipe[] {
    return [["/obj/item/stack/tile/brass", "/obj/structure/table/reinforced/brass", "brass sheet", 2000], ...super.recipes()];
  }
}

class BrassFalseWall extends FalseWall {
  override type = "/obj/structure/falsewall/brass";

  override initialize() {
    super.initialize();
    const T = this.getTurf();
    world.spawn("/obj/effect/temp_visual/ratvar/wall/false", T);
    world.spawn("/obj/effect/temp_visual/ratvar/beam/falsewall", T);
    changeConstructionValue(4);
  }
  override destroy() {
    changeConstructionValue(-4);
    super.destroy();
  }
  /** ratvar_act(): mended, once he's here */
  override ratvarAct(awakened: boolean) {
    if (awakened) this.objIntegrity = this.maxIntegrity;
  }
}

const CLOCK_SPAWN_ROOM = "/turf/open/indestructible/clock_spawn_room";
/** ratvar_act() on a cog lattice: every other tile's cogs are the large ones, which mesh with the small ones */
function meshCogs(L: Lattice, sheet: string) {
  const large = (L.x + L.y) % 2 === 1;
  L.icon = `icons/obj/smooth_structures/${sheet}${large ? "_large" : ""}.dmi`;
  L.pixelX = L.pixelY = large ? -9 : 0;
}

class ClockworkLattice extends Lattice {
  override type = "/obj/structure/lattice/clockwork";

  override initialize() {
    this.canSmoothWith = [...(this.canSmoothWith ?? []), CLOCK_SPAWN_ROOM];
    meshCogs(this, "lattice_clockwork");
    super.initialize();
    if (isReebe(this.z)) this.resistanceFlags |= INDESTRUCTIBLE;
  }
  override ratvarAct() {
    meshCogs(this, "lattice_clockwork");
  }
}

class ClockworkCatwalk extends Catwalk {
  override type = "/obj/structure/lattice/catwalk/clockwork";

  override initialize() {
    meshCogs(this, "catwalk_clockwork");
    super.initialize();
    if (!world.mapload) {
      world.spawn("/obj/effect/temp_visual/ratvar/floor/catwalk", this.loc);
      world.spawn("/obj/effect/temp_visual/ratvar/beam/catwalk", this.loc);
    }
    if (isReebe(this.z)) this.resistanceFlags |= INDESTRUCTIBLE;
  }
  override ratvarAct() {
    meshCogs(this, "catwalk_clockwork");
  }
}

registerType("/obj/structure/falsewall/brass", BrassFalseWall);
registerType("/obj/structure/lattice/clockwork", ClockworkLattice);
registerType("/obj/structure/lattice/catwalk/clockwork", ClockworkCatwalk);
registerType("/obj/structure/table/reinforced/brass", BrassTable);
registerType("/obj/structure/table_frame/brass", BrassTableFrame);
registerType("/obj/structure/window/reinforced/clockwork", ClockworkWindow);
registerType("/obj/structure/grille/ratvar", RatvarGrille);
