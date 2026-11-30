// Farm animals. Ported from modules/mob/living/simple_animal/friendly/farm_animals.dm: goats (milk, an evil
// temper, eat vines and glowshrooms), cows (milk, cow tipping), chicks that grow up, and chickens that lay eggs
// when fed wheat. Some of those eggs are fertile and hatch into chicks if left on the floor
import { world } from "../../../engine/world";
import { escapeHtml } from "../../../engine/atom";
import { Stat, Intent, type Mob } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { SimpleAnimal, RetaliateAnimal } from "../simple";
import { Human } from "../human";
import { Living } from "../living";
import { Reagents } from "../../reagents/holder";
import { SSobj } from "../../../controllers/subsystems";
import { PROCESS_KILL } from "../../../controllers/master";
import { dismember } from "../limbs";
import { pick, prob, rand } from "../../util";

const MILK = "/datum/reagent/consumable/milk";
const MAX_CHICKENS = 50;
const EGG_LAYING_MESSAGES = ["lays an egg.", "squats down and croons.", "begins making a huge racket.", "begins clucking raucously."];

/** /obj/item/udder: 50u, starts with 20 milk, slowly refills */
export class Udder {
  reagents = new Reagents(50);
  constructor() {
    this.reagents.add(MILK, 20);
  }
  generateMilk() {
    if (prob(5)) this.reagents.add(MILK, rand(5, 10));
  }
  milk(container: Item, user: Mob, animal: Mob) {
    const target = (container as Item & { reagents?: Reagents }).reagents;
    if (!target) return;
    if (target.total >= target.maxVolume) {
      user.toChat(`<span class='danger'>${escapeHtml(container.name)} is full.</span>`);
      return;
    }
    if (this.reagents.transferTo(target, rand(5, 10)) > 0) user.visibleMessage(`${escapeHtml(user.name)} milks ${escapeHtml(animal.name)} using ${escapeHtml(container.name)}.`, `<span class='notice'>You milk ${escapeHtml(animal.name)} using ${escapeHtml(container.name)}.</span>`);
    else user.toChat("<span class='danger'>The udder is dry. Wait a bit longer...</span>");
  }
}

const isGlass = (i: Item) => i.isType("/obj/item/reagent_containers/glass");

