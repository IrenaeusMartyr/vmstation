// Xenobiology, ported from modules/research/xenobiology/xenobiology.dm (slime extracts and potions),
// kitchen_machinery/processor.dm (the slime processor) and kitchen_machinery/monkeyrecycler.dm.
// The slime mob itself is mobs/slime.ts; extract reactions are reagents/slime_reactions.ts.
import { Item } from "../../engine/item";
import { Mob, Stat } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Processor } from "../kitchen/kitchen";
import { partRating, componentParts } from "../machinery/construction";
import { Slime } from "../mobs/slime";
import { SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { Clothing } from "../items/items";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { Reagents } from "../reagents/holder";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;

// ---- slime extracts ----
export class SlimeExtract extends Item {
  override type = "/obj/item/slime_extract";
  /** uses before it goes inert */
  uses = 1;
  effectmod = "";
  recurring = false;
  reagents = new Reagents(100, this);
  /** required_other: an extract only reacts while it has uses left */
  allowsSpecialReaction() {
    return this.uses > 0;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.uses > 1) l.push(`It has ${this.uses} uses remaining.`);
    return l;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/slimepotion/enhancer")) {
      if (this.uses >= 5 || this.recurring) {
        user.toChat("<span class='warning'>You cannot enhance this extract further!</span>");
        return true;
      }
      if (item.type === "/obj/item/slimepotion/enhancer/max") {
        user.toChat("<span class='notice'>You dump the maximizer on the slime extract. It can now be used a total of 5 times!</span>");
        this.uses = 5;
      } else {
        user.toChat("<span class='notice'>You apply the enhancer to the slime extract. It may now be reused one more time.</span>");
        this.uses++;
      }
      item.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- potions (attack() on a slime or animal, afterattack() on items) ----
class SlimePotion extends Item {
  override type = "/obj/item/slimepotion";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity && target.isType("/obj/item/reagent_containers")) user.toChat(`<span class='warning'>You cannot transfer ${e(this.name)} to ${e(target.name)}! It appears the potion must be given directly to a slime to absorb.</span>`);
  }
}

/** the checks every slime potion starts with */
function slimeTarget(target: Mob, user: Mob, what = "The potion only works on slimes!"): Slime | null {
  if (!(target instanceof Slime)) { user.toChat(`<span class='warning'>${what}</span>`); return null; }
  if (target.stat) { user.toChat("<span class='warning'>The slime is dead!</span>"); return null; }
  return target;
}

export class DocilityPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/docility";
  override attack(target: Mob, user: Mob) {
    const m = slimeTarget(target, user);
    if (!m) return;
    if (m.rabid) {
      m.toChat("<span class='warning'>You absorb the potion, and your rabid hunger finally settles to a normal desire to feed.</span>");
      user.toChat("<span class='notice'>You feed the slime the potion, calming its rabid rage.</span>");
      m.rabid = false;
      this.qdel();
      return;
    }
    m.docile = true;
    m.nutrition = 700;
    m.toChat("<span class='warning'>You absorb the potion and feel your intense desire to feed melt away.</span>");
    user.toChat("<span class='notice'>You feed the slime the potion, removing its hunger and calming it.</span>");
    this.qdel();
    user.client?.openWindow({ id: `slimename:${m.id}`, kind: "textinput", title: "Name your new pet", width: 320, height: 180,
      data: { ui: "slimename", action: "name", arg: "name", extra: { id: m.id }, prompt: "Would you like to give the slime a name?", maxLength: 42 } });
    m.name = m.realName = "pet slime";
  }
}
registerUI("slimename", (p, action, params) => {
  const m = world.get(Number(params.id));
  if (action !== "name" || !(m instanceof Slime) || !p.mob?.adjacent(m)) return;
  const n = String(params.name ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
  m.name = m.realName = n || "pet slime";
});

export class SteroidPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/steroid";
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Slime)) return void user.toChat("<span class='warning'>The steroid only works on baby slimes!</span>");
    if (target.isAdult) return void user.toChat("<span class='warning'>Only baby slimes can use the steroid!</span>");
    if (target.stat) return void user.toChat("<span class='warning'>The slime is dead!</span>");
    if (target.cores >= 5) return void user.toChat("<span class='warning'>The slime already has the maximum amount of extract!</span>");
    user.toChat("<span class='notice'>You feed the slime the steroid. It will now produce one more extract.</span>");
    target.cores++;
    this.qdel();
  }
}

