// His Grace (game/objects/items/his_grace.dm), the traitor chaplain's toolbox, with its status effects (his_grace
// in buffs.dm, his_wrath in debuffs.dm). Awakened, He thirsts, and the thirst grows with every meal inside Him; His
// wielder shrugs off stuns and heals with His hunger, and can't let go once He's famished. Unfed, He devours them
// and lunges at anyone near; left alone long enough, He falls asleep again.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { NODROP } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { dirTo } from "@vmstation/shared";
import { SSprocessing } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { applyStatus, defineStatus, removeStatus } from "../status_effects";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

/** He hungers not. If bloodthirst is set to this, His Grace is asleep */
const HIS_GRACE_SATIATED = 0;
/** Slightly hungry */
const HIS_GRACE_PECKISH = 20;
/** Getting closer */
const HIS_GRACE_HUNGRY = 60;
/** Dangerous: He can't be dropped */
const HIS_GRACE_FAMISHED = 100;
/** Incredibly close to breaking loose */
const HIS_GRACE_STARVING = 120;
/** His Grace consumes His owner at this point and becomes aggressive */
const HIS_GRACE_CONSUME_OWNER = 140;
/** If it reaches this point, He falls asleep and resets */
const HIS_GRACE_FALL_ASLEEP = 160;
/** How much force is gained per kill */
const HIS_GRACE_FORCE_BONUS = 4;

const HIS_GRACE_STATUS = "his_grace";
const HIS_WRATH_STATUS = "his_wrath";

/** get_atom_on_turf(): the living mob holding it somewhere, or whatever's on the turf with it inside */
function atomOnTurf(A: Atom): Atom {
  let top = A;
  while (top.loc && !top.loc.isTurf()) {
    if (top instanceof Living) break;
    top = top.loc;
  }
  return top;
}

/** /obj/item/his_grace */
export class HisGrace extends Item {
  override type = "/obj/item/his_grace";
  awakened = false;
  bloodthirst = HIS_GRACE_SATIATED;
  prevBloodthirst = HIS_GRACE_SATIATED;
  forceBonus = 0;
  ascended = false;
  victimsNeeded = 25;
  ascendBonus = 15;

  override initialize() {
    super.initialize();
    SSprocessing.processing.add(this);
  }

  override destroy() {
    SSprocessing.processing.delete(this);
    for (const L of [...this.contents]) if (L instanceof Living) L.forceMove(this.getTurf());
    super.destroy();
  }

  override attackSelf(user: Mob) {
    if (!this.awakened) this.awaken(user);
  }

  override attack(M: Mob, user: Mob) {
    if (this.awakened && M.stat && M instanceof Living) {
      this.consume(M);
      return true;
    }
    return super.attack(M, user);
  }

  /** You can't pull His Grace */
  override ctrlClick(_user: Mob) {}

  override examine(user: Mob) {
    const l = super.examine(user);
    const name = e(this.name);
    if (!this.awakened) l.push(`<span class='his_grace'>${name} is latched closed.</span>`);
    else if (this.bloodthirst <= HIS_GRACE_PECKISH) l.push(`<span class='his_grace'>${name} isn't very hungry. Not yet.</span>`);
    else if (this.bloodthirst <= HIS_GRACE_HUNGRY) l.push(`<span class='his_grace'>${name} would like a snack.</span>`);
    else if (this.bloodthirst <= HIS_GRACE_FAMISHED) l.push(`<span class='his_grace'>${name} is quite hungry now.</span>`);
    else if (this.bloodthirst <= HIS_GRACE_STARVING) l.push(`<span class='his_grace'>${name} is openly salivating at the sight of you. Be careful.</span>`);
    else if (this.bloodthirst <= HIS_GRACE_CONSUME_OWNER) l.push(`<span class='his_grace bold'>You walk a fine line. ${name} is very close to devouring you.</span>`);
    else if (this.bloodthirst <= HIS_GRACE_FALL_ASLEEP) l.push(`<span class='his_grace bold'>${name} is shaking violently and staring directly at you.</span>`);
    return l;
  }

  /** relaymove(): changelings and the like climb out after reviving, while He sleeps */
  relaymove(user: Mob) {
    if (this.awakened) return;
    user.forceMove(this.getTurf());
    user.visibleMessage(`<span class='warning'>${e(user.name)} scrambles out of ${e(this.name)}!</span>`, `<span class='notice'>You climb out of ${e(this.name)}!</span>`);
  }

