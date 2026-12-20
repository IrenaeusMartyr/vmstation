// Retaliating mobs: the clowns (retaliate/clown.dm) honking when touched, hurt badly by heat and cold, dropping banana
// peels about them and dosing whoever they hit, the living lube slicking the floor under it; the frog (frog.dm),
// rarely a smug one, croaking when stepped over; the ghosts (ghost.dm) glowing faintly under random names; and the
// geese (goose.dm), going for people at random, Birdboat gobbling up gross food and vomiting it back up as it waddles
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import type { Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import type { Movable } from "../../../engine/movable";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { initial, pathOf } from "../../../engine/typetree";
import { ALL_DIRS } from "@vmstation/shared";
import { RetaliateAnimal } from "../simple";
import { Living, MobSize } from "../living";
import { OpenTurf } from "../../turfs/turfs";
import { TurfWet } from "../../turfs/wet_floor";
import { getAtmosAdjacentTurfs } from "../../atmos/air";
import { Food, GROSS } from "../../reagents/containers";
import type { Reagents } from "../../reagents/holder";
import { addVomitFloor } from "../../objects/cleanables";
import { CooldownAction, ActionCheck } from "../../action";
import { namesFile } from "../../strings";
import { pick, prob, rand } from "../../util";

const CLOWN = "/mob/living/simple_animal/hostile/retaliate/clown";
const GOOSE = "/mob/living/simple_animal/hostile/retaliate/goose";
const SPLAT_SOUND = "sound/effects/splat.ogg";

// ---- clowns ----
/** /mob/living/simple_animal/hostile/retaliate/clown */
export class Clown extends RetaliateAnimal {
  override type = CLOWN;
  /** If there's no time set it won't spawn */
  bananaTime = 0;
  bananaType: unknown = "/obj/item/grown/bananapeel";
  attackReagent: unknown = null;

  /** handle_temperature_damage(): ten a time from the cold, fifteen from the heat */
  override handleTemperatureDamage() {
    if (this.bodytemperature < this.minbodytemp) this.adjustBruteLoss(10);
    else if (this.bodytemperature > this.maxbodytemp) this.adjustBruteLoss(15);
  }

  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    this.playSound("sound/items/bikehorn.ogg", 50, true);
    return r;
  }

  /** Life(): a banana peel dropped next to it every few seconds, if it drops them */
  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed) return;
    if (this.bananaTime && this.bananaTime < world.time) {
      const T = this.getTurf();
      const adjacent = T ? getAtmosAdjacentTurfs(T, true) : [];
      const type = pathOf(this.bananaType);
      if (type && adjacent.length) world.spawn(type, pick(adjacent));
      this.bananaTime = world.time + rand(30, 60) * 100;
    }
  }

  /** AttackingTarget(): a landed hit doses them with its reagent */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    const reagent = pathOf(this.attackReagent);
    if (reagent && r && t instanceof Living) (t as Living & { reagents?: Reagents | null }).reagents?.add(reagent, rand(1, 5));
    return r;
  }
}

/** /mob/living/simple_animal/hostile/retaliate/clown/lube: lube wherever it oozes */
export class LivingLube extends Clown {
  override type = `${CLOWN}/lube`;
  override life(seconds: number) {
    super.life(seconds);
    const OT = this.getTurf();
    if (OT instanceof OpenTurf) OT.makeSlippery(TurfWet.Lube, 10000);
  }
}

// ---- the frog ----
/** /mob/living/simple_animal/hostile/retaliate/frog */
export class Frog extends RetaliateAnimal {
  override type = "/mob/living/simple_animal/hostile/retaliate/frog";
  steppedSound = "sound/effects/huuu.ogg";
  override initialize() {
    super.initialize();
    if (prob(1)) {
      this.name = "rare frog";
      this.desc = "It seems a little smug.";
      this.iconState = "rare_frog";
      this.iconLiving = "rare_frog";
      this.iconDead = "rare_frog_dead";
      this.butcherResults = { "/obj/item/reagent_containers/food/snacks/nugget": 5 };
    }
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    if (!this.stat && AM instanceof Living && AM.mobSize > MobSize.Tiny) this.playSound(this.steppedSound, 50, true);
    super.crossed(AM, oldLoc);
  }
}