export class StabilizerPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/stabilizer";
  override attack(target: Mob, user: Mob) {
    const m = slimeTarget(target, user, "The stabilizer only works on slimes!");
    if (!m) return;
    if (m.mutationChance === 0) return void user.toChat("<span class='warning'>The slime already has no chance of mutating!</span>");
    user.toChat("<span class='notice'>You feed the slime the stabilizer. It is now less likely to mutate.</span>");
    m.mutationChance = Math.max(0, m.mutationChance - 15);
    this.qdel();
  }
}

export class MutatorPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/mutator";
  override attack(target: Mob, user: Mob) {
    const m = slimeTarget(target, user, "The mutator only works on slimes!");
    if (!m) return;
    if (m.mutatorUsed) return void user.toChat("<span class='warning'>This slime has already consumed a mutator, any more would be far too unstable!</span>");
    if (m.mutationChance === 100) return void user.toChat("<span class='warning'>The slime is already guaranteed to mutate!</span>");
    user.toChat("<span class='notice'>You feed the slime the mutator. It is now more likely to mutate.</span>");
    m.mutationChance = Math.min(100, m.mutationChance + 12);
    m.mutatorUsed = true;
    this.qdel();
  }
}

export class SpeedPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/speed";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (!target.isType("/obj")) return void user.toChat("<span class='warning'>The potion can only be used on items or vehicles!</span>");
    if (target instanceof Item) {
      if (target.slowdown <= 0) return void user.toChat(`<span class='warning'>The ${e(target.name)} can't be made any faster!</span>`);
      target.slowdown = 0;
    }
    if (target.isType("/obj/vehicle")) {
      const v = target as Atom & { movedelay: number };
      if (v.movedelay <= 1.7) return void user.toChat(`<span class='warning'>The ${e(target.name)} can't be made any faster!</span>`);
      v.movedelay = 1.7; // round(run_delay * 0.85)
    }
    user.toChat(`<span class='notice'>You slather the red gunk over the ${e(target.name)}, making it faster.</span>`);
    target.color = "#FF0000";
    this.qdel();
  }
}

export class FireproofPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/fireproof";
  usesLeft = 3;
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (!(target instanceof Clothing)) return void user.toChat("<span class='warning'>The potion can only be used on clothing!</span>");
    // FIRE_IMMUNITY_MAX_TEMP_PROTECT
    if (target.maxHeatProtectionTemperature >= 35000) return void user.toChat(`<span class='warning'>The ${e(target.name)} is already fireproof!</span>`);
    user.toChat(`<span class='notice'>You slather the blue gunk over the ${e(target.name)}, fireproofing it.</span>`);
    target.name = `fireproofed ${target.name}`;
    target.color = "#000080";
    target.maxHeatProtectionTemperature = 35000;
    target.heatProtection = target.bodyPartsCovered;
    if (--this.usesLeft <= 0) this.qdel();
  }
}

export class GenderPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/genderchange";
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Living) || target.stat === Stat.Dead) return void user.toChat("<span class='warning'>The potion can only be used on living things!</span>");
    const g = (target as Living & { gender?: string }).gender;
    if (g !== "male" && g !== "female") return void user.toChat("<span class='warning'>The potion can only be used on gendered things!</span>");
    (target as Living & { gender: string }).gender = g === "male" ? "female" : "male";
    target.visibleMessage(`<span class='boldnotice'>${e(target.name)} suddenly looks more ${g === "male" ? "feminine" : "masculine"}!</span>`, `<span class='boldwarning'>You suddenly feel more ${g === "male" ? "feminine" : "masculine"}!</span>`);
    target.updateIcon();
    this.qdel();
  }
}

