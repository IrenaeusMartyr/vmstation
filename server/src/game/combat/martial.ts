// Martial arts. Ported from datums/martial.dm + datums/martial/*.dm (krav maga, sleeping carp, CQC, boxing,
// wrestling, plasma fist, psychotic brawling, mushroom punch) and the granter scrolls/manuals that teach them.
// The art is the mind's: a temporary one (gloves, belts, implants) keeps the permanent one underneath as its base, and
// a mind moving to another body takes its art along (transfer_martial_arts)
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import { Stat, Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType, create } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living, GRAB_PASSIVE, GRAB_AGGRESSIVE, GRAB_NECK } from "../mobs/living";
import { Projectile, martialCounterHook } from "./weapons";
import { Implant } from "../items/implants";
import { addVerb } from "../verbs";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, pTheir, pThey, pThem } from "../util";
import { Granter } from "../spells/granters";
import { edgeTarget } from "../effects/edge";
import { Trait } from "../../engine/traits";
import type { Turf } from "../../engine/turf";
import { dirTo, dirOffset, turnDir, NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { ranZone } from "../mobs/bodyparts";
import type { Mind } from "../mind";
import { sleep } from "../../engine/datum";

/** The art the body's mind knows: the default art until it learns one; none without a mind */
export const martialArtOf = (h: Human) => (h.mind ? h.mind.martialArt ?? DEFAULT_MARTIAL_ART : null);
const hit = (D: Human, verb: string, A: Human) => D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${verb} ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${verb} you!</span>`, undefined, D);
const logc = (A: Mob, D: Mob, what: string) => log(LogCategory.Attack, `${A.userkey ?? A.name} ${what} ${D.userkey ?? "npc"}/${D.name}`);
const isStunned = (m: Living) => m.stunnedUntil > world.time;
/** The effect icon over a punch for each species attack verb (ATTACK_EFFECT_*); anything else is a punch */
const ATTACK_EFFECTS: Record<string, string> = { kick: "kick", slash: "claw", smash: "smash" };

/** The proc behind a help_verb: its verb name and panel, and what it tells the user */
interface MartialHelp {
  verb: string;
  label: string;
  category: string;
  intro: string;
  lines: string[];
}

export abstract class MartialArt {
  abstract name: string;
  abstract id: string;
  streak = "";
  maxStreak = 6;
  currentTarget: Human | null = null;
  /** The permanent style underneath a temporary one (gloves, belts) */
  base: MartialArt | null = null;
  blockChance = 0;
  allowTempOverride = true;
  /** stance buttons (krav, wrestling): [streak key, label, icon state] */
  moves: [string, string, string][] = [];
  /** help_verb: the art's own verb listing its combos, while the art is known */
  helpVerb: MartialHelp | null = null;
  disarmAct(_A: Human, _D: Human): boolean {
    return false;
  }
  harmAct(_A: Human, _D: Human): boolean {
    return false;
  }
  grabAct(_A: Human, _D: Human): boolean {
    return false;
  }
  canUse(_h: Human) {
    return true;
  }
  addToStreak(el: string, D: Human) {
    if (D !== this.currentTarget) this.resetStreak(D);
    this.streak += el;
    if (this.streak.length > this.maxStreak) this.streak = this.streak.slice(1);
  }
  resetStreak(D: Human | null) {
    this.currentTarget = D;
    this.streak = "";
  }
  /**
   * basic_hit(): the attacker's species punch, a kick on someone down, with no miss chance but a zero roll; a roll at
   * the species' stun threshold knocks the target down for as long as their armour lets it
   */
  basicHit(A: Human, D: Human): boolean {
    const sp = A.species;
    const damage = rand(sp.punchdamagelow, sp.punchdamagehigh);
    const atkVerb = D.lying ? "kick" : sp.attackVerb;
    A.doAttackAnimation(D, null, ATTACK_EFFECTS[atkVerb] ?? "punch");
    if (!damage) {
      D.playSound(sp.missSound, 25, true, -1);
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)}'s ${atkVerb} misses ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)}'s ${atkVerb} misses you!</span>`, undefined, D);
      logc(A, D, `attempted to ${atkVerb}`);
      return false;
    }
    const zone = ranZone(A.zoneSelected);
    const affecting = D.getBodypart(zone) ? zone : null;
    const armorBlock = D.runArmorCheck(affecting, "melee");
    D.playSound(sp.attackSound, 25, true, -1);
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${atkVerb}ed ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${atkVerb}ed you!</span>`, undefined, D);
    D.applyDamage(damage, sp.attackType ?? "brute", affecting, armorBlock);
    logc(A, D, "punched");
    if (D.stat !== Stat.Dead && damage >= sp.punchstunthreshold) {
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} knocks ${escapeHtml(D.name)} down!!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} knocks you down!</span>`);
      // apply_effect(): the knockdown shortened by the armour's block
      const hitPercent = (100 - armorBlock) / 100;
      if (hitPercent > 0) D.knockdown(40 * hitPercent);
    }
    return true;
  }
  /** teach(): a temporary art stores the current one as its base, unless that refuses temporary overrides */
  teach(h: Human, temporary = false): boolean {
    const mind = h.mind;
    if (!mind) return false;
    const cur = martialArtOf(h)!;
    if (temporary) {
      if (!cur.allowTempOverride) return false;
      // store(): a temporary art is not stored, its own base is
      cur.onRemove(h);
      this.base = cur.base ?? cur;
    } else cur.onRemove(h);
    mind.martialArt = this;
    this.onTeach(h);
    return true;
  }
  /** remove(): back to the stored art, or the default */
  remove(h: Human) {
    if (!h.mind || martialArtOf(h) !== this) return;
    this.onRemove(h);
    (this.base ?? DEFAULT_MARTIAL_ART).teach(h);
  }
  onTeach(h: Human) {
    for (const [key, label, state] of this.moves) h.addAction({ id: `martial_${key}`, name: label, icon: "icons/mob/actions/actions_items", state, use: () => this.stance(h, key, label) } as MobAction);
  }
  onRemove(h: Human) {
    for (const [key] of this.moves) h.removeAction(`martial_${key}`);
  }
  /** Original datum/action/*: set (or clear) the next move */
  stance(h: Human, key: string, label: string) {
    if (h.incapacitated()) return h.toChat(`<span class='warning'>You can't use ${escapeHtml(label)} while you're incapacitated.</span>`);
    const short = label.split(" - ")[0];
    if (this.streak === key) {
      h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} assumes a neutral stance.</span>`, "<b><i>Your next attack is cleared.</i></b>");
      this.streak = "";
    } else {
      h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} assumes the ${escapeHtml(short)} stance!</span>`, `<b><i>Your next attack will be a ${escapeHtml(short)}.</i></b>`);
      this.streak = key;
    }
  }
  /** for carp: return true to deflect */
  /** on_projectile_hit() */
  onProjectileHit(_h: Human, _p: Projectile, _defZone: string | null): BulletAct {
    return BulletAct.Hit;
  }
}

/** /datum/martial_art itself: every mind's default, which knows nothing */
class DefaultMartialArt extends MartialArt {
  name = "Martial Art";
  id = "";
}
/** default_martial_art, shared by every mind */
const DEFAULT_MARTIAL_ART: MartialArt = new DefaultMartialArt();

