// The snack subtypes with code of their own, from food/snacks_*.dm and food/snacks/: meat named for whoever it came
// from through slicing and cooking, dough rolled flat, the steamed ham, the human burger, eat verbs, chicken nuggets,
// monkey cubes, donuts, the fey biscuit and pie, stacked pancakes, the egg's crayons and splat, soups, spaghetti that
// falls out of pockets, the robo pizza's nanomachines and the Arnold pizza
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Snack } from "../reagents/containers";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { pick, prob, rand } from "../util";
import { fingerprintsLast } from "../forensics";
import { getMobByUserkey } from "../util";
import { areaCoord, keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { addSpill } from "../components/spill";
import { Trait } from "../../engine/traits";
import { mindOf } from "../mind";

const SNACKS = "/obj/item/reagent_containers/food/snacks";

/** An Initialize() that only picks the eat verb */
function eatverbSnack(path: string, verbs: readonly string[]) {
  class EatverbSnack extends Snack {
    override type = path;
    override initialize() {
      super.initialize();
      this.eatverb = pick(verbs);
    }
  }
  registerType(path, EatverbSnack);
  return EatverbSnack;
}

// ---- food/snacks/meat.dm ----

/** /obj/item/reagent_containers/food/snacks/meat: who it came from */
export class Meat extends Snack {
  override type = `${SNACKS}/meat`;
  subjectname = "";
  subjectjob: string | null = null;
}

/** meat/rawcutlet: cooked into a cutlet named for its meat */
export class RawCutlet extends Meat {
  override type = `${SNACKS}/meat/rawcutlet`;
  meatType = "meat";
  override initializeCookedFood(S: Snack, cookingEfficiency = 1) {
    super.initializeCookedFood(S, cookingEfficiency);
    S.name = `${this.meatType} cutlet`;
  }
}

/** meat/rawcutlet/plain/human */
class HumanRawCutlet extends RawCutlet {
  override type = `${SNACKS}/meat/rawcutlet/plain/human`;
  override initializeCookedFood(S: Snack, cookingEfficiency = 1) {
    super.initializeCookedFood(S, cookingEfficiency);
    if (this.subjectname) S.name = `${this.subjectname} ${initial(S.type, "name")}`;
    else if (this.subjectjob) S.name = `${this.subjectjob} ${initial(S.type, "name")}`;
  }
}

/** meat/slab: cutlets in its colour and named for it; cooked into its steak */
export class MeatSlab extends Meat {
  override type = `${SNACKS}/meat/slab`;
  override initializeSlice(slice: Snack, reagentsPerSlice: number) {
    super.initializeSlice(slice, reagentsPerSlice);
    slice.addOverlay({ icon: this.icon, state: "rawcutlet_coloration", color: this.fillingColor });
    slice.fillingColor = this.fillingColor;
    slice.name = `raw ${this.name} cutlet`;
    (slice as RawCutlet).meatType = this.name;
  }
  override initializeCookedFood(S: Snack, cookingEfficiency = 1) {
    super.initializeCookedFood(S, cookingEfficiency);
    S.name = `${this.name} steak`;
  }
}

/** meat/slab/human: the cutlets and steaks keep whose meat it was */
class HumanSlab extends MeatSlab {
  override type = `${SNACKS}/meat/slab/human`;
  override initializeSlice(slice: Snack, reagentsPerSlice: number) {
    super.initializeSlice(slice, reagentsPerSlice);
    const S = slice as Meat;
    S.subjectname = this.subjectname;
    S.subjectjob = this.subjectjob;
    if (this.subjectname) slice.name = `raw ${this.subjectname} cutlet`;
    else if (this.subjectjob) slice.name = `raw ${this.subjectjob} cutlet`;
  }
  override initializeCookedFood(S: Snack, cookingEfficiency = 1) {
    super.initializeCookedFood(S, cookingEfficiency);
    const M = S as Meat;
    M.subjectname = this.subjectname;
    M.subjectjob = this.subjectjob;
    if (this.subjectname) S.name = `${this.subjectname} meatsteak`;
    else if (this.subjectjob) S.name = `${this.subjectjob} meatsteak`;
  }
}

/** meat/slab/goliath: lava cooks it */
class GoliathSlab extends MeatSlab {
  override type = `${SNACKS}/meat/slab/goliath`;
  override burn() {
    this.visibleMessage(`${e(this.name)} finishes cooking!`);
    world.spawn(`${SNACKS}/meat/steak/goliath`, this.loc);
    this.qdel();
  }
}

registerType(`${SNACKS}/meat`, Meat);
registerType(`${SNACKS}/meat/rawcutlet`, RawCutlet);
registerType(`${SNACKS}/meat/rawcutlet/plain/human`, HumanRawCutlet);
registerType(`${SNACKS}/meat/slab`, MeatSlab);
registerType(`${SNACKS}/meat/slab/human`, HumanSlab);
registerType(`${SNACKS}/meat/slab/goliath`, GoliathSlab);

// ---- food/snacks/dough.dm: a rolling pin flattens dough and cake batter, on a surface ----

function rollable(path: string, result: string) {
  class Rollable extends Snack {
    override type = path;
    override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean {
      if (!I.isType("/obj/item/kitchen/rollingpin")) return super.attackBy(I, user, params);
      if (this.loc?.isTurf()) {
        world.spawn(result, this.loc);
        user.toChat(`<span class='notice'>You flatten ${e(this.name)}.</span>`);
        this.qdel();
      } else user.toChat(`<span class='warning'>You need to put ${e(this.name)} on a surface to roll it out!</span>`);
      return false;
    }
  }
  registerType(path, Rollable);
}
rollable(`${SNACKS}/dough`, `${SNACKS}/flatdough`);
rollable(`${SNACKS}/cakebatter`, `${SNACKS}/piedough`);

// ---- snacks_burgers.dm ----

/** burger/plain: one in a hundred is ruined into a steamed ham */
class PlainBurger extends Snack {
  override type = `${SNACKS}/burger/plain`;
  override initialize() {
    super.initialize();
    if (!prob(1)) return;
    world.spawn("/obj/effect/particle_effect/smoke", this.getTurf());
    this.playSound("sound/effects/smoke.ogg", 50, true);
    this.visibleMessage(`<span class='warning'>Oh, ye gods! ${e(this.name)} is ruined! But what if...?</span>`);
    this.name = "steamed ham";
    this.desc = pick([
      "Ahh, Head of Personnel, welcome. I hope you're prepared for an unforgettable luncheon!",
      "And you call these steamed hams despite the fact that they are obviously microwaved?",
      "Aurora Station 13? At this time of shift, in this time of year, in this sector of space, localized entirely within your freezer?",
      "You know, these hamburgers taste quite similar to the ones they have at the Maltese Falcon.",
    ]);
    this.tastes = { "fast food hamburger": 1 };
  }
}

/** burger/human: named for whose steak went in */
class HumanBurger extends Snack {
  override type = `${SNACKS}/burger/human`;
  subjectname = "";
  subjectjob: string | null = null;
  override checkParts(parts: Atom[], R?: unknown) {
    super.checkParts(parts, R);
    const M = this.contents.find((c): c is Meat => c instanceof Meat && c.isType(`${SNACKS}/meat/steak/plain/human`));
    if (!M) return;
    this.subjectname = M.subjectname;
    this.subjectjob = M.subjectjob;
    if (this.subjectname) this.name = `${this.subjectname} burger`;
    else if (this.subjectjob) this.name = `${this.subjectjob} burger`;
    M.qdel();
  }
}
registerType(`${SNACKS}/burger/plain`, PlainBurger);
registerType(`${SNACKS}/burger/human`, HumanBurger);

// ---- snacks_meat.dm ----

eatverbSnack(`${SNACKS}/carpmeat`, ["bite", "chew", "gnaw", "swallow", "chomp"]);
eatverbSnack(`${SNACKS}/sausage`, ["bite", "chew", "nibble", "deep throat", "gobble", "chomp"]);
eatverbSnack(`${SNACKS}/stewedsoymeat`, ["slurp", "sip", "inhale", "drink"]);

/** nugget: shaped like something */
class Nugget extends Snack {
  override type = `${SNACKS}/nugget`;
  override initialize() {
    super.initialize();
    const shape = pick(["lump", "star", "lizard", "corgi"]);
    this.desc = `A 'chicken' nugget vaguely shaped like a ${shape}.`;
    this.iconState = `nugget_${shape}`;
  }
}
registerType(`${SNACKS}/nugget`, Nugget);

/** monkeycube: just add water */
export class MonkeyCube extends Snack {
  override type = `${SNACKS}/monkeycube`;
  faction: string[] | null = null;
  spawnedMob = "/mob/living/carbon/monkey";

  /** Expand(): the mob it makes, told who last touched the cube */
  expand() {
    const spammer = getMobByUserkey(fingerprintsLast(this));
    const bananas = world.spawn<Living>(this.spawnedMob, this.dropLocation(), { cubespawned: true, spawner: spammer });
    if (this.faction) bananas.faction = [...this.faction];
    if (!bananas.destroyed) {
      this.visibleMessage(`<span class='notice'>${e(this.name)} expands!</span>`);
      log(LogCategory.Attack, `${keyName(bananas)} Spawned via ${this.name} at ${areaCoord(this)}, Last attached mob: ${keyName(spammer)}.`);
    } else if (!spammer) this.visibleMessage(`<span class='notice'>${e(this.name)} fails to expand!</span>`);
    this.qdel();
  }
}
registerType(`${SNACKS}/monkeycube`, MonkeyCube);

// ---- snacks_pastry.dm ----

/** donut: frosted three times in ten */
export class Donut extends Snack {
  override type = `${SNACKS}/donut`;
  frostedIcon: string | null = "donut2";
  isFrosted = false;
  extraReagent: string | null = null;
  override initialize() {
    super.initialize();
    if (prob(30)) this.frostDonut();
  }
  frostDonut() {
    if (this.isFrosted || !this.frostedIcon) return;
    this.isFrosted = true;
    this.name = `frosted ${this.name}`;
    // delish~!
    this.iconState = this.frostedIcon;
    this.reagents.add("/datum/reagent/consumable/sprinkles", 1);
    this.fillingColor = "#FF69B4";
    return true;
  }
  /** Sec officers always love donuts */
  override checkLiked(fraction: number, M: Mob) {
    if (this.lastCheckTime + 5000 < world.time && M.isType("/mob/living/carbon/human")) {
      const H = M as Carbon;
      if (H.mind && mindOf(H).traits.has(Trait.LawEnforcementMetabolism) && !H.hasTrait(Trait.Ageusia)) {
        H.toChat("<span class='notice'>I love this taste!</span>");
        (H as Carbon & { adjustDisgust(n: number): void }).adjustDisgust(-5 + -2.5 * fraction);
        world.events.emit("moodEvent", H, "fav_food", "favorite_food");
        this.lastCheckTime = world.time;
        return;
      }
    }
    super.checkLiked(fraction, M);
  }
}

/** donut/chaos: something random in it */
class ChaosDonut extends Donut {
  override type = `${SNACKS}/donut/chaos`;
  override initialize() {
    super.initialize();
    this.extraReagent = pick([
      "/datum/reagent/consumable/nutriment", "/datum/reagent/consumable/capsaicin", "/datum/reagent/consumable/frostoil", "/datum/reagent/drug/krokodil", "/datum/reagent/toxin/plasma",
      "/datum/reagent/consumable/coco", "/datum/reagent/toxin/slimejelly", "/datum/reagent/consumable/banana", "/datum/reagent/consumable/berryjuice", "/datum/reagent/medicine/omnizine",
    ]);
    this.reagents.add(this.extraReagent, 3);
  }
}

/** donut/jelly: its jelly */
class JellyDonut extends Donut {
  override type = `${SNACKS}/donut/jelly`;
  override initialize() {
    super.initialize();
    if (this.extraReagent) this.reagents.add(this.extraReagent, 3);
  }
}
registerType(`${SNACKS}/donut`, Donut);
registerType(`${SNACKS}/donut/chaos`, ChaosDonut);
registerType(`${SNACKS}/donut/jelly`, JellyDonut);

/** plumphelmetbiscuit and pie/plump_pie: one in ten comes out of a fey mood with omnizine */
class PlumphelmetBiscuit extends Snack {
  override type = `${SNACKS}/plumphelmetbiscuit`;
  override initialize() {
    const fey = prob(10);
    if (fey) {
      this.name = "exceptional plump helmet biscuit";
      this.desc = "Microwave is taken by a fey mood! It has cooked an exceptional plump helmet biscuit!";
      this.bonusReagents = { "/datum/reagent/medicine/omnizine": 5, "/datum/reagent/consumable/nutriment": 1, "/datum/reagent/consumable/nutriment/vitamin": 1 };
    }
    super.initialize();
    if (fey) this.reagents.add("/datum/reagent/medicine/omnizine", 5);
  }
}
class PlumpPie extends Snack {
  override type = `${SNACKS}/pie/plump_pie`;
  override initialize() {
    super.initialize();
    const fey = prob(10);
    if (fey) {
      this.name = "exceptional plump pie";
      this.desc = "Microwave is taken by a fey mood! It has cooked an exceptional plump pie!";
      this.bonusReagents = { "/datum/reagent/consumable/nutriment": 1, "/datum/reagent/medicine/omnizine": 5, "/datum/reagent/consumable/nutriment/vitamin": 4 };
    }
    if (fey) this.reagents.add("/datum/reagent/medicine/omnizine", 5);
  }
}
registerType(`${SNACKS}/plumphelmetbiscuit`, PlumphelmetBiscuit);
registerType(`${SNACKS}/pie/plump_pie`, PlumpPie);

const PANCAKE_MAX_STACK = 10;

/** pancakes: stacked up to ten high; bites come off the top one */
class Pancakes extends Snack {
  override type = `${SNACKS}/pancakes`;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.name = this.contents.length ? "stack of pancakes" : String(initial(this.type, "name"));
    if (this.contents.length < this.addedOverlays.length) this.addedOverlays.pop();
  }
  override examine(user: Mob): string[] {
    let ingredientsListed = "";
    const pancakeCount = this.contents.length;
    if (pancakeCount === 0) this.desc = String(initial(this.type, "desc") ?? "");
    else if (pancakeCount <= 2) this.desc = "A stack of fluffy pancakes.";
    else if (pancakeCount <= 6) this.desc = "A fat stack of fluffy pancakes!";
    else if (pancakeCount <= 9) this.desc = "A grand tower of fluffy, delicious pancakes!";
    else this.desc = "A massive towering spire of fluffy, delicious pancakes. It looks like it could tumble over!";
    const originalBites = this.bitecount;
    if (pancakeCount) this.bitecount = (this.contents[pancakeCount - 1] as Snack).bitecount;
    const out = super.examine(user);
    if (pancakeCount) {
      for (const ING of this.contents) if (ING instanceof Pancakes) ingredientsListed += `${ING.name}, `;
      out.push(`It contains ${this.contents.length ? ingredientsListed : "no ingredient, "}on top of a ${initial(this.type, "name")}.`);
    }
    this.bitecount = originalBites;
    return out;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean {
    if (I instanceof Pancakes) {
      let P: Pancakes = I;
      if (this.contents.length >= PANCAKE_MAX_STACK || P.contents.length + this.contents.length > PANCAKE_MAX_STACK || this.reagents.total >= this.volume) {
        user.toChat(`<span class='warning'>You can't add that many pancakes to ${e(this.name)}!</span>`);
        return false;
      }
      if (!user.transferItemTo(I, this)) return false;
      user.toChat(`<span class='notice'>You add the ${e(I.name)} to the ${e(this.name)}.</span>`);
      P.name = String(initial(P.type, "name"));
      this.updatePancakeOverlays(P);
      for (const V of [...P.contents]) {
        if (!(V instanceof Pancakes)) continue;
        P = V;
        P.name = String(initial(P.type, "name"));
        P.forceMove(this);
        this.updatePancakeOverlays(P);
      }
      return false;
    }
    if (this.contents.length) {
      const O = this.contents[this.contents.length - 1];
      return O.attackBy(I, user, params) as boolean;
    }
    return super.attackBy(I, user, params);
  }
  /** update_overlays(P): the pancake laid on the stack */
  updatePancakeOverlays(P: Snack) {
    this.addOverlay({ icon: this.icon, state: `${P.itemState}_${rand(1, 3)}`, px: rand(-1, 1), py: 3 * this.contents.length - 1 });
    this.updateIcon();
  }
  override async attack(M: Mob, user: Mob, stacked = true): Promise<unknown> {
    if (user.intent === Intent.Harm || !this.contents.length || !stacked) return super.attack(M, user);
    const O = this.contents[this.contents.length - 1] as Pancakes;
    const r = await O.attack(M, user, false);
    this.updateIcon();
    return r;
  }
}
registerType(`${SNACKS}/pancakes`, Pancakes);

// ---- snacks_other.dm ----

eatverbSnack(`${SNACKS}/popcorn`, ["bite", "nibble", "gnaw", "gobble", "chomp"]);

// ---- snacks_soup.dm ----

const Soup = eatverbSnack(`${SNACKS}/soup`, ["slurp", "sip", "inhale", "drink"]);

/** soup/wish: a wish come true one time in four */
class WishSoup extends Soup {
  override type = `${SNACKS}/soup/wish`;
  override initialize() {
    super.initialize();
    const wishTrue = prob(25);
    if (wishTrue) {
      this.desc = "A wish come true!";
      this.bonusReagents = { "/datum/reagent/consumable/nutriment": 9, "/datum/reagent/consumable/nutriment/vitamin": 1 };
    }
    if (wishTrue) {
      this.reagents.add("/datum/reagent/consumable/nutriment", 9);
      this.reagents.add("/datum/reagent/consumable/nutriment/vitamin", 1);
    }
  }
}

/** soup/mystery: something random in it */
class MysterySoup extends Soup {
  override type = `${SNACKS}/soup/mystery`;
  extraReagent: string | null = null;
  override initialize() {
    super.initialize();
    this.extraReagent = pick([
      "/datum/reagent/consumable/capsaicin", "/datum/reagent/consumable/frostoil", "/datum/reagent/medicine/omnizine", "/datum/reagent/consumable/banana", "/datum/reagent/blood",
      "/datum/reagent/toxin/slimejelly", "/datum/reagent/toxin", "/datum/reagent/consumable/banana", "/datum/reagent/carbon", "/datum/reagent/medicine/oculine",
    ]);
    this.bonusReagents = { "/datum/reagent/consumable/nutriment": 6 };
    this.bonusReagents[this.extraReagent] = 5;
    this.reagents.add(this.extraReagent, 5);
  }
}

/** soup/beet: however it's spelt. `list(name = 1)` keys the taste by the word "name" */
class BeetSoup extends Soup {
  override type = `${SNACKS}/soup/beet`;
  override initialize() {
    super.initialize();
    this.name = pick(["borsch", "bortsch", "borstch", "borsh", "borshch", "borscht"]);
    this.tastes = { name: 1 };
  }
}
registerType(`${SNACKS}/soup/wish`, WishSoup);
registerType(`${SNACKS}/soup/mystery`, MysterySoup);
registerType(`${SNACKS}/soup/beet`, BeetSoup);

// ---- snacks_salad.dm ----

eatverbSnack(`${SNACKS}/salad`, ["devour", "nibble", "gnaw", "gobble", "chomp"]);

// ---- snacks_spaghetti.dm ----

/** spaghetti: anything that doesn't cook any further falls out of your pocket when you're knocked down */
class Spaghetti extends Snack {
  override type = `${SNACKS}/spaghetti`;
  override initialize() {
    super.initialize();
    // This isn't cooked, why would you put uncooked spaghetti in your pocket?
    if (!this.cookedType) {
      addSpill(this, [`<span class='notice'>Something wet falls out of their pocket and hits the ground. Is that... ${this.name}?</span>`, `<span class='warning'>Oh shit! All your pocket ${this.name} fell out!</span>`], "sound/effects/splat.ogg");
    }
  }
}
registerType(`${SNACKS}/spaghetti`, Spaghetti);

// ---- snacks_pizza.dm ----

/** pizza/margherita/robo: nanomachines on top of the bonus reagents */
class RoboPizza extends Snack {
  override type = `${SNACKS}/pizza/margherita/robo`;
  override initialize() {
    this.bonusReagents = { ...(this.bonusReagents ?? {}), "/datum/reagent/nanomachines": 70 };
    super.initialize();
  }
}
registerType(`${SNACKS}/pizza/margherita/robo`, RoboPizza);

/** try_break_off(): maybe I give you a pizza, maybe I break off your arm */
function tryBreakOff(food: Snack, M: Mob, user: Mob) {
  if (!(user instanceof Carbon)) return;
  const lArm = user.getBodypart("l_arm");
  const rArm = user.getBodypart("r_arm");
  if (prob(50) && M === user && (rArm || lArm)) {
    user.visibleMessage(`<span class='warning'>The ${e(food.name)} breaks off ${e(user.name)}'s arm!!</span>`, `<span class='warning'>The ${e(food.name)} breaks off your arm!</span>`);
    if (lArm) lArm.dismember();
    else rArm!.dismember();
    user.playSound(pick(["sound/misc/desceration-01.ogg", "sound/misc/desceration-02.ogg", "sound/misc/desceration-01.ogg"]), 50, true, -1);
  }
}
/** i_kill_you(): if you want something crazy like pineapple, I kill you */
function iKillYou(I: Item, user: Mob) {
  if (!I.isType(`${SNACKS}/pineappleslice`)) return;
  user.toChat("<font color='red' size='7'>If you want something crazy like pineapple, I kill you.</font>");
  (user as Mob & { gib?(): void }).gib?.();
}
function arnold(path: string) {
  class Arnold extends Snack {
    override type = path;
    override async attack(M: Mob, user: Mob): Promise<unknown> {
      const r = await super.attack(M, user);
      tryBreakOff(this, M, user);
      return r;
    }
    override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean {
      iKillYou(I, user);
      return super.attackBy(I, user, params);
    }
  }
  registerType(path, Arnold);
}
arnold(`${SNACKS}/pizza/arnold`);
arnold(`${SNACKS}/pizzaslice/arnold`);
