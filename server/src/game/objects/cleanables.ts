// Floor decals left by mobs: add_vomit_floor() (turfs/turf.dm) and add_splatter_floor() (living/blood.dm). Both
// carry copies of their source's diseases through the infective component.
import { world } from "../../engine/world";
import type { Turf } from "../../engine/turf";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import { initial } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { BLOOD_VOLUME_NORMAL, Carbon, Human, VOMIT_PURPLE, VOMIT_TOXIC } from "../mobs/human";
import { Shoes } from "../items/items";
import { randomBloodType } from "../mobs/names";
import { BloodState, BLOODY_FOOTPRINT_BASE_ALPHA, BLOOD_AMOUNT_PER_DECAL, BLOOD_GAIN_PER_STEP, BLOOD_LOSS_PER_STEP, MAX_SHOE_BLOODINESS } from "../blood_states";
import { Trait } from "../../engine/traits";
import { dirTo, EAST, NORTH, SOUTH, turnDir, WEST, type Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Cleanable } from "../effects/effects";
import { hasGravity } from "../power/gravity";
import { addBloodDNA, bloodOf, bloodReplaceDecal, returnBloodDNA } from "../forensics";
import { addInfective, getStaticViruses } from "../disease/infective";
import type { Reagents } from "../reagents/holder";
import { ConsumableReagent } from "../reagents/food_reagents";
import { pick, prob } from "../util";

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

/** add_splatter_floor(): a drip (up to five on a turf, the fifth replaced by a splatter), or a blood decal that gets
 *  bloodier, either carrying the mob's blood */
export function addSplatterFloor(M: Living, T: Turf | null, smallDrip = false) {
  T ??= M.getTurf();
  if (!T) return;
  // Aliens leave their own blood, and cyborgs oil, one to a turf
  if (M.isType("/mob/living/carbon/alien")) {
    const B = T.contents.find((c) => c.isType("/obj/effect/decal/cleanable/xenoblood") && !c.destroyed) ?? world.spawn("/obj/effect/decal/cleanable/xenoblood", T);
    addBloodDNA(B, bloodOf(M));
    return;
  }
  if (M.isType("/mob/living/silicon/robot")) {
    if (!T.contents.some((c) => c.isType("/obj/effect/decal/cleanable/oil") && !c.destroyed)) world.spawn("/obj/effect/decal/cleanable/oil", T);
    return;
  }
  if (M.getBloodId() !== "/datum/reagent/blood") return;
  let tempBloodDNA: Map<string, string> | null = null;
  if (smallDrip) {
    // Only a certain number of drips (or one large splatter) can be on a given turf.
    const drop = T.contents.find((c) => c instanceof BloodDrip) as BloodDrip | undefined;
    if (drop) {
      if (drop.drips < 5) {
        drop.drips++;
        drop.addDrip(pick(drop.randomIconStates ?? []));
        transferMobBloodDNA(drop, M);
        return;
      }
      // we transfer the dna from the drip to the splatter
      tempBloodDNA = returnBloodDNA(drop);
      // the drip is replaced by a bigger splatter
      drop.qdel();
    } else {
      const fresh = world.spawn<BloodDrip>("/obj/effect/decal/cleanable/blood/drip", T);
      const viruses = getStaticViruses(M);
      if (viruses.length && !fresh.destroyed) addInfective(fresh, viruses);
      transferMobBloodDNA(fresh, M);
      return;
    }
  }
  // Find a blood decal or create a new one.
  let B = T.contents.find((c) => c.isType("/obj/effect/decal/cleanable/blood") && !c.destroyed) as Cleanable | undefined;
  if (!B) {
    B = world.spawn<Cleanable>("/obj/effect/decal/cleanable/blood/splatter", T);
    const viruses = getStaticViruses(M);
    if (viruses.length && !B.destroyed) addInfective(B, viruses);
  }
  // add more blood, up to a limit
  if (B.bloodiness < MAX_SHOE_BLOODINESS) B.bloodiness += BLOOD_AMOUNT_PER_DECAL;
  // give blood info to the blood decal.
  transferMobBloodDNA(B, M);
  if (tempBloodDNA) addBloodDNA(B, tempBloodDNA);
}