/** check_martial_counter(): a martial artist braced to block twists the attacker's arm behind their back */
function checkMartialCounter(weapon: Item, target: Human, user: Human): boolean {
  if (!target.checkBlock()) return false;
  target.visibleMessage(`<span class='danger'>${escapeHtml(target.name)} blocks ${escapeHtml(weapon.name)} and twists ${escapeHtml(user.name)}'s arm behind ${pTheir(user)} back!</span>`, "<span class='userdanger'>You block the attack!</span>");
  user.stun(40);
  return true;
}
martialCounterHook.check = checkMartialCounter;

// ---- krav maga ----
export class KravMaga extends MartialArt {
  name = "Krav Maga";
  id = "krav_maga";
  override moves: [string, string, string][] = [
    ["neck_chop", "Neck Chop - Injures the neck, stopping the victim from speaking for a while.", "neckchop"],
    ["leg_sweep", "Leg Sweep - Trips the victim, knocking them down for a brief moment.", "legsweep"],
    ["quick_choke", "Lung Punch - Delivers a strong punch just above the victim's abdomen, constraining the lungs. The victim will be unable to breathe for a short time.", "lungpunch"],
  ];
  override onTeach(h: Human) {
    super.onTeach(h);
    h.toChat(`<span class='userdanger'>You know the arts of ${escapeHtml(this.name)}!</span>`);
    h.toChat("<span class='danger'>Place your cursor over a move at the top of the screen to see what it does.</span>");
  }
  override onRemove(h: Human) {
    super.onRemove(h);
    h.toChat(`<span class='userdanger'>You suddenly forget the arts of ${escapeHtml(this.name)}...</span>`);
  }
  checkStreak(A: Human, D: Human) {
    const s = this.streak;
    if (s !== "neck_chop" && s !== "leg_sweep" && s !== "quick_choke") return false;
    this.streak = "";
    if (s === "leg_sweep") {
      if (D.stat || D.isParalyzed()) return true;
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} leg sweeps ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} leg sweeps you!</span>`, undefined, D);
      A.playSound("sound/effects/hit_kick.ogg", 50, true, -1);
      D.applyDamage(5, "brute");
      D.paralyze(40);
      logc(A, D, "leg sweeped");
    } else if (s === "quick_choke") {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} pounds ${escapeHtml(D.name)} on the chest!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} slams your chest! You can't breathe!</span>`, undefined, D);
      A.playSound("sound/effects/hit_punch.ogg", 50, true, -1);
      if (D.losebreath <= 10) D.losebreath = Math.max(0, Math.min(10, D.losebreath + 5));
      D.adjustOxyLoss(10);
      logc(A, D, "quickchoked");
    } else {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} karate chops ${escapeHtml(D.name)}'s neck!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} karate chops your neck, rendering you unable to speak!</span>`, undefined, D);
      A.playSound("sound/effects/hit_punch.ogg", 50, true, -1);
      D.applyDamage(5, A.species.attackType ?? "brute");
      if (D.silent <= 10) D.silent = Math.max(0, Math.min(10, D.silent + 10));
      logc(A, D, "neck chopped");
    }
    return true;
  }
  override grabAct(A: Human, D: Human) {
    return this.checkStreak(A, D);
  }
  override harmAct(A: Human, D: Human) {
    if (this.checkStreak(A, D)) return true;
    let verb = pick(["punches", "kicks"]);
    let dmg = 10;
    if (D.lying) {
      dmg += 5;
      verb = "stomps on";
    }
    D.applyDamage(dmg, A.species.attackType ?? "brute");
    A.doAttackAnimation(D, null, verb === "punches" ? "punch" : "kick");
    D.playSound(verb === "punches" ? "sound/effects/hit_punch.ogg" : "sound/effects/hit_kick.ogg", 50, true, -1);
    hit(D, verb, A);
    logc(A, D, `${verb} with ${this.name}`);
    return true;
  }
  override disarmAct(A: Human, D: Human) {
    if (this.checkStreak(A, D)) return true;
    if (prob(60)) {
      const i = D.getActiveHeld();
      if (i && D.dropItem(i)) A.putInHands(i);
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} disarms ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} disarms you!</span>`, undefined, D);
      D.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
    } else {
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} fails to disarm ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} fails to disarm you!</span>`, undefined, D);
      D.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
    }
    logc(A, D, "disarmed (Krav Maga)");
    return true;
  }
}

