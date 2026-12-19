// Open space (turfs/openspace/openspace.dm): a hole down to the level below, on multi-z maps. Anything that can fall
// through it does; rods make a lattice and then a catwalk over it, and tiles on a lattice floor it over. A level with
// nothing below can't have open space, so it becomes plating.
import type { Overlay } from "@vmstation/shared";
import { DOWN } from "@vmstation/shared";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Stack } from "../items/items";
import { OpenTurf } from "./turfs";

/** The open space plane master's drop shadows, over what's below */
const SHADOW_COLOUR = "#04080F";
const SHADOW_ALPHA = 170;

/** /turf/open/openspace */
export class OpenSpace extends OpenTurf {
  override type = "/turf/open/openspace";
  protected canCoverUp = true;
  protected canBuildOn = true;

  override initialize() {
    super.initialize();
    // The original draws open space on its own plane, multiplied over the level below that its vis_contents shows.
    // Here it is drawn on the floor plane as the turf below under the plane master's shadow
    this.plane = Number(initial("/turf/open", "plane") ?? this.plane);
    this.layer = Number(initial("/turf/open", "layer") ?? this.layer);
    // INITIALIZE_HINT_LATELOAD: a turf changed into open space mid-round gets it straight away
    if (!world.loading && !world.mapload) this.lateInitialize();
  }

  lateInitialize() {
    this.updateMultiz(true, true);
  }

  /** update_multiz(): show the turf below; with nothing below, it becomes plating if prune_on_fail */
  protected updateMultiz(pruneOnFail = false, _init = false): boolean {
    const T = this.below();
    if (!T) {
      if (pruneOnFail) this.changeTurf("/turf/open/floor/plating");
      else this.updateIcon();
      return false;
    }
    this.updateIcon();
    return true;
  }

  override updateIconState() {
    const T = this.below();
    this.icon = T ? T.icon : String(initial(this.type, "icon") ?? this.icon);
    this.iconState = T ? T.iconState : String(initial(this.type, "iconState") ?? this.iconState);
    this.dir = T ? T.dir : this.dir;
  }

  override buildOverlays(): Overlay[] {
    const T = this.below();
    if (!T) return super.buildOverlays();
    return [...T.overlays, { icon: String(initial(this.type, "icon")), state: String(initial(this.type, "iconState")), color: SHADOW_COLOUR, alpha: SHADOW_ALPHA, layer: 100 }];
  }

  override multizTurfDel(_T: Turf, dir: number) {
    if (dir !== DOWN) return;
    this.updateMultiz();
  }

  override multizTurfNew(_T: Turf, dir: number) {
    if (dir !== DOWN) return;
    this.updateMultiz();
  }

  override zAirIn() {
    return true;
  }

  override zAirOut() {
    return true;
  }

  override zPassIn(_A: Movable | null, _direction: number, _source: Turf | null) {
    return true;
  }

  override zPassOut(_A: Movable | null, _direction: number, _destination: Turf | null) {
    return true;
  }

  /** CanCoverUp() */
  protected canCoverUpHere() {
    return this.canCoverUp;
  }

  /** CanBuildHere() */
  protected canBuildHere() {
    return this.canBuildOn;
  }

  /** attackby(): returns nothing in the original, so the item's afterattack always follows */
  override attackBy(C: Item, user: Mob): boolean {
    super.attackBy(C, user);
    if (!this.canBuildHere()) return false;
    if (C.isType("/obj/item/stack/rods") && C instanceof Stack) {
      const L = this.locate("/obj/structure/lattice");
      const W = this.locate("/obj/structure/lattice/catwalk");
      if (W) {
        user.toChat("<span class='warning'>There is already a catwalk here!</span>");
        return false;
      }
      if (L) {
        if (C.use(1)) {
          user.toChat("<span class='notice'>You construct a catwalk.</span>");
          this.playSound("sound/weapons/genhit.ogg", 50, true);
          world.spawn("/obj/structure/lattice/catwalk", this);
        } else user.toChat("<span class='warning'>You need two rods to build a catwalk!</span>");
        return false;
      }
      if (C.use(1)) {
        user.toChat("<span class='notice'>You construct a lattice.</span>");
        this.playSound("sound/weapons/genhit.ogg", 50, true);
        this.replaceWithLattice();
      } else user.toChat("<span class='warning'>You need one rod to build a lattice.</span>");
      return false;
    }
    if (C.isType("/obj/item/stack/tile/plasteel") && C instanceof Stack) {
      if (!this.canCoverUpHere()) return false;
      const L = this.locate("/obj/structure/lattice");
      if (L) {
        if (C.use(1)) {
          L.qdel();
          this.playSound("sound/weapons/genhit.ogg", 50, true);
          user.toChat("<span class='notice'>You build a floor.</span>");
          this.placeOnTop("/turf/open/floor/plating");
        } else user.toChat("<span class='warning'>You need one floor tile to build a floor!</span>");
      } else user.toChat("<span class='warning'>The plating is going to need some support! Place metal rods first.</span>");
      return false;
    }
    return false;
  }
}

/** /turf/open/openspace/debug: never turns to plating */
class DebugOpenSpace extends OpenSpace {
  override type = "/turf/open/openspace/debug";

  protected override updateMultiz(_pruneOnFail = false, init = false): boolean {
    super.updateMultiz(false, init);
    return true;
  }
}

registerType("/turf/open/openspace", OpenSpace);
registerType("/turf/open/openspace/debug", DebugOpenSpace);
