// Martial arts. Ported from datums/martial.dm + datums/martial/*.dm (krav maga, sleeping carp, CQC, boxing,
// wrestling, plasma fist, psychotic brawling, mushroom punch) and the granter scrolls/manuals that teach them.
// The original kept the art on the mind; we keep it on the body, which is close enough until someone gets cloned mid-kata
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import { Stat, Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Projectile } from "./weapons";
import { Implant } from "../items/implants";
import { addVerb } from "../verbs";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { explosion } from "../explosion";
import { Trait } from "../../engine/traits";
import { grantSpell, knowsSpell, spellIds } from "../antag/wizard";

const arts = new WeakMap<Human, MartialArt>();
export const martialArtOf = (h: Human) => arts.get(h) ?? null;
const hit = (D: Human, verb: string, A: Human) => D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${verb} ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${verb} you!</span>`, undefined, D);
const logc = (A: Mob, D: Mob, what: string) => log(LogCategory.Attack, `${A.ckey ?? A.name} ${what} ${D.ckey ?? "npc"}/${D.name}`);
/** Like get_edge_target_turf: a turf far off in a direction, for throwing people at */
function edgeTarget(from: Atom, dx: number, dy: number, dist = 20) {
  const t = from.getTurf();
  if (!t || (!dx && !dy)) return null;
  for (let d = dist; d > 0; d--) {
    const e = world.turfAt(t.x + dx * d, t.y + dy * d, t.z);
    if (e) return e;
  }
  return null;
}
const away = (A: Atom, D: Atom) => [Math.sign(D.x - A.x), Math.sign(D.y - A.y)] as const;
const isParalyzed = (m: Living) => m.paralyzedUntil > Date.now();
const isStunned = (m: Living) => m.stunnedUntil > Date.now();
const DIR_D: Record<number, [number, number]> = { 1: [0, 1], 2: [0, -1], 4: [1, 0], 8: [-1, 0] };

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
  helpLines: string[] = [];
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
  /** Original basic_hit is just the species punch */
  basicHit(A: Human, D: Human) {
    return D.punchedBy(A);
  }
  teach(h: Human, temporary = false): boolean {
    const cur = arts.get(h);
    if (cur) {
      if (temporary) {
        if (!cur.allowTempOverride) return false;
        cur.onRemove(h);
        this.base = cur.base ?? cur;
      } else cur.onRemove(h);
    }
    arts.set(h, this);
    this.onTeach(h);
    return true;
  }
  remove(h: Human) {
    if (arts.get(h) !== this) return;
    this.onRemove(h);
    arts.delete(h);
    if (this.base) {
      const b = this.base;
      this.base = null;
      b.teach(h);
    }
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
  onProjectileHit(_h: Human, _p: Projectile) {
    return false;
  }
}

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
    h.toChat(`<span class='userdanger'>You know the arts of ${this.name}!</span>`);
    h.toChat("<span class='danger'>Place your cursor over a move at the top of the screen to see what it does.</span>");
  }
  override onRemove(h: Human) {
    super.onRemove(h);
    h.toChat(`<span class='userdanger'>You suddenly forget the arts of ${this.name}...</span>`);
  }
  checkStreak(A: Human, D: Human) {
    const s = this.streak;
    if (s !== "neck_chop" && s !== "leg_sweep" && s !== "quick_choke") return false;
    this.streak = "";
    if (s === "leg_sweep") {
      if (D.stat || isParalyzed(D)) return true;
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
      D.applyDamage(5, "brute");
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
    D.applyDamage(dmg, "brute");
    A.doAttackAnimation(D);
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
  override helpLines = [
    "<span class='notice'>Wrist Wrench</span>: Disarm Disarm. Forces opponent to drop item in hand.",
    "<span class='notice'>Back Kick</span>: Harm Grab. Opponent must be facing away. Knocks down.",
    "<span class='notice'>Stomach Knee</span>: Grab Harm. Knocks the wind out of opponent and stuns.",
    "<span class='notice'>Head Kick</span>: Disarm Harm Harm. Decent damage, forces opponent to drop item in hand.",
    "<span class='notice'>Elbow Drop</span>: Harm Disarm Harm Disarm Harm. Opponent must be on the ground. Deals huge damage, instantly kills anyone in critical condition.",
  ];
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
    if (D.stat || isStunned(D) || isParalyzed(D)) return this.basicHit(A, D);
    A.doAttackAnimation(D);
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
    if (D.stat || isParalyzed(D)) return this.basicHit(A, D);
    if (A.dir !== D.dir) {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} tries to kick ${escapeHtml(D.name)} in the back, but misses!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} tries to kick you in the back, but misses!</span>`, undefined, D);
      return this.basicHit(A, D);
    }
    A.doAttackAnimation(D);
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} kicks ${escapeHtml(D.name)} in the back!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} kicks you in the back, making you stumble and fall!</span>`, undefined, D);
    D.step(D.dir);
    D.paralyze(80);
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    logc(A, D, "back-kicked (Sleeping Carp)");
    return true;
  }
  kneeStomach(A: Human, D: Human) {
    if (D.stat || isParalyzed(D)) return this.basicHit(A, D);
    A.doAttackAnimation(D);
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} knees ${escapeHtml(D.name)} in the stomach!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} winds you with a knee in the stomach!</span>`, undefined, D);
    D.audibleMessage(`<b>${escapeHtml(D.name)}</b> gags!`);
    D.losebreath += 3;
    D.stun(40);
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    logc(A, D, "stomach kneed (Sleeping Carp)");
    return true;
  }
  headKick(A: Human, D: Human) {
    if (D.stat || isParalyzed(D)) return this.basicHit(A, D);
    A.doAttackAnimation(D);
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} kicks ${escapeHtml(D.name)} in the head!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} kicks you in the jaw!</span>`, undefined, D);
    D.applyDamage(20, "brute", "head");
    D.dropAllHeld?.();
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    D.stun(80);
    logc(A, D, "head kicked (Sleeping Carp)");
    return true;
  }
  elbowDrop(A: Human, D: Human) {
    if (!D.lying) return this.basicHit(A, D);
    A.doAttackAnimation(D);
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} elbow drops ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} piledrives you with their elbow!</span>`, undefined, D);
    if (D.stat) D.death(); // FINISH HIM!
    D.applyDamage(50, "brute", "chest");
    D.playSound("sound/weapons/punch1.ogg", 75, true, -1);
    logc(A, D, "elbow dropped (Sleeping Carp)");
    return true;
  }
  override grabAct(A: Human, D: Human) {
    this.addToStreak("G", D);
    if (this.checkStreak(A, D)) return true;
    return aggressiveGrab(A, D);
  }
  override harmAct(A: Human, D: Human) {
    this.addToStreak("H", D);
    if (this.checkStreak(A, D)) return true;
    A.doAttackAnimation(D);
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
  override onProjectileHit(A: Human, _p: Projectile) {
    if (A.incapacitated() || A.hasTrait(Trait.Hulk) || !A.loc?.isTurf()) return false;
    A.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} deflects the projectile; they can't be hit with ranged weapons!</span>`, "<span class='userdanger'>You deflect the projectile!</span>");
    A.playSound(pick(["sound/weapons/bulletflyby.ogg", "sound/weapons/bulletflyby2.ogg", "sound/weapons/bulletflyby3.ogg"]), 75, true);
    return true;
  }
}

