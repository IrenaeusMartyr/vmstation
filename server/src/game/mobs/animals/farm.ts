// Farm animals. Ported from modules/mob/living/simple_animal/friendly/farm_animals.dm: goats (milk, an evil
// temper, eat vines and glowshrooms), cows (milk, cow tipping), chicks that grow up, and chickens that lay eggs
// when fed wheat. Some of those eggs are fertile and hatch into chicks if left on the floor
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Stat, Intent, type Mob } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { SimpleAnimal, RetaliateAnimal } from "../simple";
import { Human } from "../human";
import { Living } from "../living";
import { Reagents } from "../../reagents/holder";
import { SSobj } from "../../../controllers/subsystems";
import { Egg } from "../../easter";
import { pick, prob, pTheir, rand, shuffle } from "../../util";

const MILK = "/datum/reagent/consumable/milk";
const MAX_CHICKENS = 50;
const EGG_LAYING_MESSAGES = ["lays an egg.", "squats down and croons.", "begins making a huge racket.", "begins clucking raucously."];

/** /obj/item/udder: 50u, starts with 20 milk, slowly refills */
export class Udder {
  name = "udder";
  reagents = new Reagents(50);
  constructor() {
    this.reagents.add(MILK, 20);
  }
  generateMilk() {
    if (prob(5)) this.reagents.add(MILK, rand(5, 10));
  }
  /** milkAnimal(): the message names the udder, not the animal */
  milkAnimal(O: Item, user: Mob) {
    const G = O as Item & { reagents: Reagents; volume: number };
    if (G.reagents.total >= G.volume) {
      user.toChat(`<span class='danger'>${escapeHtml(O.name)} is full.</span>`);
      return;
    }
    const transfered = this.reagents.transferTo(G.reagents, rand(5, 10));
    if (transfered) user.visibleMessage(`${escapeHtml(user.name)} milks ${this.name} using the ${escapeHtml(O.name)}.`, `<span class='notice'>You milk ${this.name} using the ${escapeHtml(O.name)}.</span>`);
    else user.toChat("<span class='danger'>The udder is dry. Wait a bit longer...</span>");
  }
}

const isGlass = (i: Item) => i.isType("/obj/item/reagent_containers/glass");

export class Goat extends RetaliateAnimal {
  override type = "/mob/living/simple_animal/hostile/retaliate/goat";
  udder = new Udder();
  override destroy() {
    this.udder = null!;
    super.destroy();
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed) return;
    if (this.stat !== Stat.Dead) {
      // Chance to go crazy and start wacking stuff
      if (!this.enemies.size && prob(1)) this.retaliate();
      if (this.enemies.size && prob(10)) {
        this.enemies.clear();
        this.loseTarget();
        this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} calms down.</span>`);
      }
    }
    if (this.stat !== Stat.Conscious) return;
    this.udder.generateMilk();
    this.eatPlants();
    if (!this.pulledBy) {
      for (const direction of shuffle([1, 2, 4, 8, 5, 6, 9, 10])) {
        const step = this.getTurf()?.getStep(direction);
        // locate(spacevine) in step || locate(glowshroom) in step: "in" binds looser than ||, so only the vines are looked for
        if (step && step.contents.some((c) => c.isType("/obj/structure/spacevine"))) this.step(direction);
      }
    }
  }
  /** eat_plants(): the first vine and the first glowshroom where it stands */
  eatPlants() {
    let eaten = false;
    const here = this.loc?.contents ?? [];
    const SV = here.find((c) => c.isType("/obj/structure/spacevine")) as (Atom & { eat(m: Mob): void }) | undefined;
    if (SV) {
      SV.eat(this);
      eaten = true;
    }
    const GS = here.find((c) => c.isType("/obj/structure/glowshroom"));
    if (GS) {
      GS.qdel();
      eaten = true;
    }
    if (eaten && prob(10)) this.say("Nom");
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.stat === Stat.Conscious) this.eatPlants();
  }
  override retaliate() {
    const r = super.retaliate();
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} gets an evil-looking gleam in ${pTheir(this)} eye.</span>`);
    return r;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.stat === Stat.Conscious && isGlass(item)) {
      this.udder.milkAnimal(item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** AttackingTarget(): podpeople are plants, and goats eat plants. A random bodypart, which may not come off */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && t instanceof Human && t.species?.id === "pod") {
      const NB = pick(t.bodyparts);
      t.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} takes a big chomp out of ${escapeHtml(t.name)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} takes a big chomp out of your ${escapeHtml(NB.name)}!</span>`);
      NB.dismember();
    }
    return r;
  }
}

export class Cow extends SimpleAnimal {
  override type = "/mob/living/simple_animal/cow";
  udder = new Udder();
  override destroy() {
    this.udder = null!;
    super.destroy();
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Conscious) this.udder.generateMilk();
  }
  override attackBy(item: Item, user: Mob) {
    if (this.stat === Stat.Conscious && isGlass(item)) {
      this.udder.milkAnimal(item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** Cow tipping: down as if dead, then a look at whoever did it */
  override attackHand(M: Mob) {
    if (!this.stat && M.intent === Intent.Disarm && this.iconState !== this.iconDead) {
      M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} tips over ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You tip over ${escapeHtml(this.name)}.</span>`);
      this.toChat(`<span class='userdanger'>You are tipped over by ${escapeHtml(M.name)}!</span>`);
      this.paralyze(60, true);
      this.iconState = this.iconDead;
      this.addTimer(() => {
        if (this.stat || !M) return;
        this.iconState = this.iconLiving;
        let external = "";
        let internal = "";
        switch (pick([1, 2, 3, 4])) {
          case 1:
          case 2:
          case 3: {
            const text = pick(["imploringly.", "pleadingly.", "with a resigned expression."]);
            external = `${escapeHtml(this.name)} looks at ${escapeHtml(M.name)} ${text}`;
            internal = `You look at ${escapeHtml(M.name)} ${text}`;
            break;
          }
          case 4:
            external = `${escapeHtml(this.name)} seems resigned to its fate.`;
            internal = "You resign yourself to your fate.";
        }
        this.visibleMessage(`<span class='notice'>${external}</span>`, `<span class='revennotice'>${internal}</span>`);
      }, rand(20, 50));
      return true;
    }
    return super.attackHand(M);
  }
}