  process() {
    if (!this.bloodthirst) {
      this.drowse();
      return undefined;
    }
    if (this.bloodthirst < HIS_GRACE_CONSUME_OWNER && !this.ascended) this.adjustBloodthirst(1 + Math.floor(this.contents.length * 0.5));
    // Don't cool off rapidly once we're at the point where His Grace consumes all
    else this.adjustBloodthirst(1);
    const master = atomOnTurf(this);
    if (master instanceof Living && master.held.includes(this)) {
      if (this.bloodthirst >= HIS_GRACE_CONSUME_OWNER) {
        master.visibleMessage(`<span class='boldwarning'>${e(this.name)} turns on ${e(master.name)}!</span>`, `<span class='his_grace big bold'>${e(this.name)} turns on you!</span>`);
        this.lungeAnimation(master);
        master.emote("scream");
        removeStatus(master, HIS_GRACE_STATUS);
        this.itemFlags &= ~NODROP;
        master.paralyze(6000);
        master.adjustBruteLoss(master.maxHealth);
        master.playSound("sound/effects/splat.ogg", 100, false);
      } else applyStatus(master, HIS_GRACE_STATUS);
      return undefined;
    }
    // No, you can't put His Grace in a locker; you just have to deal with Him
    this.forceMove(this.getTurf());
    if (this.bloodthirst < HIS_GRACE_CONSUME_OWNER) return undefined;
    if (this.bloodthirst >= HIS_GRACE_FALL_ASLEEP) {
      this.drowse();
      return undefined;
    }
    const targets = world.mobsInView(this, 2).filter((L): L is Living => L instanceof Living);
    if (!targets.length) return undefined;
    const L = pick(targets);
    this.step(dirTo(this.x, this.y, L.x, L.y));
    if (!world.adjacent(this, L)) return undefined;
    if (!L.stat) {
      L.visibleMessage(`<span class='warning'>${e(this.name)} lunges at ${e(L.name)}!</span>`, `<span class='his_grace big bold'>${e(this.name)} lunges at you!</span>`);
      this.lungeAnimation(L);
      L.playSound("sound/weapons/smash.ogg", 50, true);
      L.playSound("sound/misc/desceration-01.ogg", 50, true);
      L.adjustBruteLoss(this.force);
      // Don't stop attacking they're right there!
      this.adjustBloodthirst(-5);
    } else this.consume(L);
    return undefined;
  }

  /** atom/movable/do_attack_animation(): the wiggle toward what He strikes, with no item or effect over it */
  private lungeAnimation(target: Atom) {
    world.fx({ kind: "attack", id: this.id, target: target.id }, this);
  }

  /** awaken(): Good morning, Mr. Grace */
  awaken(user: Mob) {
    if (this.awakened) return;
    this.awakened = true;
    user.visibleMessage(`<span class='boldwarning'>${e(this.name)} begins to rattle. He thirsts.</span>`, `<span class='his_grace'>You flick ${e(this.name)}'s latch up. You hope this is a good idea.</span>`);
    this.name = "His Grace";
    this.desc = "A bloodthirsty artifact created by a profane rite.";
    this.adjustBloodthirst(1);
    this.forceBonus = HIS_GRACE_FORCE_BONUS * this.contents.length;
    user.playSound("sound/effects/pope_entry.ogg", 100, false);
    this.iconState = "his_grace_awakened";
    this.moveGracefully();
  }

  /** move_gracefully(): the endless rattle */
  moveGracefully() {
    if (!this.awakened) return;
    world.fx({ kind: "animate", id: this.id, loop: true, offsets: [{ px: -1, py: 0, ms: 20 }, { px: 0, py: 1, ms: 10 }, { px: 1, py: 0, ms: 20 }, { px: 0, py: -1, ms: 30 }] }, this);
  }

  /** drowse(): Good night, Mr. Grace */
  drowse() {
    if (!this.awakened || this.ascended) return;
    this.getTurf()?.visibleMessage(`<span class='boldwarning'>${e(this.name)} slowly stops rattling and falls still, His latch snapping shut.</span>`);
    this.playSound("sound/weapons/batonextend.ogg", 100, true);
    this.name = String(initial(this.type, "name"));
    this.desc = String(initial(this.type, "desc"));
    this.iconState = String(initial(this.type, "iconState"));
    world.fx({ kind: "animate", id: this.id, offsets: [] }, this);
    this.force = Number(initial(this.type, "force"));
    this.forceBonus = 0;
    this.awakened = false;
    this.bloodthirst = 0;
  }