/** Sleeping carp + cqc grab: instant aggressive grab on a fresh pull */
function aggressiveGrab(A: Human, D: Human) {
  const wasPassive = A.pulling !== D || A.grabState === 0;
  A.startPulling(D, true);
  if (A.pulling !== D) return true;
  if (wasPassive) {
    D.dropAllHeld?.();
    A.grabState = Math.max(A.grabState, 1);
    D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} violently grabs ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} violently grabs you!</span>`, undefined, D);
    logc(A, D, "aggressively grabbed");
  } else A.upgradeGrab(D);
  return true;
}

// ---- CQC ----
export class CQC extends MartialArt {
  name = "CQC";
  id = "cqc";
  override blockChance = 75;
  restraining = false;
  override helpLines = [
    "<span class='notice'>Slam</span>: Grab Harm. Slam opponent into the ground, knocking them down.",
    "<span class='notice'>CQC Kick</span>: Harm Harm. Knocks opponent away. Knocks out stunned or knocked down opponents.",
    "<span class='notice'>Restrain</span>: Grab Grab. Locks opponents into a restraining position, disarm to knock them out with a chokehold.",
    "<span class='notice'>Pressure</span>: Disarm Grab. Decent stamina damage.",
    "<span class='notice'>Consecutive CQC</span>: Disarm Disarm Harm. Mainly offensive move, huge damage and decent stamina damage.",
    "<b><i>In addition, by having your throw mode on when being attacked, you enter an active defense mode where you have a chance to block and sometimes even counter attacks done to you.</i></b>",
  ];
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
    if (!D.stat || !isParalyzed(D)) {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} kicks ${escapeHtml(D.name)} back!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} kicks you back!</span>`, undefined, D);
      A.playSound("sound/weapons/cqchit1.ogg", 50, true, -1);
      const [dx, dy] = DIR_D[A.dir] ?? [0, 0];
      const t = edgeTarget(D, dx, dy);
      if (t) D.throwAt(t, 1, 14, A);
      D.applyDamage(10, "brute");
      logc(A, D, "kicked (CQC)");
    }
    if (isParalyzed(D) && !D.stat) {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} kicks ${escapeHtml(D.name)}'s head, knocking them out!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} kicks your head, knocking you out!</span>`, undefined, D);
      A.playSound("sound/weapons/genhit1.ogg", 50, true, -1);
      D.unconscious(300);
      D.adjustBrainLoss(15);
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
    D.applyDamage(25, "brute");
    logc(A, D, "consecutive CQC'd (CQC)");
  }
  override grabAct(A: Human, D: Human) {
    if (!this.canUse(A)) return false;
    this.addToStreak("G", D);
    if (this.checkStreak(A, D)) return true;
    return aggressiveGrab(A, D);
  }
  override harmAct(A: Human, D: Human) {
    if (!this.canUse(A)) return false;
    this.addToStreak("H", D);
    if (this.checkStreak(A, D)) return true;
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
    if (A.resting && !D.stat && !isParalyzed(D)) {
      D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} leg sweeps ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} leg sweeps you!</span>`, undefined, D);
      A.playSound("sound/effects/hit_kick.ogg", 50, true, -1);
      D.applyDamage(10, "brute");
      D.paralyze(60);
    }
    return true;
  }
  override disarmAct(A: Human, D: Human) {
    if (!this.canUse(A)) return false;
    this.addToStreak("D", D);
    if (this.checkStreak(A, D)) return true;
    if (prob(65)) {
      if (!D.stat || !isParalyzed(D) || !this.restraining) {
        const i = D.getActiveHeld();
        D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} strikes ${escapeHtml(D.name)}'s jaw with their hand!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} strikes your jaw, disorienting you!</span>`, undefined, D);
        D.playSound("sound/weapons/cqchit1.ogg", 50, true, -1);
        if (i && D.dropItem(i)) A.putInHands(i);
        D.jitteriness += 2;
        D.applyDamage(5, "brute");
      }
    } else {
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} fails to disarm ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} fails to disarm you!</span>`, undefined, D);
      D.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
    }
    logc(A, D, "disarmed (CQC)");
    if (this.restraining && A.pulling === D) {
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} puts ${escapeHtml(D.name)} into a chokehold!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} puts you into a chokehold!</span>`, undefined, D);
      D.unconscious(400);
      this.restraining = false;
      A.grabState = Math.max(A.grabState, 2);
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
  override harmAct(A: Human, D: Human) {
    A.doAttackAnimation(D);
    const verb = pick(["left hook", "right hook", "straight punch"]);
    const dmg = rand(5, 8) + A.species.punchDamageLow;
    D.playSound(pick(A.species.attackSounds), 25, true, -1);
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${verb}ed ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${verb}ed you!</span>`, undefined, D);
    D.adjustStaminaLoss(dmg);
    logc(A, D, "punched (boxing)");
    if (D.getStaminaLoss() > 50 && D.stat !== Stat.Dead && prob(D.getStaminaLoss() + rand(-15, 15))) {
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} knocks ${escapeHtml(D.name)} out with a haymaker!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} knocks you out with a haymaker!</span>`, undefined, D);
      D.knockdown(200);
      D.unconscious(100);
      logc(A, D, "knocked out (boxing)");
    }
    return true;
  }
}