// ---- ghosts ----
/** /mob/living/simple_animal/hostile/retaliate/ghost: glows like a visible player ghost, under a random name */
export class GhostMob extends RetaliateAnimal {
  override type = "/mob/living/simple_animal/hostile/retaliate/ghost";
  ghostHairStyle: string | null = null;
  ghostHairColor: string | null = null;
  ghostFacialHairStyle: string | null = null;
  ghostFacialHairColor: string | null = null;
  /** If you want random names for ghosts or not */
  random = true;
  override initialize() {
    super.initialize();
    this.giveHair();
    // Same glowing as visible player ghosts
    this.lightRange = 1;
    this.lightPower = 2;
    if (this.random) this.name = `ghost of ${pick(namesFile(rand(0, 1) ? "first_female" : "first_male"))} ${pick(namesFile("last"))}`;
  }
  /** give_hair() */
  giveHair() {
    if (this.ghostHairStyle !== null) this.addOverlay({ icon: "icons/mob/human_face", state: `hair_${this.ghostHairStyle}`, alpha: 200, color: this.ghostHairColor ?? undefined });
    if (this.ghostFacialHairStyle !== null) this.addOverlay({ icon: "icons/mob/human_face", state: `facial_${this.ghostFacialHairStyle}`, alpha: 200, color: this.ghostFacialHairColor ?? undefined });
  }
}

// ---- geese ----
/** GOOSE_SATIATED */
const GOOSE_SATIATED = 50;

/** /mob/living/simple_animal/hostile/retaliate/goose: it's loose, and now and then it just goes for people */
export class Goose extends RetaliateAnimal {
  override type = GOOSE;
  randomRetaliate = true;
  override handleAutomatedMovement(): unknown {
    const r = super.handleAutomatedMovement();
    if (prob(5) && this.randomRetaliate) this.retaliate();
    return r;
  }
}

/** /datum/action/cooldown/vomit: never put on cooldown, so always there to use */
class GooseVomitAction extends CooldownAction {
  override name = "Vomit";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "vomit";
  override iconIcon = "icons/mob/animal";
  override cooldownTime = 25000;
  override trigger(): boolean {
    if (!super.trigger()) return false;
    const vomit = this.owner;
    if (!(vomit instanceof GooseVomit)) return false;
    if (!vomit.vomiting) {
      vomit.vomitPrestart(vomit.vomitTimeBonus + 2500);
      vomit.vomitCoefficient = 1;
      vomit.vomitTimeBonus = 0;
    }
    return true;
  }
}

/** /mob/living/simple_animal/hostile/retaliate/goose/vomit: Birdboat, sick from too much maintenance trash */
export class GooseVomit extends Goose {
  override type = `${GOOSE}/vomit`;
  vomiting = false;
  vomitCoefficient = 1;
  vomitTimeBonus = 0;
  goosevomit: GooseVomitAction | null = null;

  override initialize() {
    super.initialize();
    this.goosevomit = new GooseVomitAction();
    this.goosevomit.grant(this);
  }
  override destroy() {
    this.goosevomit?.destroy();
    this.goosevomit = null;
    super.destroy();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push("<span class='notice'>Somehow, it still looks hungry.</span>");
    return out;
  }
  override attackedBy(item: Item, user: Mob) {
    super.attackedBy(item, user);
    if (item instanceof Food) this.feed(item);
  }