  /** consume(): Here's your dinner, Mr. Grace */
  consume(meal: Living) {
    meal.visibleMessage(`<span class='warning'>${e(this.name)} swings open and devours ${e(meal.name)}!</span>`, `<span class='his_grace big bold'>${e(this.name)} consumes you!</span>`);
    meal.adjustBruteLoss(200);
    meal.playSound("sound/misc/desceration-02.ogg", 75, true);
    this.playSound("sound/items/eatfood.ogg", 100, true);
    meal.forceMove(this);
    this.forceBonus += HIS_GRACE_FORCE_BONUS;
    this.prevBloodthirst = this.bloodthirst;
    // Never fully sated, and His hunger will only grow
    if (this.prevBloodthirst < HIS_GRACE_CONSUME_OWNER) this.bloodthirst = Math.max(this.contents.length, 1);
    else this.bloodthirst = HIS_GRACE_CONSUME_OWNER;
    const victims = this.contents.filter((C) => C instanceof Living && C.mind).length;
    if (victims >= this.victimsNeeded) this.ascend();
    this.updateStats();
  }

  adjustBloodthirst(amt: number) {
    this.prevBloodthirst = this.bloodthirst;
    const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
    if (this.prevBloodthirst < HIS_GRACE_CONSUME_OWNER && !this.ascended) this.bloodthirst = clamp(this.bloodthirst + amt, HIS_GRACE_SATIATED, HIS_GRACE_CONSUME_OWNER);
    else if (!this.ascended) this.bloodthirst = clamp(this.bloodthirst + amt, HIS_GRACE_CONSUME_OWNER, HIS_GRACE_FALL_ASLEEP);
    this.updateStats();
  }

  /** update_stats(): the thresholds crossed, His grip, and His power */
  updateStats() {
    this.itemFlags &= ~NODROP;
    const master = atomOnTurf(this);
    const name = e(this.name);
    const thirst = this.bloodthirst;
    const prev = this.prevBloodthirst;
    if (thirst >= HIS_GRACE_CONSUME_OWNER) {
      if (HIS_GRACE_CONSUME_OWNER > prev) master.visibleMessage(`<span class='userdanger'>${name} enters a frenzy!</span>`);
    } else if (thirst >= HIS_GRACE_STARVING) {
      this.itemFlags |= NODROP;
      if (HIS_GRACE_STARVING > prev) {
        master.visibleMessage(`<span class='boldwarning'>${name} is starving!</span>`, `<span class='his_grace big'>${name}'s bloodlust overcomes you. ${name} must be fed, or you will become His meal.${this.forceBonus < 15 ? " And still, His power grows." : ""}</span>`);
        this.forceBonus = Math.max(this.forceBonus, 15);
      }
    } else if (thirst >= HIS_GRACE_FAMISHED) {
      this.itemFlags |= NODROP;
      if (HIS_GRACE_FAMISHED > prev) {
        master.visibleMessage(`<span class='warning'>${name} is very hungry!</span>`, `<span class='his_grace big'>Spines sink into your hand. ${name} must feed immediately.${this.forceBonus < 10 ? " His power grows." : ""}</span>`);
        this.forceBonus = Math.max(this.forceBonus, 10);
      }
      if (prev >= HIS_GRACE_STARVING) master.visibleMessage(`<span class='warning'>${name} is now only very hungry!</span>`, "<span class='his_grace big'>Your bloodlust recedes.</span>");
    } else if (thirst >= HIS_GRACE_HUNGRY) {
      if (HIS_GRACE_HUNGRY > prev) {
        master.visibleMessage(`<span class='warning'>${name} is getting hungry.</span>`, `<span class='his_grace big'>You feel ${name}'s hunger within you.${this.forceBonus < 5 ? " His power grows." : ""}</span>`);
        this.forceBonus = Math.max(this.forceBonus, 5);
      }
      if (prev >= HIS_GRACE_FAMISHED) master.visibleMessage(`<span class='warning'>${name} is now only somewhat hungry.</span>`, `<span class='his_grace'>${name}'s hunger recedes a little...</span>`);
    } else if (thirst >= HIS_GRACE_PECKISH) {
      if (HIS_GRACE_PECKISH > prev) master.visibleMessage(`<span class='warning'>${name} is feeling snackish.</span>`, `<span class='his_grace'>${name} begins to hunger.</span>`);
      if (prev >= HIS_GRACE_HUNGRY) master.visibleMessage(`<span class='warning'>${name} is now only a little peckish.</span>`, `<span class='his_grace big'>${name}'s hunger recedes somewhat...</span>`);
    } else if (prev >= HIS_GRACE_PECKISH) master.visibleMessage(`<span class='warning'>${name} is satiated.</span>`, `<span class='his_grace big'>${name}'s hunger recedes...</span>`);
    this.force = Number(initial(this.type, "force")) + this.forceBonus;
  }

