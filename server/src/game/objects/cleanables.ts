// Floor decals left by mobs: add_vomit_floor() (turfs/turf.dm) and add_splatter_floor() (living/blood.dm). Both
// carry copies of their source's diseases through the infective component.
import { world } from "../../engine/world";
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import { Living } from "../mobs/living";
import { Carbon, Human, VOMIT_PURPLE, VOMIT_TOXIC } from "../mobs/human";
import { addInfective, getStaticViruses } from "../disease/infective";
import { REAGENTS, type Reagents } from "../reagents/holder";
import { pick } from "../util";

/** MAX_SHOE_BLOODINESS and BLOOD_AMOUNT_PER_DECAL */
const MAX_SHOE_BLOODINESS = 100;
const BLOOD_AMOUNT_PER_DECAL = 20;

/**
 * Initialize() of a mergeable cleanable: a decal of the same type already on the turf takes the new one's place.
 * Returns the decal that ends up on the turf, and whether it is new.
 */
function placeDecal(type: string, T: Turf, viruses: ReturnType<typeof getStaticViruses>): { decal: Atom; fresh: boolean } {
  const existing = T.contents.find((c) => c.type === type && !c.destroyed);
  if (existing) return { decal: existing, fresh: false };
  const decal = world.spawn(type, T);
  if (viruses.length) addInfective(decal, viruses);
  return { decal, fresh: true };
}

/** add_vomit_floor(): toxins and blazaam make it look different, and the stomach's contents go into the pool */
export function addVomitFloor(T: Turf, M: Living, toxvomit = 0) {
  const { decal: V } = placeDecal("/obj/effect/decal/cleanable/vomit", T, getStaticViruses(M));
  if (V.destroyed) return;
  if (toxvomit === VOMIT_PURPLE) V.iconState = `vomitpurp_${pick([1, 4])}`;
  else if (toxvomit === VOMIT_TOXIC) V.iconState = `vomittox_${pick([1, 4])}`;
  V.changed();
  if (M instanceof Carbon) clearReagentsToVomitPool(M, V);
}

/** clear_reagents_to_vomit_pool(): a tenth goes into the vomit, and anything nourishing leaves the stomach */
function clearReagentsToVomitPool(M: Carbon, V: Atom) {
  const pool = (V as Atom & { reagents?: Reagents }).reagents;
  if (pool) M.reagents.transferTo(pool, M.reagents.total / 10);
  for (const R of [...M.reagents.list]) {
    if (!R.path.startsWith("/datum/reagent/consumable")) continue;
    if ((REAGENTS.get(R.path)?.nutrimentFactor ?? 0) > 0) M.reagents.remove(R.path, R.volume);
  }
}

/** add_splatter_floor(): a drip (up to five on a turf), or a blood splatter that gets bloodier */
export function addSplatterFloor(M: Living, T: Turf | null, smallDrip = false) {
  // get_blood_id(): only real blood splatters (monkeys bleed blood; most other mobs have none)
  if (M instanceof Human ? M.getBloodId() !== "/datum/reagent/blood" : !(M instanceof Carbon)) return;
  if (!T) T = M.getTurf();
  if (!T) return;
  const viruses = getStaticViruses(M);
  if (smallDrip) {
    const drop = T.contents.find((c) => c.type === "/obj/effect/decal/cleanable/blood/drip" && !c.destroyed) as (Atom & { drips?: number }) | undefined;
    if (drop) {
      drop.drips = drop.drips ?? 1;
      if (drop.drips < 5) {
        drop.drips++;
        drop.changed();
        return;
      }
      // The drip is replaced by a bigger splatter
      drop.qdel();
    } else {
      const d = world.spawn("/obj/effect/decal/cleanable/blood/drip", T);
      if (viruses.length) addInfective(d, viruses);
      return;
    }
  }
  let B = T.contents.find((c) => c.isType("/obj/effect/decal/cleanable/blood") && !c.destroyed) as (Atom & { bloodiness?: number }) | undefined;
  if (!B) {
    B = world.spawn("/obj/effect/decal/cleanable/blood/splatter", T) as Atom & { bloodiness?: number };
    if (viruses.length) addInfective(B, viruses);
  }
  B.bloodiness = B.bloodiness ?? 0;
  if (B.bloodiness < MAX_SHOE_BLOODINESS) B.bloodiness += BLOOD_AMOUNT_PER_DECAL;
}

world.events.on("addVomitFloor", (T: Turf, M: Living, toxvomit: number) => addVomitFloor(T, M, toxvomit));
world.events.on("addSplatterFloor", (M: Living, T: Turf | null, smallDrip: boolean) => addSplatterFloor(M, T, smallDrip));
