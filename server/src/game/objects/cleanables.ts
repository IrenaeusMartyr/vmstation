// Floor decals left by mobs: add_vomit_floor() (turfs/turf.dm) and add_splatter_floor() (living/blood.dm). Both
// carry copies of their source's diseases through the infective component.
import { world } from "../../engine/world";
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import { Living } from "../mobs/living";
import { BLOOD_VOLUME_NORMAL, Carbon, VOMIT_PURPLE, VOMIT_TOXIC } from "../mobs/human";
import { dirTo, EAST, NORTH, SOUTH, turnDir, WEST, type Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Cleanable } from "../effects/effects";
import { hasGravity } from "../power/gravity";
import { addBloodDNA, bloodOf } from "../forensics";
import { addInfective, getStaticViruses } from "../disease/infective";
import type { Reagents } from "../reagents/holder";
import { ConsumableReagent } from "../reagents/food_reagents";
import { pick, prob } from "../util";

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
    if (R instanceof ConsumableReagent && R.nutrimentFactor > 0) M.reagents.remove(R.type, R.volume);
  }
}

/** add_splatter_floor(): a drip (up to five on a turf), or a blood splatter that gets bloodier */
export function addSplatterFloor(M: Living, T: Turf | null, smallDrip = false) {
  if (M.getBloodId() !== "/datum/reagent/blood") return;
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

/** /obj/effect/decal/cleanable/trail_holder: the smears left by something dragged while bleeding, one per direction */
export class TrailHolder extends Cleanable {
  override type = "/obj/effect/decal/cleanable/trail_holder";
  existingDirs: number[] = [];
  private trails: Overlay[] = [];
  addTrail(trailType: string, dir: number) {
    this.existingDirs.push(dir);
    this.trails.push({ icon: "icons/effects/blood", state: trailType, dir });
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), ...this.trails];
  }
}
registerType("/obj/effect/decal/cleanable/trail_holder", TrailHolder);

const CARDINALS = [NORTH, SOUTH, EAST, WEST];

/** makeTrail(): someone dragged while lying down and bleeding smears blood behind them, losing a little of it */
export function makeTrail(L: Living, targetTurf: Turf | null, start: Atom | null, direction: number) {
  if (!hasGravity(L.getTurf())) return;
  if (!start?.isTurf()) return;
  // checks for blood splatter already on the floor
  const bloodExists = start.contents.some((c) => c instanceof TrailHolder && !c.destroyed);
  const trailType = L.getTrail();
  if (!trailType || !(L instanceof Carbon)) return;
  const bruteRatio = Math.round((L.getBruteLoss() / L.maxHealth) * 10) / 10;
  // don't leave trail if blood volume below a threshold that depends on our brute damage
  if (!L.bloodVolume || L.bloodVolume <= Math.max(BLOOD_VOLUME_NORMAL * (1 - bruteRatio * 0.25), 0)) return;
  L.bloodVolume = Math.max(L.bloodVolume - Math.max(1, bruteRatio * 2), 0);
  const back = targetTurf ? dirTo(targetTurf.x, targetTurf.y, start.x, start.y) : 0;
  let newdir = back;
  if (newdir !== direction) {
    newdir |= direction;
    // N + S
    if (newdir === 3) newdir = NORTH;
    // E + W
    else if (newdir === 12) newdir = EAST;
  }
  if (CARDINALS.includes(newdir) && prob(50)) newdir = turnDir(back, 180);
  if (!bloodExists) {
    const TH = world.spawn("/obj/effect/decal/cleanable/trail_holder", start);
    const viruses = getStaticViruses(L);
    if (viruses.length) addInfective(TH, viruses);
  }
  for (const TH of start.contents) {
    if (!(TH instanceof TrailHolder) || TH.destroyed) continue;
    // maximum amount of overlays is 16 (all light & heavy directions filled)
    if ((!TH.existingDirs.includes(newdir) || trailType === "trails_1" || trailType === "trails_2") && TH.existingDirs.length <= 16) {
      TH.addTrail(trailType, newdir);
      addBloodDNA(TH, bloodOf(L));
    }
  }
}

world.events.on("makeTrail", (L: Living, targetTurf: Turf | null, start: Atom | null, direction: number) => makeTrail(L, targetTurf, start, direction));
world.events.on("addVomitFloor", (T: Turf, M: Living, toxvomit: number) => addVomitFloor(T, M, toxvomit));
world.events.on("addSplatterFloor", (M: Living, T: Turf | null, smallDrip: boolean) => addSplatterFloor(M, T, smallDrip));