// ---- the sleeping carp ----
export class SleepingCarp extends MartialArt {
  name = "The Sleeping Carp";
  id = "sleeping_carp";
  override allowTempOverride = false;
  override helpVerb: MartialHelp = {
    verb: "sleeping_carp_help",
    label: "Recall Teachings",
    category: "Sleeping Carp",
    intro: "<b><i>You retreat inward and recall the teachings of the Sleeping Carp...</i></b>",
    lines: [
    "<span class='notice'>Wrist Wrench</span>: Disarm Disarm. Forces opponent to drop item in hand.",
    "<span class='notice'>Back Kick</span>: Harm Grab. Opponent must be facing away. Knocks down.",
    "<span class='notice'>Stomach Knee</span>: Grab Harm. Knocks the wind out of opponent and stuns.",
    "<span class='notice'>Head Kick</span>: Disarm Harm Harm. Decent damage, forces opponent to drop item in hand.",
    "<span class='notice'>Elbow Drop</span>: Harm Disarm Harm Disarm Harm. Opponent must be on the ground. Deals huge damage, instantly kills anyone in critical condition.",
    ],
  };
  checkStreak(A: Human, D: Human) {
    const combos: [string, (A: Human, D: Human) => boolean][] = [["DD", this.wristWrench], ["HG", this.backKick], ["GH", this.kneeStomach], ["DHH", this.headKick], ["HDHDH", this.elbowDrop]];
    for (const [c, fn] of combos) if (this.streak.includes(c)) {
      this.streak = "";
      fn.call(this, A, D);
      return true;
    }
    return false;
  }
  wristWrench(A: Human, D: Human) {
    if (D.stat || isStunned(D) || D.isParalyzed()) return this.basicHit(A, D);
    A.doAttackAnimation(D, null, "punch");
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} grabs ${escapeHtml(D.name)}'s wrist and wrenches it sideways!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} grabs your wrist and violently wrenches it to the side!</span>`, undefined, D);
    A.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
    D.emote?.("scream");
    const i = D.getActiveHeld();
    if (i) D.dropItem(i);
    D.applyDamage(5, "brute", pick(["l_arm", "r_arm"]));
    D.stun(60);
    logc(A, D, "wrist wrenched (Sleeping Carp)");
    return true;
  }
  backKick(A: Human, D: Human) {
    if (D.stat || D.isParalyzed()) return this.basicHit(A, D);
    if (A.dir !== D.dir) {
      logc(A, D, "missed a back-kick (Sleeping Carp) on");
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} tries to kick ${escapeHtml(D.name)} in the back, but misses!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} tries to kick you in the back, but misses!</span>`, undefined, D);
      return this.basicHit(A, D);
    }
    A.doAttackAnimation(D, null, "punch");
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} kicks ${escapeHtml(D.name)} in the back!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} kicks you in the back, making you stumble and fall!</span>`, undefined, D);
    D.step(D.dir);
    D.paralyze(80);
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    logc(A, D, "back-kicked (Sleeping Carp)");
    return true;
  }
  kneeStomach(A: Human, D: Human) {
    if (D.stat || D.isParalyzed()) return this.basicHit(A, D);
    A.doAttackAnimation(D, null, "kick");
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} knees ${escapeHtml(D.name)} in the stomach!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} winds you with a knee in the stomach!</span>`, undefined, D);
    D.audibleMessage(`<b>${escapeHtml(D.name)}</b> gags!`);
    D.losebreath += 3;
    D.stun(40);
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    logc(A, D, "stomach kneed (Sleeping Carp)");
    return true;
  }
  headKick(A: Human, D: Human) {
    if (D.stat || D.isParalyzed()) return this.basicHit(A, D);
    A.doAttackAnimation(D, null, "kick");
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} kicks ${escapeHtml(D.name)} in the head!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} kicks you in the jaw!</span>`, undefined, D);
    D.applyDamage(20, A.species.attackType ?? "brute", "head");
    D.dropAllHeld();
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    D.stun(80);
    logc(A, D, "head kicked (Sleeping Carp)");
    return true;
  }
  elbowDrop(A: Human, D: Human) {
    if (!D.lying) return this.basicHit(A, D);
    A.doAttackAnimation(D, null, "punch");
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} elbow drops ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} piledrives you with their elbow!</span>`, undefined, D);
    if (D.stat) D.death(); // FINISH HIM!
    D.applyDamage(50, A.species.attackType ?? "brute", "chest");
    D.playSound("sound/weapons/punch1.ogg", 75, true, -1);
    logc(A, D, "elbow dropped (Sleeping Carp)");
    return true;
  }
  override grabAct(A: Human, D: Human) {
    if (A.intent !== Intent.Grab || A === D) return false;
    this.addToStreak("G", D);
    // A combo made means no grab upgrade
    if (this.checkStreak(A, D)) return true;
    instantAggressiveGrab(A, D);
    return true;
  }
  override harmAct(A: Human, D: Human) {
    this.addToStreak("H", D);
    if (this.checkStreak(A, D)) return true;
    A.doAttackAnimation(D, null, "punch");
    const verb = pick(["punches", "kicks", "chops", "hits", "slams"]);
    hit(D, verb, A);
    D.applyDamage(rand(10, 15), "brute");
    D.playSound("sound/weapons/punch1.ogg", 25, true, -1);
    if (prob(D.getBruteLoss()) && !D.lying) {
      D.visibleMessage(`<span class='warning'>${escapeHtml(D.name)} stumbles and falls!</span>`, "<span class='userdanger'>The blow sends you to the ground!</span>", undefined, D);
      D.paralyze(80);
    }
    logc(A, D, `${verb} (Sleeping Carp)`);
    return true;
  }
  override disarmAct(A: Human, D: Human) {
    this.addToStreak("D", D);
    return this.checkStreak(A, D);
  }
  override onProjectileHit(A: Human, P: Projectile, defZone: string | null): BulletAct {
    super.onProjectileHit(A, P, defZone);
    // NO STUN, NO UNABLE TO USE, NO HULK, NO MOTHERFLIPPIN MECHS!
    if (A.incapacitated(false, true) || !A.mobilityItem || A.hasMutation("/datum/mutation/human/hulk") || !A.loc?.isTurf()) return BulletAct.Hit;
    A.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} deflects the projectile; ${pThey(A)} can't be hit with ranged weapons!</span>`, "<span class='userdanger'>You deflect the projectile!</span>");
    A.playSound(pick(["sound/weapons/bulletflyby.ogg", "sound/weapons/bulletflyby2.ogg", "sound/weapons/bulletflyby3.ogg"]), 75, true);
    P.firer = A;
    // SHING
    P.setAngle(rand(0, 360));
    return BulletAct.ForcePierce;
  }
}

/**
 * The sleeping carp's and CQC's grab: grabbed by the user, then, if the user's grab was passive before (or there was
 * none), the target drops everything and the grab is aggressive at once, whether or not the grab took
 */