export class RenamingPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/renaming";
  override attack(target: Mob, user: Mob) {
    if (!target.client) return void user.toChat(`<span class='warning'>${e(target.name)} is not self aware, and cannot pick its own name.</span>`);
    user.toChat(`<span class='notice'>You offer ${e(this.name)} to ${e(target.name)}...</span>`);
    target.client.openWindow({ id: `renamepot:${this.id}`, kind: "textinput", title: "Input a name", width: 320, height: 180,
      data: { ui: "renamepotion", action: "name", arg: "name", extra: { potion: this.id, user: user.id }, prompt: "What would you like your name to be?", maxLength: 42 } });
  }
}
registerUI("renamepotion", (p, action, params) => {
  const pot = world.get(Number(params.potion));
  const user = world.get(Number(params.user));
  const m = p.mob;
  if (action !== "name" || !(pot instanceof RenamingPotion) || !m || !(user instanceof Mob) || !m.adjacent(user)) return;
  const n = String(params.name ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
  if (!n || n === m.realName) return;
  m.visibleMessage(`<span class='notice'><span class='name'>${e(m.name)}</span> has a new name, <span class='name'>${e(n)}</span>.</span>`, `<span class='notice'>Your old name of <span class='name'>${e(m.realName)}</span> fades away, and your new name <span class='name'>${e(n)}</span> anchors itself in your mind.</span>`);
  log(LogCategory.Admin, `${user.ckey}/${user.name} used a renaming potion on ${m.ckey}/${m.name}, who became ${n}`);
  m.name = m.realName = n;
  pot.qdel();
});

/** sentience potion: a ghost volunteers to play the animal, which serves whoever used the potion */
export class SentiencePotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/sentience";
  beingUsed = false;
  target: SimpleAnimal | null = null;
  user: Mob | null = null;
  offeredAt = 0;
  override attack(target: Mob, user: Mob) {
    if (this.beingUsed) return;
    if (!(target instanceof SimpleAnimal) || target.ckey) return void user.toChat(`<span class='warning'>${e(target.name)} is already too intelligent for this to work!</span>`);
    if (target.stat) return void user.toChat(`<span class='warning'>${e(target.name)} is dead!</span>`);
    // Organic potions for animals, the minebot AI upgrade for minebots
    const kind = (path: string) => Number((resolvedVars(path) as { sentienceType?: number }).sentienceType ?? 1);
    if (kind(target.type) !== kind(this.type)) return void user.toChat(`<span class='warning'>${e(this.name)} won't work on ${e(target.name)}.</span>`);
    user.toChat(`<span class='notice'>You offer ${e(this.name)} to ${e(target.name)}...</span>`);
    this.beingUsed = true;
    this.target = target;
    this.user = user;
    this.offeredAt = Date.now();
    for (const p of world.players) {
      if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>Do you want to play as ${e(target.name)}? <a href='#' data-action='ui' data-ui='sentience' data-act='volunteer' data-potion='${this.id}'>(Volunteer)</a></span>`);
    }
    // pollCandidatesForMob waits 5 seconds; nobody volunteers in time, nothing happens
    this.addTimer(() => {
      if (this.destroyed || !this.beingUsed) return;
      this.beingUsed = false;
      user.toChat(`<span class='notice'>${e(target.name)} looks interested for a moment, but then looks back down. Maybe you should try again later.</span>`);
    }, 50);
  }
  afterSuccess(_user: Mob, _sm: SimpleAnimal) {}
}
export class NuclearSentiencePotion extends SentiencePotion {
  override type = "/obj/item/slimepotion/slime/sentience/nuclear";
  override afterSuccess(_user: Mob, sm: SimpleAnimal) {
    const imp = world.spawn<Item & { implant?(t: Mob, u: Mob | null): boolean }>("/obj/item/implant/radio/syndicate", null);
    imp.implant?.(sm, null);
    (sm as SimpleAnimal & { accessCard?: Item }).accessCard = world.spawn("/obj/item/card/id/syndicate", sm);
  }
}
registerUI("sentience", (p, action, params) => {
  const pot = world.get(Number(params.potion));
  if (action !== "volunteer" || !(pot instanceof SentiencePotion) || !pot.beingUsed || !pot.target || !pot.user) return p.toChat("<span class='warning'>Too late.</span>");
  if (!(p.mob instanceof Observer)) return;
  const sm = pot.target;
  const user = pot.user;
  if (sm.destroyed || sm.client || sm.stat) return;
  pot.beingUsed = false;
  p.setMob(sm);
  sm.sentienceAct();
  sm.toChat("<span class='warning'>All at once it makes sense: you know what you are and who you are! Self awareness is yours!</span>");
  sm.toChat(`<span class='userdanger'>You are grateful to be self aware and owe ${e(user.realName || user.name)} a great debt. Serve ${e(user.realName || user.name)}, and assist them in completing their goals at any cost.</span>`);
  user.toChat(`<span class='notice'>${e(sm.name)} accepts ${e(pot.name)} and suddenly becomes attentive and aware. It worked!</span>`);
  sm.copyKnownLanguagesFrom(user, false);
  pot.afterSuccess(user, sm);
  pot.qdel();
});

/** consciousness transference: drink it and move into an animal for good */
export class TransferencePotion extends SlimePotion {
  override type = "/obj/item/slimepotion/transference";
  prompted = false;
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || this.prompted || !(target instanceof Mob)) return;
    if (!(target instanceof SimpleAnimal) || target.ckey) return void user.toChat(`<span class='warning'>${e(target.name)} already has a higher consciousness!</span>`);
    if (target.stat) return void user.toChat(`<span class='warning'>${e(target.name)} is dead!</span>`);
    if (!user.client) return;
    this.prompted = true;
    user.client.openWindow({ id: `transfer:${this.id}`, kind: "picker", title: "Transference", width: 300, height: 200,
      data: { ui: "transference", action: "confirm", arg: "answer", extra: { potion: this.id, target: target.id }, options: [{ id: "yes", name: `Yes, become ${target.name} forever` }, { id: "no", name: "No" }] } });
  }
}
registerUI("transference", (p, action, params) => {
  const pot = world.get(Number(params.potion));
  const sm = world.get(Number(params.target));
  const user = p.mob;
  if (action !== "confirm" || !(pot instanceof TransferencePotion) || !(sm instanceof SimpleAnimal) || !(user instanceof Living)) return;
  if (params.answer !== "yes" || sm.client || !user.adjacent(sm) || p.roleBans.has("mind transfer")) {
    pot.prompted = false;
    return;
  }
  user.toChat(`<span class='notice'>You drink the potion then place your hands on ${e(sm.name)}...</span>`);
  const oldName = user.realName || user.name;
  p.setMob(sm);
  sm.faction = [...((user as Living & { faction?: string[] }).faction ?? ["neutral"])];
  // Same deal here as with sentience
  sm.sentienceAct();
  user.death();
  sm.toChat(`<span class='notice'>In a quick flash, you feel your consciousness flow into ${e(sm.name)}!</span>`);
  sm.toChat(`<span class='warning'>You are now ${e(sm.name)}. Your allegiances, alliances, and role is still the same as it was prior to consciousness transfer!</span>`);
  sm.name = sm.realName = oldName;
  pot.qdel();
});

/** bluespace radio potion: the animal can use the radio */
export class SlimeRadioPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/slimeradio";
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof SimpleAnimal)) return void user.toChat(`<span class='warning'>${e(target.name)} is too complex for the potion!</span>`);
    if (target.stat) return void user.toChat(`<span class='warning'>${e(target.name)} is dead!</span>`);
    user.toChat(`<span class='notice'>You feed the potion to ${e(target.name)}.</span>`);
    target.toChat("<span class='notice'>Your mind tingles as you are fed the potion. You can hear radio waves now!</span>");
    const imp = world.spawn<Item & { implant?(t: Mob, u: Mob | null): boolean }>("/obj/item/implant/radio/slime", null);
    imp.implant?.(target, user);
    this.qdel();
  }
}

// ---- the slime processor ----
export class SlimeProcessor extends Processor {
  override type = "/obj/machinery/processor/slime";
  override process(seconds: number) {
    super.process(seconds);
    if (this.processing || this.stat & (NOPOWER | BROKEN)) return;
    // process(): suck in a dead (or stunned) slime next to us
    const t = this.getTurf();
    if (!t) return;
    for (const m of world.mobsInView(this, 1)) {
      if (m instanceof Slime && m.stat && m.loc !== this && Math.max(Math.abs(m.x - t.x), Math.abs(m.y - t.y)) <= 1) {
        this.visibleMessage(`${e(m.name)} is sucked into ${e(this.name)}.`);
        m.forceMove(this);
        break;
      }
    }
  }
  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Slime) || !user.adjacent(this) || !user.adjacent(dropped)) return false;
    if (dropped.stat === Stat.Conscious) return void user.toChat("<span class='warning'>The slime is struggling far too much to put it in.</span>");
    dropped.forceMove(this);
    user.visibleMessage(`${e(user.name)} puts ${e(dropped.name)} into ${e(this.name)}.`);
    return true;
  }
  override attackHand(user: Mob) {
    const slimes = this.contents.filter((c): c is Slime => c instanceof Slime);
    if (!slimes.length) return super.attackHand(user);
    if (this.processing || this.stat & (NOPOWER | BROKEN)) return true;
    this.processing = true;
    this.playSound("sound/machines/blender.ogg", 50, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} turns on ${e(this.name)}.</span>`);
    // rating_amount: the manipulator rating adds extra cores
    const rating = Math.max(1, partRating(this, "/obj/item/stock_parts/manipulator") || 1);
    this.addTimer(() => {
      const t = this.getTurf();
      for (const s of slimes) {
        if (s.destroyed) continue;
        if (s.stat !== Stat.Dead) {
          s.forceMove(t);
          s.visibleMessage(`<span class='notice'>${e(s.name)} crawls free of the processor!</span>`);
          continue;
        }
        for (let i = 0; i < s.cores + rating - 1; i++) {
          const core = world.spawn(s.coretype, t);
          core.pixelX = Math.floor(Math.random() * 16) - 8;
          core.pixelY = Math.floor(Math.random() * 16) - 8;
          SSblackbox.recordFeedback(FeedbackType.Tally, "slime_core_harvested", 1, s.colour);
        }
        s.qdel();
      }
      this.processing = false;
    }, 50);
    return true;
  }
}