  /** ascend(): twenty-five minds within, and He is legend */
  ascend() {
    if (this.ascended) return;
    const master = this.loc;
    this.forceBonus += this.ascendBonus;
    this.desc = 'A legendary toolbox and a distant artifact from The Age of Three Powers. On its three latches engraved are the words "The Sun", "The Moon", and "The Stars". The entire toolbox has the words "The World" engraved into its sides.';
    this.iconState = "his_grace_ascended";
    this.itemState = "toolbox_gold";
    this.ascended = true;
    this.playSound("sound/effects/his_grace_ascend.ogg", 100, false);
    if (master?.isType("/mob/living/carbon/human")) {
      master.visibleMessage("<span class='his_grace big bold'>Gods will be watching.</span>");
      this.name = `${master.name}'s mythical toolbox of three powers`;
    }
  }
}

// He's flung, and He keeps rattling
world.events.on("movablePostThrow", (AM: Atom) => {
  if (AM instanceof HisGrace) AM.moveGracefully();
});

// His Grace: the wielder shrugs off stuns and heals with His hunger, until there's no awakened Grace in hand
defineStatus({
  id: HIS_GRACE_STATUS,
  duration: -1,
  tickInterval: 400,
  alert: "his_grace",
  alertDesc: (s) => `His Grace hungers, and you must feed Him.<br><font size=3><b>Current Bloodthirst: ${Number(s.data.bloodlust ?? 0)}</b></font><br>Becomes undroppable at <b>${HIS_GRACE_FAMISHED}</b><br>Will consume you at <b>${HIS_GRACE_CONSUME_OWNER}</b>`,
  apply: (s) => {
    log(LogCategory.Attack, `${s.owner.userkey ?? s.owner.name} gained His Grace's stun immunity`);
    s.owner.addStunAbsorption("hisgrace", Infinity, 3, "", "His Grace protects you from the stun!");
    s.data.bloodlust = 0;
  },
  tick: (s) => {
    let bloodlust = 0;
    let graces = 0;
    for (const HG of s.owner.held) {
      if (!(HG instanceof HisGrace)) continue;
      if (HG.bloodthirst > bloodlust) bloodlust = HG.bloodthirst;
      if (HG.awakened) graces++;
    }
    s.data.bloodlust = bloodlust;
    if (!graces) {
      applyStatus(s.owner, HIS_WRATH_STATUS);
      removeStatus(s.owner, HIS_GRACE_STATUS);
      return;
    }
    const graceHeal = bloodlust * 0.05;
    s.owner.adjustBruteLoss(-graceHeal);
    s.owner.adjustFireLoss(-graceHeal);
    s.owner.adjustToxLoss(-graceHeal, true, true);
    s.owner.adjustOxyLoss(-(graceHeal * 2));
    s.owner.adjustCloneLoss(-graceHeal);
  },
  remove: (s) => {
    log(LogCategory.Attack, `${s.owner.userkey ?? s.owner.name} lost His Grace's stun immunity`);
    s.owner.stunAbsorption.delete("hisgrace");
  },
});

// His Wrath: the one who fled from Him instead of feeding Him suffers, until He's back in hand
defineStatus({
  id: HIS_WRATH_STATUS,
  duration: -1,
  tickInterval: 400,
  alert: "his_wrath",
  tick: (s) => {
    if (s.owner.held.some((I) => I instanceof HisGrace)) {
      removeStatus(s.owner, HIS_WRATH_STATUS);
      return;
    }
    s.owner.adjustBruteLoss(0.1);
    s.owner.adjustFireLoss(0.1);
    s.owner.adjustToxLoss(0.2, true, true);
  },
});

registerType("/obj/item/his_grace", HisGrace);