function instantAggressiveGrab(A: Human, D: Human, messageRange?: Human) {
  const oldGrabState = A.grabState;
  void D.grabbedBy(A, true);
  if (oldGrabState !== GRAB_PASSIVE) return;
  D.dropAllHeld();
  A.grabState = GRAB_AGGRESSIVE;
  logc(A, D, "grabbed aggressively");
  D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} violently grabs ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} violently grabs you!</span>`, undefined, messageRange);
}

// ---- CQC ----
export class CQC extends MartialArt {
  name = "CQC";
  id = "cqc";
  override blockChance = 75;
  restraining = false;
  override helpVerb: MartialHelp = {
    verb: "CQC_help",
    label: "Remember The Basics",
    category: "CQC",
    intro: "<b><i>You try to remember some of the basics of CQC.</i></b>",
    lines: [
    "<span class='notice'>Slam</span>: Grab Harm. Slam opponent into the ground, knocking them down.",
    "<span class='notice'>CQC Kick</span>: Harm Harm. Knocks opponent away. Knocks out stunned or knocked down opponents.",
    "<span class='notice'>Restrain</span>: Grab Grab. Locks opponents into a restraining position, disarm to knock them out with a chokehold.",
    "<span class='notice'>Pressure</span>: Disarm Grab. Decent stamina damage.",
    "<span class='notice'>Consecutive CQC</span>: Disarm Disarm Harm. Mainly offensive move, huge damage and decent stamina damage.",
    "<b><i>In addition, by having your throw mode on when being attacked, you enter an active defense mode where you have a chance to block and sometimes even counter attacks done to you.</i></b>",
    ],
  };
  override resetStreak(D: Human | null) {
    super.resetStreak(D);
    this.restraining = false;
  }
  checkStreak(A: Human, D: Human) {
    if (!this.canUse(A)) return false;
    const combos: [string, (A: Human, D: Human) => void][] = [["GH", this.slam], ["HH", this.kick], ["GG", this.restrain], ["DG", this.pressure], ["DDH", this.consecutive]];
    for (const [c, fn] of combos) if (this.streak.includes(c)) {
      this.streak = "";
      fn.call(this, A, D);
      // Original quirk: consecutive doesn't count as "handled", the hit carries on
      return c !== "DDH";
    }
    return false;
  }
  slam(A: Human, D: Human) {
    if (D.lying) return;
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} slams ${escapeHtml(D.name)} into the ground!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} slams you into the ground!</span>`, undefined, D);
    A.playSound("sound/weapons/slam.ogg", 50, true, -1);
    D.applyDamage(10, "brute");
    D.paralyze(120);
    logc(A, D, "slammed (CQC)");
  }
  kick(A: Human, D: Human) {
    if (!D.stat || !D.isParalyzed()) {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} kicks ${escapeHtml(D.name)} back!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} kicks you back!</span>`, undefined, D);
      A.playSound("sound/weapons/cqchit1.ogg", 50, true, -1);
      D.throwAt(edgeTarget(D, A.dir), 1, 14, A);
      D.applyDamage(10, A.species.attackType ?? "brute");
      logc(A, D, "kicked (CQC)");
    }
    if (D.isParalyzed() && !D.stat) {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} kicks ${escapeHtml(D.name)}'s head, knocking ${pThem(D)} out!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} kicks your head, knocking you out!</span>`);
      A.playSound("sound/weapons/genhit1.ogg", 50, true, -1);
      D.setSleeping(300);
      D.adjustOrganLoss("brain", 15, 150);
      logc(A, D, "knocked out (Head kick)(CQC)");
    }
  }
  pressure(A: Human, D: Human) {
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} punches ${escapeHtml(D.name)}'s neck!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} punches your neck!</span>`, undefined, D);
    D.adjustStaminaLoss(60);
    A.playSound("sound/weapons/cqchit1.ogg", 50, true, -1);
    logc(A, D, "pressured (CQC)");
  }
  restrain(A: Human, D: Human) {
    if (this.restraining || D.stat) return;
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} locks ${escapeHtml(D.name)} into a restraining position!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} locks you into a restraining position!</span>`, undefined, D);
    D.adjustStaminaLoss(20);
    D.stun(100);
    this.restraining = true;
    A.addTimer(() => (this.restraining = false), 50);
    logc(A, D, "restrained (CQC)");
  }
  consecutive(A: Human, D: Human) {
    if (D.stat) return;
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} strikes ${escapeHtml(D.name)}'s abdomen, neck and back consecutively</span>`, `<span class='userdanger'>${escapeHtml(A.name)} strikes your abdomen, neck and back consecutively!</span>`, undefined, D);
    D.playSound("sound/weapons/cqchit2.ogg", 50, true, -1);
    const i = D.getActiveHeld();
    if (i && D.dropItem(i)) A.putInHands(i);
    D.adjustStaminaLoss(50);
    D.applyDamage(25, A.species.attackType ?? "brute");
    logc(A, D, "consecutive CQC'd (CQC)");
  }
  override grabAct(A: Human, D: Human) {
    if (A.intent !== Intent.Grab || A === D || !this.canUse(A)) return false;
    this.addToStreak("G", D);
    // A combo made means no grab upgrade
    if (this.checkStreak(A, D)) return true;
    instantAggressiveGrab(A, D, D);
    return true;
  }
  override harmAct(A: Human, D: Human) {
    if (!this.canUse(A)) return false;
    this.addToStreak("H", D);
    if (this.checkStreak(A, D)) return true;
    logc(A, D, "attacked (CQC)");
    A.doAttackAnimation(D);
    let verb = pick(["CQC'd", "Big Bossed"]);
    let dmg = 13;
    if (D.lying) {
      dmg += 5;
      verb = "stomps on";
    }
    D.applyDamage(dmg, "brute");
    D.playSound(verb === "stomps on" ? "sound/weapons/cqchit2.ogg" : "sound/weapons/cqchit1.ogg", 50, true, -1);
    hit(D, verb, A);
    logc(A, D, `${verb} (CQC)`);
    if (A.resting && !D.stat && !D.isParalyzed()) {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} leg sweeps ${escapeHtml(D.name)}!`, `<span class='userdanger'>${escapeHtml(A.name)} leg sweeps you!</span>`);
      A.playSound("sound/effects/hit_kick.ogg", 50, true, -1);
      D.applyDamage(10, "brute");
      D.paralyze(60);
      logc(A, D, "sweeped (CQC)");
    }
    return true;
  }
  override disarmAct(A: Human, D: Human) {
    if (!this.canUse(A)) return false;
    this.addToStreak("D", D);
    if (this.checkStreak(A, D)) return true;
    if (prob(65)) {
      if (!D.stat || !D.isParalyzed() || !this.restraining) {
        const i = D.getActiveHeld();
        D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} strikes ${escapeHtml(D.name)}'s jaw with their hand!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} strikes your jaw, disorienting you!</span>`, undefined, D);
        D.playSound("sound/weapons/cqchit1.ogg", 50, true, -1);
        if (i && D.dropItem(i)) A.putInHands(i);
        D.jitter(2);
        D.applyDamage(5, A.species.attackType ?? "brute");
      }
    } else {
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} fails to disarm ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} fails to disarm you!</span>`, undefined, D);
      D.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
    }
    logc(A, D, "disarmed (CQC)");
    if (this.restraining && A.pulling === D) {
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} puts ${escapeHtml(D.name)} into a chokehold!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} puts you into a chokehold!</span>`);
      D.setSleeping(400);
      this.restraining = false;
      if (A.grabState < GRAB_NECK) A.grabState = GRAB_NECK;
      logc(A, D, "knocked out (Chokehold)(CQC)");
      return true;
    }
    this.restraining = false;
    return false;
  }
}
/** The chef's version, only good in the kitchen */
export class CloseQuartersCooking extends CQC {
  override name = "Close Quarters Cooking";
  override canUse(h: Human) {
    return !!h.getTurf()?.area?.isType("/area/crew_quarters/kitchen");
  }
}