// ---- the monkey recycler ----
export class MonkeyRecycler extends Machinery {
  override type = "/obj/machinery/monkey_recycler";
  storedMatter = 0;
  /** RefreshParts(): 0.2 to 0.8 cubes per monkey */
  get cubeProduction() {
    const parts = componentParts(this);
    const r = parts.filter((p) => p.isType("/obj/item/stock_parts/manipulator") || p.isType("/obj/item/stock_parts/matter_bin"))
      .reduce((a, p) => a + (Number((p as Item & { rating?: number }).rating) || 1) * 0.1, 0);
    return r || 0.2;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The status display reads: Producing <b>${this.cubeProduction.toFixed(1)}</b> cubes for every monkey inserted.</span>`);
    return l;
  }
  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Living) || !dropped.isType("/mob/living/carbon/monkey")) return false;
    this.stuffMonkeyIn(dropped, user);
    return true;
  }
  stuffMonkeyIn(target: Living, user: Mob | null) {
    if (target.stat === Stat.Conscious) return void user?.toChat("<span class='warning'>The monkey is struggling far too much to put it in the recycler.</span>");
    if (target.buckledTo || target.buckledMobs.length) return void user?.toChat("<span class='warning'>The monkey is attached to something.</span>");
    target.qdel();
    user?.toChat("<span class='notice'>You stuff the monkey into the machine.</span>");
    this.playSound("sound/machines/juicer.ogg", 50, true);
    this.usePowerOnce(500);
    this.storedMatter += this.cubeProduction;
    user?.toChat(`<span class='notice'>The machine now has ${+this.storedMatter.toFixed(1)} monkey${this.storedMatter === 1 ? "" : "s"} worth of material stored.</span>`);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return true;
    if (this.storedMatter >= 1) {
      user.toChat("<span class='notice'>The machine hisses loudly as it condenses the ground monkey meat. After a moment, it dispenses a brand new monkey cube.</span>");
      this.playSound("sound/machines/hiss.ogg", 50, true);
      for (let i = Math.floor(this.storedMatter); i > 0; i--) {
        world.spawn("/obj/item/reagent_containers/food/snacks/monkeycube", this.getTurf());
        this.storedMatter--;
      }
      user.toChat(`<span class='notice'>The machine's display flashes that it has ${+this.storedMatter.toFixed(1)} monkeys worth of material left.</span>`);
    } else user.toChat(`<span class='danger'>The machine needs at least 1 monkey worth of material to produce a monkey cube. It currently has ${+this.storedMatter.toFixed(1)}.</span>`);
    return true;
  }
}

registerType("/obj/item/slime_extract", SlimeExtract);
registerType("/obj/item/slimepotion", SlimePotion);
registerType("/obj/item/slimepotion/slime/docility", DocilityPotion);
registerType("/obj/item/slimepotion/slime/steroid", SteroidPotion);
registerType("/obj/item/slimepotion/slime/stabilizer", StabilizerPotion);
registerType("/obj/item/slimepotion/slime/mutator", MutatorPotion);
registerType("/obj/item/slimepotion/speed", SpeedPotion);
registerType("/obj/item/slimepotion/fireproof", FireproofPotion);
registerType("/obj/item/slimepotion/genderchange", GenderPotion);
registerType("/obj/item/slimepotion/slime/renaming", RenamingPotion);
registerType("/obj/item/slimepotion/slime/sentience", SentiencePotion);
registerType("/obj/item/slimepotion/slime/sentience/nuclear", NuclearSentiencePotion);
registerType("/obj/item/slimepotion/transference", TransferencePotion);
registerType("/obj/item/slimepotion/slime/slimeradio", SlimeRadioPotion);
registerType("/obj/machinery/processor/slime", SlimeProcessor);
registerType("/obj/machinery/monkey_recycler", MonkeyRecycler);
void pick;