  /** feed(): only gross food, until it's full */
  feed(tasty: Food) {
    if (this.contents.length > GOOSE_SATIATED) {
      this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} looks too full to eat ${escapeHtml(tasty.name)}!</span>`);
      return;
    }
    if (tasty.foodtype & GROSS) {
      this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} hungrily gobbles up ${escapeHtml(tasty.name)}!</span>`);
      tasty.forceMove(this);
      this.playSound("sound/items/eatfood.ogg", 70, true);
      this.vomitCoefficient += 3;
      this.vomitTimeBonus += 200;
    } else this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} refuses to eat ${escapeHtml(tasty.name)}.</span>`);
  }

  /** vomit(): a single food item from its guts half the time, otherwise just vomit */
  vomit() {
    const T = this.getTurf();
    const consumed = this.contents.find((c) => c instanceof Food);
    if (prob(50) && consumed) void this.barfFood(consumed);
    else if (T) {
      T.playSound(SPLAT_SOUND, 50, true);
      addVomitFloor(T, this);
    }
  }

  /** barf_food(): out it comes and off it flies, landing in a puddle of sick */
  async barfFood(A: Atom, hard = false) {
    if (!(A instanceof Food)) return;
    let currentTurf = this.getTurf();
    if (!currentTurf) return;
    A.forceMove(currentTurf);
    // Pick a random direction to toss them in
    const destination = edgeTargetTurf(currentTurf, pick(ALL_DIRS));
    const throwRange = hard ? rand(2, 8) : 1;
    A.safeThrowAt(destination, throwRange, 2);
    await new Promise<void>((r) => this.addTimer(r, 200));
    if (this.destroyed || A.destroyed) return;
    currentTurf = A.getTurf();
    if (!currentTurf) return;
    addVomitFloor(currentTurf, this);
    currentTurf.playSound(SPLAT_SOUND, 50, true);
  }

  /** vomit_prestart(): 13 is the length of the vomit_start animation */
  vomitPrestart(duration: number) {
    this.flick("vomit_start");
    this.addTimer(() => this.vomitStart(duration), 1300);
  }

  vomitStart(duration: number) {
    this.vomiting = true;
    this.iconState = "vomit";
    this.vomit();
    this.addTimer(() => void this.vomitPreend(), duration);
  }

  /** vomit_preend(): get rid of any food left in the poor thing */
  async vomitPreend() {
    for (const consumed of [...this.contents]) {
      if (!(consumed instanceof Food)) continue;
      void this.barfFood(consumed, true);
      await new Promise<void>((r) => this.addTimer(r, 100));
      if (this.destroyed) return;
    }
    this.vomitEnd();
  }

  vomitEnd() {
    this.flick("vomit_end");
    this.vomiting = false;
    this.iconState = String(initial(this.type, "iconState") ?? "goose");
  }

  /** Moved(): it keeps vomiting as it moves; otherwise it eats what's on its tile while it stays, then may get sick */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.vomiting) {
      // Its supposed to keep vomiting if you move
      this.vomit();
      return;
    }
    void this.grazeHere();
  }

  private async grazeHere() {
    const currentTurf = this.getTurf();
    while (!this.destroyed && currentTurf && currentTurf === this.getTurf()) {
      const tasty = currentTurf.contents.find((c) => c instanceof Food) as Food | undefined;
      if (tasty) this.feed(tasty);
      await new Promise<void>((r) => this.addTimer(r, 200));
    }
    if (this.destroyed) return;
    if (prob(this.vomitCoefficient * 0.2)) {
      this.vomitPrestart(this.vomitTimeBonus + 2500);
      this.vomitCoefficient = 1;
      this.vomitTimeBonus = 0;
    }
  }
}

/** get_edge_target_turf() */
function edgeTargetTurf(T: Turf, direction: number): Turf | null {
  const L = world.level(T.z);
  if (!L) return null;
  const x = direction & 4 ? L.width : direction & 8 ? 1 : T.x;
  const y = direction & 1 ? L.height : direction & 2 ? 1 : T.y;
  return world.turfAt(x, y, T.z);
}

registerType(CLOWN, Clown);
registerType(`${CLOWN}/lube`, LivingLube);
registerType("/mob/living/simple_animal/hostile/retaliate/frog", Frog);
registerType("/mob/living/simple_animal/hostile/retaliate/ghost", GhostMob);
registerType(GOOSE, Goose);
registerType(`${GOOSE}/vomit`, GooseVomit);