// ---- boxing ----
export class Boxing extends MartialArt {
  name = "Boxing";
  id = "boxing";
  override disarmAct(A: Human) {
    A.toChat("<span class='warning'>Can't disarm while boxing!</span>");
    return true;
  }
  override grabAct(A: Human) {
    A.toChat("<span class='warning'>Can't grab while boxing!</span>");
    return true;
  }
  /** Stamina damage through the armour, and past fifty stamina damage a chance of a haymaker knockout */
  override harmAct(A: Human, D: Human) {
    A.doAttackAnimation(D, null, "punch");
    const atkVerb = pick(["left hook", "right hook", "straight punch"]);
    const damage = rand(5, 8) + A.species.punchdamagelow;
    if (!damage) {
      D.playSound(A.species.missSound, 25, true, -1);
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)}'s ${atkVerb} misses ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)}'s ${atkVerb} misses you!</span>`, undefined, D);
      logc(A, D, `attempted to hit ${atkVerb}`);
      return false;
    }
    const zone = ranZone(A.zoneSelected);
    const affecting = D.getBodypart(zone) ? zone : null;
    const armorBlock = D.runArmorCheck(affecting, "melee");
    D.playSound(A.species.attackSound, 25, true, -1);
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${atkVerb}ed ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${atkVerb}ed you!</span>`, undefined, D);
    D.applyDamage(damage, "stamina", affecting, armorBlock);
    logc(A, D, "punched (boxing) ");
    if (D.getStaminaLoss() > 50) {
      const knockoutProb = D.getStaminaLoss() + rand(-15, 15);
      if (D.stat !== Stat.Dead && prob(knockoutProb)) {
        D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} knocks ${escapeHtml(D.name)} out with a haymaker!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} knocks you out with a haymaker!</span>`);
        const hitPercent = (100 - armorBlock) / 100;
        if (hitPercent > 0) D.knockdown(200 * hitPercent);
        D.setSleeping(100);
        logc(A, D, "knocked out (boxing) ");
      }
    }
    return true;
  }
}

// ---- wrestling ----
/** The tile under an atom and a step beyond it, away from another (get_step_away), as a direction from `from` */
const dirAwayVia = (from: Atom, D: Atom, A: Atom) => {
  const away = dirTo(A.x, A.y, D.x, D.y);
  if (!away) return 0;
  const [dx, dy] = dirOffset(away);
  return dirTo(from.x, from.y, D.x + dx, D.y + dy);
};
/** get_dist(): tiles apart, or never close on different levels */
const getDist = (a: Atom, b: Atom) => (a.z !== b.z ? Infinity : Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)));
const gone = (m: Mob) => m.destroyed;

export class Wrestling extends MartialArt {
  name = "Wrestling";
  id = "wrestling";
  // A departure: the original defines wrestling_help() but gives it to nobody (the art has no help_verb)
  override helpVerb: MartialHelp = {
    verb: "wrestling_help",
    label: "Recall Teachings",
    category: "Wrestling",
    intro: "<b><i>You flex your muscles and have a revelation...</i></b>",
    lines: [
    "<span class='notice'>Clinch</span>: Grab. Passively gives you a chance to immediately aggressively grab someone. Not always successful.",
    "<span class='notice'>Suplex</span>: Disarm someone you are grabbing. Suplexes your target to the floor. Greatly injures them and leaves both you and your target on the floor.",
    "<span class='notice'>Advanced grab</span>: Grab. Passively causes stamina damage when grabbing someone.",
    ],
  };
  override moves: [string, string, string][] = [
    ["drop", "Drop - Smash down onto an opponent.", "wrassle_drop"],
    ["kick", "Kick - A powerful kick, sends people flying away from you. Also useful for escaping from bad situations.", "wrassle_kick"],
    ["slam", "Slam (Cinch) - Slam a grappled opponent into the floor.", "wrassle_slam"],
    ["throw", "Throw (Cinch) - Spin a cinched opponent around and throw them.", "wrassle_throw"],
    ["strike", "Strike - Hit a neaby opponent with a quick attack.", "wrassle_strike"],
  ];
  /** What each move's button announces */
  private static readonly PREPARES: Record<string, string> = { drop: "LEG DROP", kick: "KICK", slam: "BODY SLAM", throw: "THROW", strike: "STRIKE" };
  override onTeach(h: Human) {
    h.toChat("<span class='userdanger'>SNAP INTO A THIN TIM!</span>");
    h.toChat("<span class='danger'>Place your cursor over a move at the top of the screen to see what it does.</span>");
    super.onTeach(h);
  }
  override onRemove(h: Human) {
    h.toChat("<span class='userdanger'>You no longer feel that the tower of power is too sweet to be sour...</span>");
    super.onRemove(h);
  }
  /** The wrestling buttons only ever set the next move */
  override stance(h: Human, key: string) {
    if (h.incapacitated()) return h.toChat("<span class='warning'>You can't WRESTLE while you're OUT FOR THE COUNT.</span>");
    const move = Wrestling.PREPARES[key];
    h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} prepares to ${move}!</span>`, `<b><i>Your next attack will be a ${move}.</i></b>`);
    this.streak = key;
  }
  checkStreak(A: Human, D: Human) {
    const s = this.streak;
    const fn = ({ drop: this.drop, strike: this.strike, kick: this.kickMove, throw: this.throwWrassle, slam: this.slam } as Record<string, ((A: Human, D: Human) => unknown) | undefined>)[s];
    if (!fn) return false;
    this.streak = "";
    void fn.call(this, A, D);
    return true;
  }
  /** throw_wrassle(): twenty quarter turns, quicker and quicker, with the cinched opponent swung round, then thrown */
  async throwWrassle(A: Human, D: Human) {
    if (A.pulling !== D) return A.toChat(`<span class='warning'>You need to have ${escapeHtml(D.name)} in a cinch!</span>`);
    D.forceMove(A.loc);
    D.dir = dirTo(D.x, D.y, A.x, A.y);
    D.stun(80);
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} starts spinning around with ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} starts spinning around with you!</span>`);
    A.emote("scream");
    for (let i = 0; i < 20; i++) {
      const delay = i >= 17 ? 0.25 : i >= 14 ? 0.5 : i >= 9 ? 1 : i >= 5 ? 2 : 3;
      if (gone(A) || gone(D)) return;
      if (getDist(A, D) > 1) return A.toChat(`<span class='warning'>${escapeHtml(D.name)} is too far away!</span>`);
      if (!A.loc?.isTurf() || !D.loc?.isTurf()) return A.toChat(`<span class='warning'>You can't throw ${escapeHtml(D.name)} from here!</span>`);
      A.dir = turnDir(A.dir, -90);
      const T = (A.loc as Turf).getStep(A.dir);
      const S = D.loc as Turf;
      if (T && [...S.contents].every((o) => o === D || o.checkExit(D, T)) && !T.blockerFor(A, A.loc as Turf)) {
        D.forceMove(T);
        D.dir = dirTo(D.x, D.y, A.x, A.y);
      }
      await sleep(delay);
    }
    if (!gone(A) && !gone(D)) {
      if (getDist(A, D) > 1) return A.toChat(`<span class='warning'>${escapeHtml(D.name)} is too far away!</span>`);
      if (!A.loc?.isTurf() || !D.loc?.isTurf()) return A.toChat(`<span class='warning'>You can't throw ${escapeHtml(D.name)} from here!</span>`);
      D.forceMove(A.loc);
      D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} throws ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} throws you!</span>`);
      A.playSound("swing_hit", 50, true);
      const T = edgeTarget(A, A.dir);
      if (T) {
        if (!D.stat) D.emote("scream");
        D.throwAt(T, 10, 4, A, true, true, () => D.paralyze(20));
      }
    }
    logc(A, D, "has thrown with wrestling");
  }
  /** slam(): lifted up over three ticks, turning, then body-slammed */
  async slam(A: Human, D: Human) {
    if (A.pulling !== D) return A.toChat(`<span class='warning'>You need to have ${escapeHtml(D.name)} in a cinch!</span>`);
    D.forceMove(A.loc);
    A.dir = dirTo(A.x, A.y, D.x, D.y);
    D.dir = dirTo(D.x, D.y, A.x, A.y);
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} lifts ${escapeHtml(D.name)} up!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} lifts you up!</span>`);
    // The original calls FlipAnimation() without the target, so nobody flips
    const settle = () => {
      for (const m of [A, D]) if (!gone(m)) m.pixelX = m.pixelY = 0;
    };
    for (let i = 0; i < 3; i++) {
      if (gone(A) || gone(D)) return settle();
      A.pixelY += 3;
      D.pixelY += 3;
      A.dir = turnDir(A.dir, -90);
      D.dir = turnDir(D.dir, -90);
      D.pixelX = A.dir === EAST ? A.pixelX - 8 : A.dir === WEST ? A.pixelX + 8 : A.pixelX;
      if (getDist(A, D) > 1) {
        A.toChat(`<span class='warning'>${escapeHtml(D.name)} is too far away!</span>`);
        return settle();
      }
      if (!A.loc?.isTurf() || !D.loc?.isTurf()) {
        A.toChat(`<span class='warning'>You can't slam ${escapeHtml(D.name)} here!</span>`);
        return settle();
      }
      await sleep(1);
    }
    settle();
    if (!gone(A) && !gone(D)) {
      if (getDist(A, D) > 1) return A.toChat(`<span class='warning'>${escapeHtml(D.name)} is too far away!</span>`);
      if (!A.loc?.isTurf() || !D.loc?.isTurf()) return A.toChat(`<span class='warning'>You can't slam ${escapeHtml(D.name)} here!</span>`);
      D.forceMove(A.loc);
      const fluff = pick(["turbo body-slam", "atomic body-slam"]);
      D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} ${fluff} ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${fluff} you!</span>`, undefined, D);
      A.playSound("swing_hit", 50, true);
      if (!D.stat) {
        D.emote("scream");
        D.paralyze(40);
        const r = rand(1, 3);
        if (r === 2) D.adjustBruteLoss(rand(20, 30));
        else if (r === 3) D.exAct(3);
        else D.adjustBruteLoss(rand(10, 20));
      } else D.exAct(3);
    }
    logc(A, D, "body-slammed");
  }
  /** strike(): a spin onto the opponent's tile for a headbutt, and back to where we stood */
  strike(A: Human, D: Human) {
    const T = A.getTurf();
    if (T && D.loc?.isTurf()) {
      for (let i = 0; i < 4; i++) A.dir = turnDir(A.dir, -90);
      A.forceMove(D.loc);
      // CheckStrikeTurf()
      A.addTimer(() => {
        if (getDist(A, T) <= 1) A.forceMove(T);
      }, 4);
      D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} headbutts ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} headbutts you!</span>`, undefined, D);
      D.adjustBruteLoss(rand(10, 20));
      A.playSound("swing_hit", 50, true);
      D.unconscious(20);
    }
    logc(A, D, "headbutted");
  }
  kickMove(A: Human, D: Human) {
    A.emote("scream");
    A.emote("flip");
    A.dir = turnDir(A.dir, -90);
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} roundhouse-kicks ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} roundhouse-kicks you!</span>`, undefined, D);
    A.playSound("swing_hit", 50, true);
    D.adjustBruteLoss(rand(10, 20));
    const T = edgeTarget(A, dirAwayVia(A, D, A));
    if (T) {
      D.paralyze(20);
      D.throwAt(T, 3, 2);
    }
    logc(A, D, "roundhouse-kicked");
  }
  /** drop(): up onto a nearby table or the like first if there is one, for a dive from on high */
  async drop(A: Human, D: Human) {
    let surface: Atom | null = null;
    for (const O of world.inRange(A, 1)) {
      if (!O.isType("/obj") || !O.density || O === D || O.opacity || !world.inView(A, O, 1)) continue;
      surface = O;
      break;
    }
    let falling = false;
    const ST = surface?.getTurf();
    if (surface && ST) {
      A.forceMove(ST);
      A.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} climbs onto ${escapeHtml(surface.name)}!</B></span>`, `<span class='danger'><B>You climb onto ${escapeHtml(surface.name)}!</B></span>`);
      A.pixelY = 10;
      falling = true;
      await sleep(10);
    }
    if (gone(A) || gone(D)) {
      if (!gone(A)) A.pixelY = 0;
      return logc(A, D, "leg-dropped");
    }
    if (getDist(A, D) > (falling ? 2 : 1)) {
      A.pixelY = 0;
      if (falling) {
        A.visibleMessage("<span class='danger'><B>...and dives head-first into the ground, ouch!</B></span>", "<span class='userdanger'>...and dive head-first into the ground, ouch!</span>");
        A.adjustBruteLoss(rand(10, 20));
        A.paralyze(60);
      }
      return A.toChat(`<span class='warning'>${escapeHtml(D.name)} is too far away!</span>`);
    }
    if (!A.loc?.isTurf() || !D.loc?.isTurf()) {
      A.pixelY = 0;
      return A.toChat(`<span class='warning'>You can't drop onto ${escapeHtml(D.name)} from here!</span>`);
    }
    A.turn = 90;
    await sleep(10);
    A.turn = 0;
    A.forceMove(D.loc);
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} leg-drops ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} leg-drops you!</span>`);
    A.playSound("swing_hit", 50, true);
    A.emote("scream");
    if (falling && (prob(33) || D.stat)) D.exAct(3);
    else D.adjustBruteLoss(rand(20, 30));
    D.paralyze(40);
    A.pixelY = 0;
    logc(A, D, "leg-dropped");
  }
  override harmAct(A: Human, D: Human) {
    if (this.checkStreak(A, D)) return true;
    logc(A, D, "punched with wrestling");
    return false;
  }
  override disarmAct(A: Human, D: Human) {
    if (this.checkStreak(A, D)) return true;
    logc(A, D, "wrestling-disarmed");
    return false;
  }
  override grabAct(A: Human, D: Human) {
    if (this.checkStreak(A, D)) return true;
    if (A.pulling === D) return true;
    A.startPulling(D);
    A.holdGrab();
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} gets ${escapeHtml(D.name)} in a cinch!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} gets you in a cinch!</span>`, undefined, D);
    D.stun(rand(60, 100));
    logc(A, D, "cinched");
    return true;
  }
}