export class Chick extends SimpleAnimal {
  override type = "/mob/living/simple_animal/chick";
  amountGrown = 0;
  override initialize() {
    super.initialize();
    this.pixelX = rand(-6, 6);
    this.pixelY = rand(0, 10);
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead || this.destroyed) return;
    if (!this.stat && !this.userkey) {
      this.amountGrown += rand(1, 2);
      if (this.amountGrown >= 100) {
        world.spawn("/mob/living/simple_animal/chicken", this.loc);
        this.qdel();
      }
    }
  }
}

/** /mob/living/simple_animal/chick/holo: holodeck chicks stay chicks forever */
export class HoloChick extends Chick {
  override type = "/mob/living/simple_animal/chick/holo";
  override life(seconds: number) {
    super.life(seconds);
    this.amountGrown = 0;
  }
}

let chickenCount = 0;

export class Chicken extends SimpleAnimal {
  override type = "/mob/living/simple_animal/chicken";
  eggType: string | null = "/obj/item/reagent_containers/food/snacks/egg";
  foodType = "/obj/item/reagent_containers/food/snacks/grown/wheat";
  eggsleft = 0;
  eggsFertile = true;
  bodyColor = "";
  iconPrefix = "chicken";
  feedMessages = ["It clucks happily.", "It clucks happily."];
  layMessage = EGG_LAYING_MESSAGES;
  validColors = ["brown", "black", "white"];
  override initialize() {
    super.initialize();
    if (!this.bodyColor) this.bodyColor = pick(this.validColors);
    this.iconLiving = this.iconState = `${this.iconPrefix}_${this.bodyColor}`;
    this.iconDead = `${this.iconPrefix}_${this.bodyColor}_dead`;
    this.pixelX = rand(-6, 6);
    this.pixelY = rand(0, 10);
    chickenCount++;
  }
  override destroy() {
    chickenCount--;
    super.destroy();
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType(this.foodType)) {
      if (this.stat === Stat.Conscious && this.eggsleft < 8) {
        const feedmsg = `${escapeHtml(user.name)} feeds ${escapeHtml(item.name)} to ${escapeHtml(this.name)}! ${pick(this.feedMessages)}`;
        user.visibleMessage(feedmsg);
        item.qdel();
        this.eggsleft += rand(1, 4);
      } else user.toChat(`<span class='warning'>${escapeHtml(this.name)} doesn't seem hungry!</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead || this.destroyed) return;
    if (!this.stat && prob(3) && this.eggsleft > 0 && this.eggType) {
      this.visibleMessage(`<span class='alertalien'>${escapeHtml(this.name)} ${pick(this.layMessage)}</span>`);
      this.eggsleft--;
      const E = world.spawn<Item>(this.eggType, this.getTurf());
      E.pixelX = rand(-6, 6);
      E.pixelY = rand(-6, 6);
      if (this.eggsFertile && chickenCount < MAX_CHICKENS && prob(25) && E instanceof Egg) SSobj.processing.add(E);
    }
  }
}

registerType("/mob/living/simple_animal/hostile/retaliate/goat", Goat);
registerType("/mob/living/simple_animal/cow", Cow);
registerType("/mob/living/simple_animal/chick", Chick);
registerType("/mob/living/simple_animal/chick/holo", HoloChick);
registerType("/mob/living/simple_animal/chicken", Chicken);