// ---- wrestling ----
export class Wrestling extends MartialArt {
  name = "Wrestling";
  id = "wrestling";
  override moves: [string, string, string][] = [
    ["drop", "Drop - Smash down onto an opponent.", "wrassle_drop"],
    ["kick", "Kick - A powerful kick, sends people flying away from you. Also useful for escaping from bad situations.", "wrassle_kick"],
    ["slam", "Slam (Cinch) - Slam a grappled opponent into the floor.", "wrassle_slam"],
    ["throw", "Throw (Cinch) - Spin a cinched opponent around and throw them.", "wrassle_throw"],
    ["strike", "Strike - Hit a neaby opponent with a quick attack.", "wrassle_strike"],
  ];
  override helpLines = [
    "<span class='notice'>Clinch</span>: Grab. Passively gives you a chance to immediately aggressively grab someone. Not always successful.",
    "<span class='notice'>Suplex</span>: Disarm someone you are grabbing. Suplexes your target to the floor. Greatly injures them and leaves both you and your target on the floor.",
    "<span class='notice'>Advanced grab</span>: Grab. Passively causes stamina damage when grabbing someone.",
  ];
  override onTeach(h: Human) {
    super.onTeach(h);
    h.toChat("<span class='userdanger'>SNAP INTO A THIN TIM!</span>");
    h.toChat("<span class='danger'>Place your cursor over a move at the top of the screen to see what it does.</span>");
  }
  override onRemove(h: Human) {
    super.onRemove(h);
    h.toChat("<span class='userdanger'>You no longer feel that the tower of power is too sweet to be sour...</span>");
  }
  checkStreak(A: Human, D: Human) {
    const s = this.streak;
    const fn = ({ drop: this.drop, kick: this.kickMove, slam: this.slam, throw: this.throwMove, strike: this.strike } as Record<string, ((A: Human, D: Human) => void) | undefined>)[s];
    if (!fn) return false;
    this.streak = "";
    fn.call(this, A, D);
    return true;
  }
  slam(A: Human, D: Human) {
    if (A.pulling !== D) return A.toChat(`<span class='warning'>You need to have ${escapeHtml(D.name)} in a cinch!</span>`);
    D.forceMove(A.getTurf());
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} lifts ${escapeHtml(D.name)} up!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} lifts you up!</span>`, undefined, D);
    const fluff = pick(["turbo body-slam", "atomic body-slam"]);
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} ${fluff}s ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${fluff}s you!</span>`, undefined, D);
    A.playSound("swing_hit", 50, true);
    if (!D.stat) {
      D.emote?.("scream");
      D.paralyze(40);
      const r = rand(1, 3);
      if (r === 2) D.adjustBruteLoss(rand(20, 30));
      else if (r === 3) D.exAct(3);
      else D.adjustBruteLoss(rand(10, 20));
    } else D.exAct(3);
    logc(A, D, "body-slammed");
  }
  throwMove(A: Human, D: Human) {
    if (A.pulling !== D) return A.toChat(`<span class='warning'>You need to have ${escapeHtml(D.name)} in a cinch!</span>`);
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} starts spinning around with ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} starts spinning around with you!</span>`, undefined, D);
    A.emote?.("scream");
    A.stopPulling();
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} throws ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} throws you!</span>`, undefined, D);
    A.playSound("sound/weapons/punch1.ogg", 50, true);
    const [dx, dy] = DIR_D[A.dir] ?? away(A, D);
    const t = edgeTarget(A, dx, dy);
    if (t) D.throwAt(t, 10, 4, A);
    D.paralyze(20);
    logc(A, D, "has thrown with wrestling");
  }
  strike(A: Human, D: Human) {
    if (!D.loc?.isTurf()) return;
    A.forceMove(D.getTurf());
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} headbutts ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} headbutts you!</span>`, undefined, D);
    D.adjustBruteLoss(rand(10, 20));
    A.playSound("swing_hit", 50, true);
    D.unconscious(20);
    logc(A, D, "headbutted");
  }
  kickMove(A: Human, D: Human) {
    A.emote?.("scream");
    A.emote?.("flip");
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} roundhouse-kicks ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} roundhouse-kicks you!</span>`, undefined, D);
    A.playSound("swing_hit", 50, true);
    D.adjustBruteLoss(rand(10, 20));
    const [dx, dy] = away(A, D);
    const t = edgeTarget(D, dx, dy, 3);
    if (t) {
      D.paralyze(20);
      D.throwAt(t, 3, 2, A);
    }
    logc(A, D, "roundhouse-kicked");
  }
  drop(A: Human, D: Human) {
    if (!A.loc?.isTurf() || !D.loc?.isTurf()) return A.toChat(`<span class='warning'>You can't drop onto ${escapeHtml(D.name)} from here!</span>`);
    A.forceMove(D.getTurf());
    D.visibleMessage(`<span class='danger'><B>${escapeHtml(A.name)} leg-drops ${escapeHtml(D.name)}!</B></span>`, `<span class='userdanger'>${escapeHtml(A.name)} leg-drops you!</span>`, undefined, D);
    A.playSound("swing_hit", 50, true);
    A.emote?.("scream");
    D.adjustBruteLoss(rand(20, 30));
    D.paralyze(40);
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
  override helpLines = [
    "<span class='notice'>Tornado Sweep</span>: Harm Harm Disarm. Repulses target and everyone back.",
    "<span class='notice'>Throwback</span>: Disarm Harm Disarm. Throws the target and an item at them.",
    "<span class='notice'>The Plasma Fist</span>: Harm Disarm Disarm Disarm Harm. Knocks the brain out of the opponent and gibs their body.",
  ];
  checkStreak(A: Human, D: Human) {
    if (this.streak.includes("HHD")) return (this.streak = ""), this.tornado(A), true;
    if (this.streak.includes("DHD")) return (this.streak = ""), this.throwback(A, D), true;
    if (this.streak.includes("HDDDH")) return (this.streak = ""), this.plasma(A, D), true;
    return false;
  }
  tornado(A: Human) {
    A.say("TORNADO SWEEP!");
    for (const d of [1, 2, 4, 8, 4, 2, 1, 2, 4, 8, 4, 2]) A.dir = d;
    A.playSound("sound/weapons/punch1.ogg", 15, true, -1);
    // Original: a repulse spell around ourselves
    for (const m of world.inRange(A, 1)) if (m instanceof Living && m !== A) {
      const [dx, dy] = away(A, m);
      const t = edgeTarget(m, dx, dy, 5);
      if (t) m.throwAt(t, 5, 2, A);
      m.paralyze(20);
    }
    logc(A, A, "tornado sweeped (Plasma Fist)");
  }
  throwback(A: Human, D: Human) {
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} hits ${escapeHtml(D.name)} with Plasma Punch!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} hits you with Plasma Punch!</span>`, undefined, D);
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    const [dx, dy] = away(A, D);
    const t = edgeTarget(D, dx, dy, 200);
    if (t) D.throwAt(t, 200, 4, A);
    A.say("HYAH!");
    logc(A, D, "threw back (Plasma Fist)");
  }
  plasma(A: Human, D: Human) {
    A.doAttackAnimation(D);
    D.playSound("sound/weapons/punch1.ogg", 50, true, -1);
    A.say("PLASMA FIST!");
    D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} hits ${escapeHtml(D.name)} with THE PLASMA FIST TECHNIQUE!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} hits you with THE PLASMA FIST TECHNIQUE!</span>`, undefined, D);
    logc(A, D, "gibbed (Plasma Fist)");
    D.gib();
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
        D.helpedBy(A);
        verb = "helped";
        break;
      case 2:
        A.emote?.("cry");
        A.stun(20);
        verb = "cried looking at";
        break;
      case 3:
        A.startPulling(D, true);
        if (A.pulling === D) {
          D.dropAllHeld?.();
          if (A.intent === Intent.Grab) {
            A.grabState = Math.max(A.grabState, 1);
            D.visibleMessage(`<span class='warning'>${escapeHtml(A.name)} violently grabs ${escapeHtml(D.name)}!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} violently grabs you!</span>`, undefined, D);
          }
        }
        break;
      case 4: {
        A.doAttackAnimation(D);
        verb = "headbutts";
        hit(D, verb, A);
        D.playSound("sound/weapons/punch1.ogg", 40, true, -1);
        D.applyDamage(rand(5, 10), "brute", "head");
        A.applyDamage(rand(5, 10), "brute", "head");
        if (!D.slots.head?.isType("/obj/item/clothing/head/helmet") && !D.slots.head?.isType("/obj/item/clothing/head/hardhat")) D.adjustBrainLoss(5);
        A.stun(rand(10, 45));
        D.stun(rand(5, 30));
        break;
      }
      case 5:
      case 6: {
        A.doAttackAnimation(D);
        verb = pick(["punches", "kicks", "hits", "slams into"]);
        D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${verb} ${escapeHtml(D.name)} with inhuman strength, sending them flying backwards!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${verb} you with inhuman strength, sending you flying backwards!</span>`, undefined, D);
        D.applyDamage(rand(15, 30), "brute");
        D.playSound("sound/effects/meteorimpact.ogg", 25, true, -1);
        const [dx, dy] = away(A, D);
        const t = edgeTarget(A, dx, dy);
        if (t) D.throwAt(t, 4, 2, A);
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
      A.doAttackAnimation(D);
      const verb = pick(["punches", "smashes", "ruptures", "cracks"]);
      D.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} ${verb} ${escapeHtml(D.name)} with inhuman strength, sending them flying backwards!</span>`, `<span class='userdanger'>${escapeHtml(A.name)} ${verb} you with inhuman strength, sending you flying backwards!</span>`, undefined, D);
      D.applyDamage(rand(15, 30), "brute");
      D.playSound("sound/effects/meteorimpact.ogg", 25, true, -1);
      const [dx, dy] = away(A, D);
      const t = edgeTarget(A, dx, dy);
      if (t) D.throwAt(t, 4, 2, A);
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