/** cleanable/Crossed(): a human walking through it in shoes that can take blood picks some up */
Cleanable.bloodyShoes = (C: Cleanable, O: Movable) => {
  if (!(O instanceof Human)) return;
  const S = O.slots.shoes;
  if (!(S instanceof Shoes) || !C.bloodState || !C.bloodiness || O.hasTrait(Trait.LightStep)) return;
  if (!S.canBeBloody) return;
  const addBlood = C.bloodiness >= BLOOD_GAIN_PER_STEP ? BLOOD_GAIN_PER_STEP : C.bloodiness;
  C.bloodiness -= addBlood;
  S.bloodyShoes[C.bloodState] = Math.min(MAX_SHOE_BLOODINESS, (S.bloodyShoes[C.bloodState] ?? 0) + addBlood);
  addBloodDNA(S, returnBloodDNA(C));
  S.bloodState = C.bloodState;
  C.updateIcon();
  O.updateIcon();
};

/** transfer_mob_blood_dna(): the mob's blood on it; false if it was already there */
function transferMobBloodDNA(A: Atom, L: Living): boolean {
  const newBloodDNA = bloodOf(L);
  if (!newBloodDNA.size) return false;
  const oldLength = returnBloodDNA(A).size;
  addBloodDNA(A, newBloodDNA);
  return returnBloodDNA(A).size !== oldLength;
}

/** /obj/effect/decal/cleanable/blood: a puddle that merges with one already there, pooling the blood */
export class Blood extends Cleanable {
  override type = "/obj/effect/decal/cleanable/blood";
  override replaceDecal(C: Cleanable): boolean {
    bloodReplaceDecal(this, C);
    return super.replaceDecal(C);
  }
}

/** /obj/effect/decal/cleanable/blood/old: dried, of someone unknown */
export class OldBlood extends Blood {
  override type = "/obj/effect/decal/cleanable/blood/old";
  override initialize() {
    // Needs to happen before ..()
    addBloodDNA(this, new Map([["Non-human DNA", randomBloodType()]]));
    super.initialize();
    if (this.destroyed) return;
    // change from the normal blood icon selected from random_icon_states in the parent's Initialize to the old dried
    // up blood.
    this.iconState = `${this.iconState}-old`;
  }
}

/** /obj/effect/decal/cleanable/blood/xtracks: something with acid for blood was here */
export class XenoTracks extends Blood {
  override type = "/obj/effect/decal/cleanable/blood/xtracks";
  override initialize() {
    super.initialize();
    if (!this.destroyed) addBloodDNA(this, new Map([["Unknown DNA", "X*"]]));
  }
}

/** /obj/effect/decal/cleanable/blood/drip: up to five drips on a tile, each an overlay of its own */
export class BloodDrip extends Blood {
  override type = "/obj/effect/decal/cleanable/blood/drip";
  drips = 1;
  private dripOverlays: Overlay[] = [];
  addDrip(state: string) {
    this.dripOverlays.push({ icon: this.icon, state });
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), ...this.dripOverlays];
  }
  override canBloodcrawlIn(): boolean {
    return true;
  }
}

/** /obj/effect/decal/cleanable/blood/footprints: the prints bloody shoes leave, a step in and a step out each way */
export class Footprints extends Blood {
  override type = "/obj/effect/decal/cleanable/blood/footprints";
  enteredDirs = 0;
  exitedDirs = 0;
  /** shoe_types: what made them */
  shoeTypes = new Set<string>();

  /**
   * A departure: the original's footprints keep their type's icon_state, "blood1", under the prints, so every tile
   * of them showed a red print facing south as well, oil and xeno prints included. Only the prints are drawn
   */
  override initialize() {
    super.initialize();
    this.iconState = "";
  }