// ---- plasma fist ----
export class PlasmaFist extends MartialArt {
  name = "Plasma Fist";
  id = "plasma_fist";
  override helpVerb: MartialHelp = {
    verb: "plasma_fist_help",
    label: "Recall Teachings",
    category: "Plasma Fist",
    intro: "<b><i>You clench your fists and have a flashback of knowledge...</i></b>",
    lines: [
    "<span class='notice'>Tornado Sweep</span>: Harm Harm Disarm. Repulses target and everyone back.",
    "<span class='notice'>Throwback</span>: Disarm Harm Disarm. Throws the target and an item at them.",
    "<span class='notice'>The Plasma Fist</span>: Harm Disarm Disarm Disarm Harm. Knocks the brain out of the opponent and gibs their body.",
    ],
  };
  checkStreak(A: Human, D: Human) {
    if (this.streak.includes("HHD")) return (this.streak = ""), this.tornado(A, D), true;
    if (this.streak.includes("DHD")) return (this.streak = ""), this.throwback(A, D), true;
    if (this.streak.includes("HDDDH")) return (this.streak = ""), this.plasma(A, D), true;
    return false;
  }
  /** TornadoAnimate(): a spin through twelve facings, a tick apart, with a punch sound on each */
  private async tornadoAnimate(A: Human) {
    for (const d of [NORTH, SOUTH, EAST, WEST, EAST, SOUTH, NORTH, SOUTH, EAST, WEST, EAST, SOUTH]) {
      if (A.destroyed) break;
      A.dir = d;
      A.playSound("sound/weapons/punch1.ogg", 15, true, -1);
      await sleep(1);
    }
  }
  /** Tornado(): a repulse cast on every turf around the user */
  tornado(A: Human, D: Human) {
    A.say("TORNADO SWEEP!");
    void this.tornadoAnimate(A);
    // Made by path: the spells import the verbs this module is loaded among
    const R = create<Atom & { cast(targets: Atom[], user: Mob | null): void }>("/obj/effect/proc_holder/spell/aoe_turf/repulse");
    R.cast([...world.turfsInRange(A, 1)], A);
    logc(A, D, "tornado sweeped(Plasma Fist)");
  }
  throwback(A: Human, D: Human) {
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} hits ${escapeHtml(D.name)} with Plasma Punch!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} hits you with Plasma Punch!</span>`);
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    D.throwAt(edgeTarget(D, dirAwayVia(D, D, A)), 200, 4, A);
    A.say("HYAH!");
    logc(A, D, "threw back (Plasma Fist)");
  }
  plasma(A: Human, D: Human) {
    A.doAttackAnimation(D, null, "punch");
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    A.say("PLASMA FIST!");
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} hits ${escapeHtml(D.name)} with THE PLASMA FIST TECHNIQUE!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} hits you with THE PLASMA FIST TECHNIQUE!</span>`);
    D.gib();
    logc(A, D, "gibbed (Plasma Fist)");
  }
  private act(A: Human, D: Human, key: string) {
    this.addToStreak(key, D);
    if (this.checkStreak(A, D)) return true;
    this.basicHit(A, D);
    return true;
  }
  override harmAct(A: Human, D: Human) {
    return this.act(A, D, "H");
  }
  override disarmAct(A: Human, D: Human) {
    return this.act(A, D, "D");
  }
  override grabAct(A: Human, D: Human) {
    return this.act(A, D, "G");
  }
}