/** check_block(): their art and throw mode give them a chance to block a hit */
export function martialBlocks(D: Mob) {
  const def = arts.get(D as Human);
  return !!def && !!def.blockChance && D.throwMode && !D.incapacitated() && def.canUse(D as Human) && prob(def.blockChance);
}

// ---- the hooks ----
world.events.on("martialAttack", (A: Mob, D: Human, intent: Intent, out: { handled: boolean }) => {
  if (!(A instanceof Human)) return;
  // Original check_block: their art + throw mode = a chance to just block the hit
  const def = arts.get(D);
  if (def && def.blockChance && D.throwMode && !D.incapacitated() && def.canUse(D) && prob(def.blockChance)) {
    D.visibleMessage(`<span class='warning'>${escapeHtml(D.name)} blocks ${escapeHtml(A.name)}'s attack!</span>`, `<span class='userdanger'>You block ${escapeHtml(A.name)}'s attack!</span>`, undefined, D);
    out.handled = true;
    return;
  }
  const art = arts.get(A);
  if (!art) return;
  const done = intent === Intent.Harm ? art.harmAct(A, D) : intent === Intent.Disarm ? art.disarmAct(A, D) : intent === Intent.Grab ? art.grabAct(A, D) : false;
  if (done) {
    out.handled = true;
    A.changeNextMove(8);
  }
});
world.events.on("mobProjectileHit", (h: Living, p: Projectile, out: { deflect: boolean }) => {
  if (!(h instanceof Human)) return;
  const art = arts.get(h);
  if (art && art.onProjectileHit(h, p)) out.deflect = true;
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

// Help verbs ("Recall Teachings")
addVerb({
  name: "martialhelp",
  label: "Recall Teachings",
  category: "IC",
  available: (p) => p.mob instanceof Human && !!arts.get(p.mob)?.helpLines.length,
  run: (p) => {
    const h = p.mob as Human;
    const art = arts.get(h);
    if (!art) return;
    h.toChat(`<b><i>You retreat inward and recall the teachings of ${escapeHtml(art.name)}...</i></b>`);
    for (const l of art.helpLines) h.toChat(l);
  },
});

// ---- implants ----
export class KravMagaImplant extends Implant {
  override type = "/obj/item/implant/krav_maga";
  override activated = true;
  style = new KravMaga();
  override activate() {
    const h = this.imp;
    if (!h || h.stat === Stat.Dead) return;
    if (arts.get(h) === this.style) this.style.remove(h);
    else this.style.teach(h, true);
  }
  override onRemove(h: Human) {
    this.style.remove(h);
  }
}
/** Original implant/spell: a spell in a chip. Admins pick the spell (spellId); robeless by default */
export class SpellImplant extends Implant {
  override type = "/obj/item/implant/spell";
  spellId = "";
  autorobeless = true;
  override onImplant(h: Human) {
    if (!this.spellId) this.spellId = pick(spellIds());
    grantSpell(h, this.spellId, this.autorobeless);
  }
}

// ---- granters: scrolls and manuals (original items/granters.dm) ----
export class Granter extends Item {
  override type = "/obj/item/book/granter";
  oneuse = true;
  used = false;
  reading = false;
  remarks: string[] = [];
  pagesToMastery = 3;
  /** what you learn */
  learnId(): string {
    return "";
  }
  label() {
    return this.name;
  }
  alreadyKnown(_h: Human) {
    return false;
  }
  learn(_h: Human) {}
  recoil(h: Human) {
    h.toChat(`<span class='warning'>${escapeHtml(this.name)} has been used already.</span>`);
  }
  override async attackSelf(user: Mob) {
    if (!(user instanceof Human) || this.reading) return;
    if (this.used && this.oneuse) return this.recoil(user);
    if (this.alreadyKnown(user)) return;
    this.reading = true;
    user.toChat(`<span class='notice'>You start reading about ${escapeHtml(this.label())}...</span>`);
    for (let i = 0; i < this.pagesToMastery; i++) {
      if (!(await user.doAfter(50, this))) {
        this.reading = false;
        return;
      }
      if (this.remarks.length) user.toChat(`<span class='notice'>${escapeHtml(pick(this.remarks))}</span>`);
    }
    this.reading = false;
    this.learn(user);
    if (this.oneuse) this.used = true;
    this.onLearned(user);
    log(LogCategory.Attack, `${user.ckey} learned ${this.label()} from ${this.name}`);
  }
  onLearned(_h: Human) {}
}

const MARTIAL_BOOKS: Record<string, { id: string; label: string; greet: string; remarks: string[] }> = {
  "/obj/item/book/granter/martial/cqc": { id: "cqc", label: "close quarters combat", greet: "<span class='boldannounce'>You've mastered the basics of CQC.</span>", remarks: ["Kick... Slam...", "Lock... Kick...", "Strike their abdomen, neck and back for critical damage...", "Slam... Lock...", "I could probably combine this with some other martial arts!", "Words that kill...", "The last and final moment is yours..."] },
  "/obj/item/book/granter/martial/carp": { id: "sleeping_carp", label: "sleeping carp", greet: "<span class='sciradio'>You have learned the ancient martial art of the Sleeping Carp! Your hand-to-hand combat has become much more effective, and you are now able to deflect any projectiles directed toward you. You can learn more about your newfound art by using the Recall Teachings verb.</span>", remarks: ["I must prove myself worthy to the masters of the sleeping carp...", "Stance means everything...", "Focus... And you'll be able to incapacitate any foe in seconds...", "I must pierce armor for maximum damage...", "I don't think this would combine with other martial arts...", "Grab them first so they don't retaliate...", "I must prove myself worthy of this power..."] },
  "/obj/item/book/granter/martial/plasma_fist": { id: "plasma_fist", label: "plasma fist", greet: "<span class='boldannounce'>You have learned the ancient martial art of Plasma Fist. Your combos are extremely hard to pull off, but include some of the most deadly moves ever seen including the plasma fist, which when pulled off will make someone violently explode.</span>", remarks: ["Balance...", "Power...", "Control...", "Mastery...", "Vigilance...", "Skill..."] },
};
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
  override label() {
    return this.def()?.label ?? "bug jitsu";
  }
  override alreadyKnown(h: Human) {
    const d = this.def();
    if (!d) return true;
    if (arts.get(h)?.id === d.id) return h.toChat(`<span class='warning'>You already know ${escapeHtml(d.label)}!</span>`), true;
    return false;
  }
  override learn(h: Human) {
    const d = this.def();
    if (!d) return;
    h.toChat(d.greet);
    newArt(d.id)?.teach(h);
  }
  override onLearned(h: Human) {
    if (!this.oneuse) return;
    if (this.isType("/obj/item/book/granter/martial/cqc")) h.toChat(`<span class='warning'>${escapeHtml(this.name)} beeps ominously...</span>`);
    else {
      this.name = "empty scroll";
      this.desc = "It's completely blank.";
      this.iconState = "blankscroll";
    }
  }
  override recoil(h: Human) {
    if (!this.isType("/obj/item/book/granter/martial/cqc")) return super.recoil(h);
    h.toChat(`<span class='warning'>${escapeHtml(this.name)} explodes!</span>`);
    this.playSound("sound/effects/explosion1.ogg", 40, true);
    h.eyeBlurry += 5;
    h.adjustBruteLoss(6);
    h.adjustFireLoss(6);
    this.qdel();
  }
}

/** Original granter/spell: we can teach the spells our wizards have (the rest of the original shelf turns up as random) */
const SPELL_BOOKS: Record<string, string> = {
  "/obj/item/book/granter/spell/fireball": "fireball",
  "/obj/item/book/granter/spell/smoke": "smoke",
  "/obj/item/book/granter/spell/knock": "knock",
  "/obj/item/book/granter/spell/mimery_blockade": "",
};
export class SpellGranter extends Granter {
  override type = "/obj/item/book/granter/spell";
  spellId = "";
  override initialize() {
    super.initialize();
    const k = Object.keys(SPELL_BOOKS).find((p) => this.isType(p));
    this.spellId = (k && SPELL_BOOKS[k]) || pick(spellIds());
  }
  override label() {
    return this.spellId;
  }
  override alreadyKnown(h: Human) {
    if (knowsSpell(h, this.spellId)) return h.toChat(`<span class='notice'>You're already far more versed in this spell than this flimsy how-to book can provide.</span>`), true;
    return false;
  }
  override learn(h: Human) {
    h.toChat(`<span class='notice'>You feel like you've experienced enough to cast ${escapeHtml(this.spellId)}!</span>`);
    grantSpell(h, this.spellId);
  }
  override recoil(h: Human) {
    // Each book bites back in its own way. Fireball's is the memorable one
    if (this.spellId === "fireball") {
      h.toChat("<span class='danger'>You feel the book get unbearably hot!</span>");
      const t = h.getTurf();
      this.qdel();
      if (t) explosion(t, 1, 0, 2, 3, false);
      return;
    }
    h.toChat(`<span class='warning'>The book disappears in a puff of smoke!</span>`);
    h.eyeBlind = Math.max(h.eyeBlind, 5);
    this.qdel();
  }
}

/** Original mushpunch: eat the odd mushroom, learn to punch like a mushroom */
export class OddMushroom extends Item {
  override type = "/obj/item/mushpunch";
  override attackSelf(user: Mob) {
    if (!(user instanceof Human)) return;
    user.toChat("<span class='spider'>You devour the odd mushroom, and a confluence of skill and power from the mushroom enhances your punches! You do need a short moment to charge these powerful punches.</span>");
    new MushPunch().teach(user);
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} devours ${escapeHtml(this.name)}.</span>`);
    this.qdel();
  }
}

// The cook gets Close Quarters Cooking, the original "justacook"
world.events.on("jobEquipped", (h: Human, job: string) => {
  if (job === "Cook") newArt("under_siege")?.teach(h);
});

registerType("/obj/item/implant/krav_maga", KravMagaImplant);
registerType("/obj/item/implant/spell", SpellImplant);
registerType("/obj/item/book/granter", Granter);
registerType("/obj/item/book/granter/martial", MartialGranter);
registerType("/obj/item/book/granter/spell", SpellGranter);
registerType("/obj/item/mushpunch", OddMushroom);