  override crossed(O: Movable, oldLoc: Atom | null) {
    super.crossed(O, oldLoc);
    this.footstep(O, "entered");
  }
  override uncrossed(O: Movable) {
    super.uncrossed(O);
    this.footstep(O, "exited");
  }
  private footstep(O: Movable, way: "entered" | "exited") {
    if (!(O instanceof Human)) return;
    const S = O.slots.shoes;
    if (!(S instanceof Shoes) || !S.bloodyShoes[this.bloodState]) return;
    S.bloodyShoes[this.bloodState] = Math.max(S.bloodyShoes[this.bloodState] - BLOOD_LOSS_PER_STEP, 0);
    this.shoeTypes.add(S.type);
    const dirs = way === "entered" ? this.enteredDirs : this.exitedDirs;
    if (dirs & O.dir) return;
    if (way === "entered") this.enteredDirs |= O.dir;
    else this.exitedDirs |= O.dir;
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    for (const Ddir of CARDINALS) {
      if (this.enteredDirs & Ddir) o.push({ icon: this.icon, state: `${this.bloodState}1`, dir: Ddir });
      if (this.exitedDirs & Ddir) o.push({ icon: this.icon, state: `${this.bloodState}2`, dir: Ddir });
    }
    return o;
  }
  override updateIcon() {
    this.alpha = BLOODY_FOOTPRINT_BASE_ALPHA + this.bloodiness;
    super.updateIcon();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    // The original's lines end in "\n" as well as being joined by one, which left a blank line after each; here the
    // examine's <br> between them is enough
    if (this.shoeTypes.size) {
      out.push("You recognise the footprints as belonging to:");
      for (const shoe of this.shoeTypes) {
        const icon = `<span data-icon='${escapeHtml(String(initial(shoe, "icon") ?? ""))}' data-state='${escapeHtml(String(initial(shoe, "iconState") ?? ""))}'></span>`;
        out.push(`${icon} Some <B>${escapeHtml(String(initial(shoe, "name") ?? shoe))}</B>.`);
      }
    }
    return out;
  }
  /** replace_decal(): we only replace footprints of the same type as us */
  override replaceDecal(C: Cleanable): boolean {
    if (this.bloodState !== C.bloodState) return false;
    return super.replaceDecal(C);
  }
  override canBloodcrawlIn(): boolean {
    return this.bloodState !== BloodState.Oil && this.bloodState !== BloodState.NotBloody;
  }
}

/** /obj/effect/decal/cleanable/trail_holder: the smears left by something dragged while bleeding, one per direction */
export class TrailHolder extends Cleanable {
  override type = "/obj/effect/decal/cleanable/trail_holder";
  override canBloodcrawlIn(): boolean {
    return true;
  }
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
/** /obj/effect/decal/cleanable/vomit: a flyperson drinks it up */
class Vomit extends Cleanable {
  override type = "/obj/effect/decal/cleanable/vomit";
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!(user instanceof Human) || user.species.id !== "fly") return false;
    this.playSound("sound/items/drink.ogg", 50, true); // slurp
    user.visibleMessage(`<span class='alert'>${escapeHtml(user.name)} extends a small proboscis into the vomit pool, sucking it with a slurping sound.</span>`);
    for (const R of [...this.reagents.list]) {
      if (!(R instanceof ConsumableReagent) || R.nutrimentFactor <= 0) continue;
      user.adjustNutrition(R.nutrimentFactor * R.volume);
      this.reagents.remove(R.type, R.volume);
    }
    if (user.reagents) this.reagents.transferTo(user.reagents, this.reagents.total);
    this.qdel();
    return true;
  }
}

/** /obj/effect/decal/cleanable/food/salt: no snailperson crosses it */
class SaltPile extends Cleanable {
  override type = "/obj/effect/decal/cleanable/food/salt";
  override canPass(AM: Movable): boolean {
    if (!(AM instanceof Human) || AM.species.id !== "snail") return true;
    AM.toChat("<span class='danger'>Your path is obstructed by <span class='phobia'>salt</span>.</span>");
    return false;
  }
}

registerType("/obj/effect/decal/cleanable/vomit", Vomit);
registerType("/obj/effect/decal/cleanable/food/salt", SaltPile);
registerType("/obj/effect/decal/cleanable/trail_holder", TrailHolder);
registerType("/obj/effect/decal/cleanable/blood", Blood);
registerType("/obj/effect/decal/cleanable/blood/xtracks", XenoTracks);
registerType("/obj/effect/decal/cleanable/blood/old", OldBlood);
registerType("/obj/effect/decal/cleanable/blood/drip", BloodDrip);
registerType("/obj/effect/decal/cleanable/blood/footprints", Footprints);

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