// ---- psychotic brawling (brain trauma) ----
export class PsychoticBrawl extends MartialArt {
  name = "Psychotic Brawling";
  id = "psychotic_brawling";
  attack(A: Human, D: Human) {
    let verb = "";
    switch (rand(1, 8)) {
      case 1:
        D.helpShakeAct(A);
        verb = "helped";
        break;
      case 2:
        A.emote("cry");
        A.stun(20);
        verb = "cried looking at";
        break;
      case 3:
        if (A.grabState >= GRAB_AGGRESSIVE) void D.grabbedBy(A, true);
        else {
          A.startPulling(D, true);
          if (A.pulling) {
            D.dropAllHeld();
            D.stopPulling();
            if (A.intent === Intent.Grab) {
              logc(A, D, "grabbed aggressively");
              D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} violently grabs ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} violently grabs you!</span>`);
              A.grabState = GRAB_AGGRESSIVE;
            } else {
              logc(A, D, "grabbed passively");
              A.grabState = GRAB_PASSIVE;
            }
          }
        }
        break;
      case 4: {
        A.doAttackAnimation(D, null, "punch");
        verb = "headbutts";
        D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${verb} ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${verb} you!</span>`);
        D.playSound("sound/weapons/punch1.ogg", 40, true, -1);
        D.applyDamage(rand(5, 10), A.species.attackType ?? "brute", "head");
        A.applyDamage(rand(5, 10), A.species.attackType ?? "brute", "head");
        if (!D.slots.head?.isType("/obj/item/clothing/head/helmet") && !D.slots.head?.isType("/obj/item/clothing/head/hardhat")) D.adjustOrganLoss("brain", 5);
        A.stun(rand(10, 45));
        D.stun(rand(5, 30));
        break;
      }
      case 5:
      case 6: {
        A.doAttackAnimation(D, null, "punch");
        verb = pick(["punches", "kicks", "hits", "slams into"]);
        D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${verb} ${escapeHtml(D.name)} with inhuman strength, sending ${pThem(D)} flying backwards!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${verb} you with inhuman strength, sending you flying backwards!</span>`);
        D.applyDamage(rand(15, 30), A.species.attackType ?? "brute");
        D.playSound("sound/effects/meteorimpact.ogg", 25, true, -1);
        // So stuff gets tossed around at the same time
        D.throwAt(edgeTarget(A, dirAwayVia(A, D, A)), 4, 2, A);
        D.paralyze(60);
        break;
      }
      default:
        this.basicHit(A, D);
    }
    if (verb) logc(A, D, `${verb} (Psychotic Brawling)`);
    return true;
  }
  override harmAct(A: Human, D: Human) {
    return this.attack(A, D);
  }
  override disarmAct(A: Human, D: Human) {
    return this.attack(A, D);
  }
  override grabAct(A: Human, D: Human) {
    return this.attack(A, D);
  }
}

// ---- mushroom punch ----
export class MushPunch extends MartialArt {
  name = "Mushroom Punch";
  id = "mushpunch";
  override harmAct(A: Human, D: Human) {
    A.toChat("<span class='spider'>You begin to wind up an attack...</span>");
    void A.doAfter(25, D).then((ok) => {
      if (!ok) return A.toChat("<span class='spider'><b>Your attack was interrupted!</b></span>");
      A.doAttackAnimation(D, null, "punch");
      const verb = pick(["punches", "smashes", "ruptures", "cracks"]);
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${verb} ${escapeHtml(D.name)} with inhuman strength, sending ${pThem(D)} flying backwards!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${verb} you with inhuman strength, sending you flying backwards!</span>`);
      D.applyDamage(rand(15, 30), A.species.attackType ?? "brute");
      D.playSound("sound/effects/meteorimpact.ogg", 25, true, -1);
      // So stuff gets tossed around at the same time
      D.throwAt(edgeTarget(A, dirAwayVia(A, D, A)), 4, 2, A);
      D.paralyze(20);
      logc(A, D, `${verb} (Mushroom Punch)`);
    });
    return true; // Martial art code was a mistake
  }
}

const ART_CTORS: Record<string, () => MartialArt> = {
  krav_maga: () => new KravMaga(), sleeping_carp: () => new SleepingCarp(), cqc: () => new CQC(), boxing: () => new Boxing(), wrestling: () => new Wrestling(),
  plasma_fist: () => new PlasmaFist(), psychotic_brawling: () => new PsychoticBrawl(), mushpunch: () => new MushPunch(), under_siege: () => new CloseQuartersCooking(),
};
export const newArt = (id: string) => ART_CTORS[id]?.() ?? null;

/** What a blocked unarmed attempt is called, by intent (species grab(), harm() and disarm()) */
const BLOCKED_ATTEMPT: Partial<Record<Intent, string>> = { [Intent.Grab]: "grab attempt", [Intent.Harm]: "attack", [Intent.Disarm]: "disarm attempt" };

// The species' grab(), harm() and disarm(): a pacifist won't harm, the target may block, then the attacker's art acts
world.events.on("martialAttack", (A: Mob, D: Human, intent: Intent, out: { handled: boolean }) => {
  if (!(A instanceof Human)) return;
  if (intent === Intent.Harm && A.hasTrait(Trait.Pacifism)) {
    A.toChat(`<span class='warning'>You don't want to harm ${escapeHtml(D.name)}!</span>`);
    out.handled = true;
    return;
  }
  const attempt = BLOCKED_ATTEMPT[intent];
  if (attempt && D.checkBlock()) {
    D.visibleMessage(`<span class='warning'>${escapeHtml(D.name)} blocks ${escapeHtml(A.name)}'s ${attempt}!</span>`, `<span class='userdanger'>You block ${escapeHtml(A.name)}'s ${attempt}!</span>`);
    out.handled = true;
    return;
  }
  const art = martialArtOf(A);
  if (!art) return;
  const done = intent === Intent.Harm ? art.harmAct(A, D) : intent === Intent.Disarm ? art.disarmAct(A, D) : intent === Intent.Grab ? art.grabAct(A, D) : false;
  if (done) {
    out.handled = true;
    A.changeNextMove(8);
  }
});
// human/bullet_act(): some martial arts users can deflect projectiles
Human.martialProjectileHit = (h, P, defZone) => {
  const art = h.mind?.martialArt;
  return art && art.canUse(h) ? art.onProjectileHit(h, P, defZone) : BulletAct.Hit;
};

// transfer_martial_arts(): a temporary art falls away in the new body, a permanent one is taught to it
world.events.on("mindTransferred", (from: Mob, to: Mob, mind: Mind) => {
  const art = mind.martialArt;
  if (!art || art === DEFAULT_MARTIAL_ART || !(to instanceof Human)) return;
  if (from instanceof Human) art.onRemove(from);
  if (art.base) art.remove(to);
  else art.teach(to);
});