export class Goat extends RetaliateAnimal {
  override type = "/mob/living/simple_animal/hostile/retaliate/goat";
  udder = new Udder();
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead || this.destroyed) return;
    // A goat sometimes just decides it hates everyone, and eventually calms down
    if (!this.enemies.size && prob(1)) this.retaliate();
    if (this.enemies.size && prob(10)) {
      this.enemies.clear();
      this.loseTarget();
      this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} calms down.</span>`);
    }
    if (this.stat !== Stat.Conscious) return;
    this.udder.generateMilk();
    this.eatPlants();
    // Goats wander towards vines to eat them
    if (!this.pulledBy) {
      const here = this.getTurf();
      for (const d of [1, 2, 4, 8, 5, 6, 9, 10].sort(() => Math.random() - 0.5)) {
        const t = here?.getStep(d);
        if (t?.contents.some((c) => c.isType("/obj/structure/spacevine") || c.isType("/obj/structure/glowshroom"))) {
          this.step(d);
          break;
        }
      }
    }
  }
  eatPlants() {
    let eaten = false;
    for (const c of [...(this.getTurf()?.contents ?? [])]) {
      if (c.isType("/obj/structure/spacevine")) {
        const vine = c as typeof c & { eat?(m: Mob): void };
        if (vine.eat) vine.eat(this);
        else c.qdel();
        eaten = true;
      } else if (c.isType("/obj/structure/glowshroom")) {
        c.qdel();
        eaten = true;
      }
    }
    if (eaten && prob(10)) this.say("Nom");
  }
  override afterMove(oldLoc: import("../../../engine/atom").Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.stat === Stat.Conscious) this.eatPlants();
  }
  override retaliate() {
    super.retaliate();
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} gets an evil-looking gleam in its eye.</span>`);
  }
  override attackBy(item: Item, user: Mob) {
    if (this.stat === Stat.Conscious && isGlass(item)) {
      this.udder.milk(item, user, this);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackTarget(t: Living) {
    const before = this.lastAttack;
    super.attackTarget(t);
    // Podpeople are plants. Goats eat plants
    if (this.lastAttack !== before && t instanceof Human && t.species?.id === "pod") {
      const limbs = ["l_arm", "r_arm", "l_leg", "r_leg"].filter((l) => !t.missingLimbs.has(l));
      if (!limbs.length) return;
      const limb = pick(limbs);
      t.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} takes a big chomp out of ${escapeHtml(t.name)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} takes a big chomp out of your ${limb.replace("_", " ").replace(/^l /, "left ").replace(/^r /, "right ")}!</span>`);
      dismember(t, limb, "bitten off");
    }
  }
}

export class Cow extends SimpleAnimal {
  override type = "/mob/living/simple_animal/cow";
  udder = new Udder();
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Conscious) this.udder.generateMilk();
  }
  override attackBy(item: Item, user: Mob) {
    if (this.stat === Stat.Conscious && isGlass(item)) {
      this.udder.milk(item, user, this);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** Cow tipping */
  override attackHand(user: Mob) {
    if (this.stat === Stat.Conscious && user.intent === Intent.Disarm && user instanceof Living) {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} tips over ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You tip over ${escapeHtml(this.name)}.</span>`);
      this.toChat(`<span class='userdanger'>You are tipped over by ${escapeHtml(user.name)}!</span>`);
      this.paralyze(60);
      this.addTimer(() => {
        if (this.stat !== Stat.Conscious || user.destroyed) return;
        if (prob(75)) {
          const how = pick(["imploringly.", "pleadingly.", "with a resigned expression."]);
          this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} looks at ${escapeHtml(user.name)} ${how}</span>`, `<span class='revennotice'>You look at ${escapeHtml(user.name)} ${how}</span>`);
        } else this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} seems resigned to its fate.</span>`, "<span class='revennotice'>You resign yourself to your fate.</span>");
      }, rand(20, 50));
      return true;
    }
    return super.attackHand(user);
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
    if (this.stat !== Stat.Conscious || this.ckey || this.destroyed) return;
    // Holodeck chicks stay chicks forever
    if (this.isType("/mob/living/simple_animal/chick/holo")) return;
    this.amountGrown += rand(1, 2);
    if (this.amountGrown >= 100) {
      world.spawn("/mob/living/simple_animal/chicken", this.getTurf());
      this.qdel();
    }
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
  override qdel() {
    if (!this.destroyed) chickenCount--;
    super.qdel();
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType(this.foodType)) {
      if (this.stat === Stat.Conscious && this.eggsleft < 8) {
        user.visibleMessage(`${escapeHtml(user.name)} feeds ${escapeHtml(item.name)} to ${escapeHtml(this.name)}! ${pick(this.feedMessages)}`);
        item.qdel();
        this.eggsleft += rand(1, 4);
      } else user.toChat(`<span class='warning'>${escapeHtml(this.name)} doesn't seem hungry!</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat !== Stat.Conscious || !this.eggType || this.eggsleft <= 0 || !prob(3)) return;
    this.visibleMessage(`<span class='alertalien'>${escapeHtml(this.name)} ${pick(this.layMessage)}</span>`);
    this.eggsleft--;
    const egg = world.spawn<Item>(this.eggType, this.getTurf());
    egg.pixelX = rand(-6, 6);
    egg.pixelY = rand(-6, 6);
    if (this.eggsFertile && chickenCount < MAX_CHICKENS && prob(25)) SSobj.processing.add(new Hatching(egg));
  }
}

/** A fertile egg on the floor slowly hatches into a chick (snacks/egg/process()) */
class Hatching {
  amountGrown = 0;
  constructor(readonly egg: Item) {}
  get destroyed() {
    return this.egg.destroyed;
  }
  process() {
    if (!this.egg.loc?.isTurf()) return PROCESS_KILL;
    this.amountGrown += rand(1, 2);
    if (this.amountGrown < 100) return;
    this.egg.visibleMessage(`${escapeHtml(this.egg.name)} hatches with a quiet cracking sound.`);
    world.spawn("/mob/living/simple_animal/chick", this.egg.getTurf());
    this.egg.qdel();
    return PROCESS_KILL;
  }
}

registerType("/mob/living/simple_animal/hostile/retaliate/goat", Goat);
registerType("/mob/living/simple_animal/cow", Cow);
registerType("/mob/living/simple_animal/chick", Chick);
registerType("/mob/living/simple_animal/chicken", Chicken);
