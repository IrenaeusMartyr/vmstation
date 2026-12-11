// backpack.dm's bag of holding, with the bluespace storage component's bag_of_holding.dm: a bag of holding put into
// another (or anything holding one) tears reality open, and what goes into the singularity blows it up
import type { Atom } from "../../engine/atom";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { explosion } from "../explosion";
import { prompts } from "../input";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { keyName, areaCoord, locName } from "../investigate";
import { isReebe } from "../antag/clockcult";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { Storage, bluespaceDumpContentAt } from "./storage";
import type { Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { Trait, GENERIC_TRAIT } from "../../engine/traits";
import { SupplyPack } from "../cargo/packs";
import { pick, pickNTake, shuffle } from "../util";

const BAG_OF_HOLDING = "/obj/item/storage/backpack/holding";

/** /obj/item/storage/backpack/holding */
export class BagOfHolding extends Storage {
  override type = BAG_OF_HOLDING;

  /** singularity_act(): it goes off, and is not itself eaten */
  override singularityAct(currentSize = 0): number {
    const dist = Math.max(currentSize - 2, 1);
    explosion(this.loc, dist, dist * 2, dist * 4);
    return 0;
  }

  /** The bluespace component's dump_content_at() */
  override dumpContentAt(dest: Atom, M: Mob): Promise<boolean> {
    return bluespaceDumpContentAt(this, dest, M);
  }

  /** bag_of_holding/handle_item_insertion(): one bag of holding into another asks first, then detonates */
  override handleItemInsertion(W: Item, preventWarning: boolean, user: Mob | null): boolean {
    if (W === this) return false; // don't put yourself into yourself.
    const matching = W.getAllContents().filter((A) => A !== this && A.isType(BAG_OF_HOLDING));
    if (W.isType(BAG_OF_HOLDING) || matching.length) {
      void this.detonate(W, user);
      return false;
    }
    return super.handleItemInsertion(W, preventWarning, user);
  }

  private async detonate(W: Item, user: Mob | null) {
    if (!user) return;
    const safety = await prompts.alert(user, "Doing this will have extremely dire consequences for the station and its crew. Be sure you know what you're doing.", `Put in ${this.name}?`, ["Abort", "Proceed"]);
    if (safety !== "Proceed" || this.destroyed || W.destroyed || user.destroyed || !(user instanceof Living) || !user.canUseTopic(this, true, user instanceof Carbon)) return;
    const loccheck = this.getTurf();
    if (!loccheck) return;
    if (isReebe(loccheck.z)) {
      user.visibleMessage(`<span class='warning'>An unseen force knocks ${e(user.name)} to the ground!</span>`, "<span class='big_brass'>\"I think not!\"</span>");
      user.paralyze(60);
      return;
    }
    user.toChat("<span class='danger'>The Bluespace interfaces of the two devices catastrophically malfunction!</span>");
    W.qdel();
    world.playSound(loccheck, "sound/effects/supermatter.ogg", 200, true);
    messageAdmins(`${keyName(user)} detonated a bag of holding at ${areaCoord(loccheck)}.`);
    log(LogCategory.Game, `${keyName(user)} detonated a bag of holding at ${locName(loccheck)}.`);
    user.gib(true, true, true);
    world.spawn("/obj/singularity/boh_tear", loccheck);
    this.qdel();
  }
}

registerType(BAG_OF_HOLDING, BagOfHolding);

const FLAT_SATCHEL = "/obj/item/storage/backpack/satchel/flat";
const INVISIBILITY_OBSERVER = 60;

/** /obj/item/storage/backpack/satchel/flat: the smuggler's satchel, slim enough to hide under a floor tile */
export class FlatSatchel extends Storage {
  override type = FLAT_SATCHEL;

  /** PopulateContents(): two picks from the contraband crate's list (the empty one's returns, the tools one adds to it) */
  populateContents() {
    if (this.isType(`${FLAT_SATCHEL}/empty`)) return;
    const C = new SupplyPack("/datum/supply_pack/costumes_toys/randomised/contraband");
    for (let i = 0; i < 2; i++) {
      const ctype = pick(C.contains);
      if (ctype) world.spawn(ctype, this);
    }
  }

  /** hide(): under an intact floor it's invisible, anchored (or it could be pulled about invisibly) and T-ray visible */
  hide(intact: boolean) {
    if (intact) {
      this.invisibility = INVISIBILITY_OBSERVER;
      this.anchored = true; // otherwise you can start pulling, cover it, and drag around an invisible backpack.
      this.iconState = `${initial(this.type, "iconState")}2`;
      this.addTrait(Trait.TRayVisible, GENERIC_TRAIT);
    } else {
      this.invisibility = Number(initial(this.type, "invisibility") ?? 0);
      this.anchored = false;
      this.iconState = String(initial(this.type, "iconState"));
      this.removeTrait(Trait.TRayVisible, GENERIC_TRAIT);
    }
  }
}

// turf/levelupdate(): space never hides anything
world.events.on("turfChanged", (fresh: Turf) => {
  for (const c of fresh.contents) if (c instanceof FlatSatchel && c.level === 1) c.hide(!fresh.isType("/turf/open/space") && !!fresh.intact);
});

/** find_satchel_suitable_turfs(): every floor on the station that isn't plating */
function findSatchelSuitableTurfs(): Turf[] {
  const suitable: Turf[] = [];
  for (const lvl of world.levelsWithTrait("station")) for (const t of lvl.turfs) if (t?.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating")) suitable.push(t);
  return shuffle(suitable);
}

/** SSminor_mapping.place_satchels(): ten smuggler's satchels hidden under the station's floors */
export function placeSatchels(amount = 10) {
  const turfs = findSatchelSuitableTurfs();
  while (turfs.length && amount > 0) {
    const T = pickNTake(turfs)!;
    const S = world.spawn<FlatSatchel>(FLAT_SATCHEL, T);
    S.hide(true);
    amount--;
  }
}
world.events.on("roundStart", () => placeSatchels());

registerType(FLAT_SATCHEL, FlatSatchel);