// gloves and belts teach while worn
const worn = new WeakMap<Human, Map<Item, MartialArt>>();
const WEARABLE: [string, "gloves" | "belt", string][] = [["/obj/item/clothing/gloves/krav_maga", "gloves", "krav_maga"], ["/obj/item/clothing/gloves/boxing", "gloves", "boxing"], ["/obj/item/storage/belt/champion/wrestling", "belt", "wrestling"]];
world.events.on("equipChanged", (h: Human) => {
  const m = worn.get(h) ?? new Map<Item, MartialArt>();
  worn.set(h, m);
  for (const [item, art] of [...m]) if (h.slots.gloves !== item && h.slots.belt !== item) {
    art.remove(h);
    m.delete(item);
  }
  for (const [path, slot, id] of WEARABLE) {
    const item = h.slots[slot];
    if (!item?.isType(path) || m.has(item)) continue;
    const art = newArt(id)!;
    if (art.teach(h, true)) m.set(item, art);
  }
});

// The help verbs, each there while its art is known
for (const art of [new SleepingCarp(), new CQC(), new Wrestling(), new PlasmaFist()]) {
  const help = art.helpVerb;
  addVerb({
    name: help.verb,
    label: help.label,
    category: help.category,
    available: (p) => p.mob instanceof Human && martialArtOf(p.mob)?.helpVerb?.verb === help.verb,
    run: (p) => {
      p.toChat(help.intro);
      for (const l of help.lines) p.toChat(l);
    },
  });
}

// ---- implants ----
export class KravMagaImplant extends Implant {
  override type = "/obj/item/implant/krav_maga";
  override activated = true;
  style = new KravMaga();
  override getData() {
    return "<b>Implant Specifications:</b><BR><b>Name:</b> Krav Maga Implant<BR><b>Life:</b> 4 hours after death of host<BR><b>Implant Details:</b> <BR><b>Function:</b> Teaches even the clumsiest host the arts of Krav Maga.";
  }
  /** Toggles the implant's krav maga; any krav maga known (gloves too) counts as on, though only the implant's own is removed */
  override activate(cause?: unknown) {
    super.activate(cause);
    const H = this.impIn;
    if (!(H instanceof Human) || !H.mind) return;
    if (martialArtOf(H)?.id === "krav_maga") this.style.remove(H);
    else this.style.teach(H, true);
  }
}
// ---- the martial arts manuals (granters.dm) ----
const MARTIAL_BOOKS: Record<string, { id: string; label: string; greet: string; remarks: string[] }> = {
  "/obj/item/book/granter/martial/cqc": { id: "cqc", label: "close quarters combat", greet: "<span class='boldannounce'>You've mastered the basics of CQC.</span>", remarks: ["Kick... Slam...", "Lock... Kick...", "Strike their abdomen, neck and back for critical damage...", "Slam... Lock...", "I could probably combine this with some other martial arts!", "Words that kill...", "The last and final moment is yours..."] },
  "/obj/item/book/granter/martial/carp": { id: "sleeping_carp", label: "sleeping carp", greet: "<span class='sciradio'>You have learned the ancient martial art of the Sleeping Carp! Your hand-to-hand combat has become much more effective, and you are now able to deflect any projectiles directed toward you. You can learn more about your newfound art by using the Recall Teachings verb.</span>", remarks: ["I must prove myself worthy to the masters of the sleeping carp...", "Stance means everything...", "Focus... And you'll be able to incapacitate any foe in seconds...", "I must pierce armor for maximum damage...", "I don't think this would combine with other martial arts...", "Grab them first so they don't retaliate...", "I must prove myself worthy of this power..."] },
  "/obj/item/book/granter/martial/plasma_fist": { id: "plasma_fist", label: "plasma fist", greet: "<span class='boldannounce'>You have learned the ancient martial art of Plasma Fist. Your combos are extremely hard to pull off, but include some of the most deadly moves ever seen including the plasma fist, which when pulled off will make someone violently explode.</span>", remarks: ["Balance...", "Power...", "Control...", "Mastery...", "Vigilance...", "Skill..."] },
};
/** /obj/item/book/granter/martial */
export class MartialGranter extends Granter {
  override type = "/obj/item/book/granter/martial";
  def() {
    const k = Object.keys(MARTIAL_BOOKS).find((p) => this.isType(p));
    return k ? MARTIAL_BOOKS[k] : null;
  }
  override initialize() {
    super.initialize();
    this.remarks = this.def()?.remarks ?? [];
  }
  get martialname() {
    return this.def()?.label ?? "bug jitsu";
  }
  override alreadyKnown(user: Mob) {
    const d = this.def();
    if (!d) return true;
    if (user instanceof Human && martialArtOf(user)?.id === d.id) return user.toChat(`<span class='warning'>You already know ${escapeHtml(d.label)}!</span>`), true;
    return false;
  }
  override onReadingStart(user: Mob) {
    user.toChat(`<span class='notice'>You start reading about ${escapeHtml(this.martialname)}...</span>`);
  }
  override onReadingFinished(user: Mob) {
    const d = this.def();
    if (!d || !(user instanceof Human)) return;
    user.toChat(d.greet);
    newArt(d.id)?.teach(user);
    log(LogCategory.Attack, `${user.userkey}/${user.name} learned the martial art ${d.label}`);
    this.onlearned(user);
  }
  override onlearned(user: Mob) {
    super.onlearned(user);
    if (!this.oneuse) return;
    if (this.isType("/obj/item/book/granter/martial/cqc")) user.toChat(`<span class='warning'>${escapeHtml(this.name)} beeps ominously...</span>`);
    else {
      this.desc = "It's completely blank.";
      this.name = "empty scroll";
      this.iconState = "blankscroll";
    }
  }
  override recoil(user: Mob) {
    if (!this.isType("/obj/item/book/granter/martial/cqc")) return;
    user.toChat(`<span class='warning'>${escapeHtml(this.name)} explodes!</span>`);
    this.playSound("sound/effects/explosion1.ogg", 40, true);
    if (user instanceof Living) {
      user.flashAct(1, true);
      user.adjustBruteLoss(6);
      user.adjustFireLoss(6);
    }
    this.qdel();
  }
}

/** Original mushpunch: eat the odd mushroom, learn to punch like a mushroom */
export class OddMushroom extends Item {
  override type = "/obj/item/mushpunch";
  override attackSelf(user: Mob) {
    if (!(user instanceof Human)) return;
    user.toChat(`<span class='spider'>You devour ${escapeHtml(this.name)}, and a confluence of skill and power from the mushroom enhances your punches! You do need a short moment to charge these powerful punches.</span>`);
    new MushPunch().teach(user);
    this.qdel();
    // The original announces it from the mushroom after deleting it, out of everyone's sight
    this.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} devours ${escapeHtml(this.name)}.</span>`, "<span class='notice'>You devour the odd mushroom.</span>");
  }
}

registerType("/obj/item/implant/krav_maga", KravMagaImplant);
registerType("/obj/item/book/granter/martial", MartialGranter);
registerType("/obj/item/mushpunch", OddMushroom);
