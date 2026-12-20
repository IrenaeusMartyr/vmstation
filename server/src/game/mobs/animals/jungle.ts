// The jungle mobs (simple_animal/hostile/jungle/): the mega arachnid ambushing the crippled and snaring them with flesh,
// the leaper hopping about to spit venom bubbles and belly flopping onto the stunned, the mook warming up to slash or
// leap with its hatchet, and the seedling rooted in place firing volleys of solar energy or charging a solar beam at
// anyone far enough away, which hurting it interrupts
import { BulletAct } from "../../../engine/atom";
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Stat } from "../../../engine/mob";
import { PASSMOB, type Movable, type ThrownThing } from "../../../engine/movable";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { Obj } from "../../../engine/obj";
import { ALL_DIRS, CARDINALS, dirTo } from "@vmstation/shared";
import { HostileAnimal, SimpleAnimal, AIStatus } from "../simple";
import { Living, type ScreenObj } from "../living";
import { Carbon } from "../human";
import { Projectile } from "../../combat/weapons";
import { TempVisual } from "../../effects/effects";
import { Structure } from "../../objects/structures";
import { ToxinReagent } from "../../reagents/toxin_reagents";
import { registerReagent, type ReagentMob } from "../../reagents/reagent";
import { applyStatus, defineStatus, removeStatus, statusEffects } from "../../status_effects";
import { getAngle, pick, prob, rand } from "../../util";

const JUNGLE = "/mob/living/simple_animal/hostile/jungle";
const LEAPER = `${JUNGLE}/leaper`;
const MOOK = `${JUNGLE}/mook`;
const LEAPER_VENOM = "/datum/reagent/toxin/leaper_venom";
const SNAP_SOUND = "sound/effects/snap.ogg";
const METEOR_IMPACT_SOUND = "sound/effects/meteorimpact.ogg";

/** chebyshev distance, get_dist() */
function getDist(a: Atom, b: Atom): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** The living in orange(1): around a turf and on it, but not the turf itself */
function orangeLiving(center: Turf): Living[] {
  const out: Living[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const T = world.turfAt(center.x + dx, center.y + dy, center.z);
      if (T) for (const c of T.contents) if (c instanceof Living) out.push(c);
    }
  }
  return out;
}

/** get_edge_target_turf(): the turf at the edge of the level in a direction */
function edgeTargetTurf(A: Atom, direction: number): Turf | null {
  const T = A.getTurf();
  const L = T ? world.level(T.z) : null;
  if (!T || !L) return null;
  const x = direction & 4 ? L.width : direction & 8 ? 1 : T.x;
  const y = direction & 1 ? L.height : direction & 2 ? 1 : T.y;
  return world.turfAt(x, y, T.z);
}

/** /mob/living/simple_animal/hostile/jungle: the shared jungle stats come from the typetree */
export class JungleMob extends HostileAnimal {
  override type = JUNGLE;
}

// ---- the mega arachnid ----
/**
 * Large and powerful, but timid. It won't engage anything above 50 health, or anything without legcuffs.
 * It can fire fleshy snares that legcuff anyone that it hits, making them look especially tasty to the arachnid.
 */
export class MegaArachnid extends JungleMob {
  override type = `${JUNGLE}/mega_arachnid`;

  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed) return;
    const C = this.target;
    if (C && this.rangedCooldown > world.time && C instanceof Carbon && !C.legcuffed && C.health < 50) {
      this.retreatDistance = 9;
      this.minimumDistance = 9;
      this.alpha = 125;
      return;
    }
    this.retreatDistance = 0;
    this.minimumDistance = 0;
    this.alpha = 255;
  }

  override aggro() {
    super.aggro();
    this.alpha = 255;
  }

  override loseAggro() {
    super.loseAggro();
    this.alpha = 50;
  }
}

/** /obj/item/projectile/mega_arachnid: the flesh snare, leaving fleshy restraints where it hits a carbon */
export class MegaArachnidSnare extends Projectile {
  override type = "/obj/item/projectile/mega_arachnid";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target instanceof Carbon && blocked < 100) {
      // The restraints are never armed, so crossing them does nothing (as in the original)
      const B = world.spawn<Obj>("/obj/item/restraints/legcuffs/beartrap/mega_arachnid", target.getTurf());
      B.crossed(target, null);
    }
    super.onHit(target, blocked);
    return false;
  }
}

// ---- the leaper ----
/** PLAYER_HOP_DELAY */
const PLAYER_HOP_DELAY = 2500;

/**
 * Huge, carnivorous toads that spit an immobilizing toxin at its victims before leaping onto them.
 * It has no melee attack, and its damage comes from the toxin in its bubbles and its crushing leap.
 * Its eyes will turn red to signal an imminent attack!
 */
export class Leaper extends JungleMob {
  override type = LEAPER;
  hopping = false;
  /** Strictly for player controlled leapers */
  hopCooldown = 0;
  /** Stopping AI leapers from firing whenever they want, and only doing it after a hop has finished instead */
  projectileReady = false;
  /** verbs -= /mob/living/verb/pulled */
  override hasPullVerb = false;

  /** CtrlClickOn(): a player's leaper hops at what they click, or belly flops onto the helpless */
  override ctrlClickOn(A: Atom) {
    this.faceAtom(A);
    this.target = A;
    if (!this.loc?.isTurf()) return;
    if (this.nextMove > world.time) return;
    if (this.hopping) return;
    if (A instanceof Living && A.incapacitated()) {
      this.bellyFlop();
      return;
    }
    if (this.hopCooldown <= world.time) this.hop(true);
  }

  /** AttackingTarget(): no melee attack on the living */
  override attackTarget(t: Atom): boolean {
    if (t instanceof Living) return false;
    return super.attackTarget(t);
  }

  override handleAutomatedAction(): unknown {
    if (this.hopping || this.projectileReady) return undefined;
    const r = super.handleAutomatedAction();
    const T = this.target;
    if (T) {
      if (T instanceof Living && T.incapacitated()) {
        this.bellyFlop();
        return undefined;
      }
      if (!this.hopping) this.hop();
    }
    return r;
  }

  override life(seconds: number) {
    super.life(seconds);
    if (!this.destroyed) this.updateIcons();
  }

  /** adjustHealth(): keeps em on their toes instead of a constant rotation */
  override adjustHealth(amount: number, update = true, forced = false): number {
    if (prob(33) && !this.userkey) this.rangedCooldown = 0;
    return super.adjustHealth(amount, update, forced);
  }

  /** OpenFire(): an AI leaper only fires with a hop's projectile readied; a player's never at the helpless */
  override openFire(theTarget: Atom) {
    if (this.target) this.faceAtom(this.target);
    if (this.rangedCooldown > world.time) return;
    if (this.userkey) {
      if (this.hopping) return;
      // No stunlocking. Hop on them after you stun them, you donk.
      if (this.target instanceof Living && this.target.incapacitated()) return;
    }
    if (this.aiStatus === AIStatus.On && !this.projectileReady && !this.userkey) return;
    super.openFire(theTarget);
    this.projectileReady = false;
    this.updateIcons();
  }

  /** Hop(): a leap to somewhere near the target (onto it, for a player) */
  hop(playerHop = false) {
    const T = this.target;
    if (!T || this.z !== T.z) return;
    this.hopping = true;
    this.density = false;
    this.passFlags |= PASSMOB;
    this.notransform = true;
    let newTurf: Turf | null = world.turfAt(T.x + rand(-3, 3), T.y + rand(-3, 3), T.z);
    if (playerHop) {
      newTurf = T.getTurf();
      this.hopCooldown = world.time + PLAYER_HOP_DELAY;
    }
    if (this.aiStatus === AIStatus.On && this.rangedCooldown <= world.time) {
      this.projectileReady = true;
      this.updateIcons();
    }
    this.throwAt(newTurf, Math.max(3, newTurf ? getDist(this, newTurf) : 0), 1, this, false, false, () => this.finishHop());
  }

  /** FinishHop(): landed, and an AI leaper spits half a second later */
  finishHop() {
    this.density = true;
    this.notransform = false;
    this.passFlags &= ~PASSMOB;
    this.hopping = false;
    this.playSound(METEOR_IMPACT_SOUND, 100, true);
    const T = this.target;
    if (T && this.aiStatus === AIStatus.On && this.projectileReady && !this.userkey) {
      this.faceAtom(T);
      this.addTimer(() => this.openFire(T), 500);
    }
  }

  /** BellyFlop(): a lily pad warns where it'll land three seconds later */
  bellyFlop() {
    const newTurf = this.target?.getTurf() ?? null;
    this.hopping = true;
    this.notransform = true;
    world.spawn("/obj/effect/temp_visual/leaper_crush", newTurf);
    this.addTimer(() => this.bellyFlopHop(newTurf), 3000);
  }

  /** BellyFlopHop() */
  bellyFlopHop(T: Turf | null) {
    this.density = false;
    this.throwAt(T, T ? getDist(this, T) : 0, 1, this, false, false, () => this.crush());
  }

  /** Crush(): everyone around it hurt and thrown clear */
  crush() {
    this.hopping = false;
    this.density = true;
    this.notransform = false;
    this.playSound(METEOR_IMPACT_SOUND, 200, true);
    const here = this.getTurf();
    if (here) {
      for (const L of orangeLiving(here)) {
        L.adjustBruteLoss(35);
        // Some mobs are deleted on death
        if (L.destroyed) continue;
        let throwDir = dirTo(this.x, this.y, L.x, L.y);
        if (L.loc === this.loc) throwDir = pick(ALL_DIRS);
        L.throwAt(edgeTargetTurf(this, throwDir), 3, 1);
        this.visibleMessage(`<span class='warning'>${escapeHtml(L.name)} is thrown clear of ${escapeHtml(this.name)}!</span>`);
      }
    }
    // Lessens ability to chain stun as a player
    if (this.userkey) {
      this.rangedCooldown = this.rangedCooldownTime + world.time;
      this.updateIcons();
    }
  }

  /** Goto(): it only ever hops */
  override goto(_target: Atom, _delay: number, _minimumDistance: number) {}

  /** throw_impact(): nothing happens when it lands on something */
  override throwImpact(_hitAtom: Atom, _TT: ThrownThing | null): boolean {
    return false;
  }

  /** update_icons(): red eyes when it's about to spit */
  updateIcons() {
    if (this.stat) {
      this.iconState = "leaper_dead";
      return;
    }
    if (this.rangedCooldown <= world.time && ((this.aiStatus === AIStatus.On && this.projectileReady) || this.userkey)) {
      this.iconState = "leaper_alert";
      return;
    }
    this.iconState = "leaper";
  }
}

/** leaper venom into a carbon, or 25 damage to a simple animal */
function leaperVenom(L: Living) {
  if (L instanceof Carbon) {
    L.reagents?.add(LEAPER_VENOM, 5);
    return true;
  }
  if (L instanceof SimpleAnimal) L.adjustHealth(25);
  return false;
}

/** /obj/item/projectile/leaper: the venom bubble, leaving a floating bubble where it runs out */
export class LeaperBubbleShot extends Projectile {
  override type = "/obj/item/projectile/leaper";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    if (target instanceof Living) leaperVenom(target);
    return false;
  }
  override onRange() {
    const T = this.getTurf();
    super.onRange();
    world.spawn("/obj/structure/leaper_bubble", T);
  }
}

/** /obj/effect/temp_visual/leaper_projectile_impact: the bubble popping, leaving sludge */
export class LeaperProjectileImpact extends TempVisual {
  override type = "/obj/effect/temp_visual/leaper_projectile_impact";
  override initialize() {
    super.initialize();
    world.spawn("/obj/effect/decal/cleanable/leaper_sludge", this.getTurf());
  }
}

/** /obj/structure/leaper_bubble: a floating bubble of venom that pops on whoever walks into it, or after ten seconds */
export class LeaperBubble extends Structure {
  override type = "/obj/structure/leaper_bubble";
  override initialize() {
    super.initialize();
    this.float(true);
    this.addTimer(() => this.destroyed || this.qdel(), 10000);
  }
  override destroy() {
    world.spawn("/obj/effect/temp_visual/leaper_projectile_impact", this.getTurf());
    this.playSound(SNAP_SOUND, 50, true, -1);
    super.destroy();
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    if (AM instanceof Living && !AM.isType(LEAPER)) {
      this.playSound(SNAP_SOUND, 50, true, -1);
      AM.paralyze(5000);
      leaperVenom(AM);
      this.qdel();
    }
    super.crossed(AM, oldLoc);
  }
}

/** /datum/reagent/toxin/leaper_venom: harmless in small doses, toxic past ten units */
class LeaperVenomReagent extends ToxinReagent {
  override type = LEAPER_VENOM;
  override name = "Leaper venom";
  override description = "A toxin spat out by leapers that, while harmless in small doses, quickly creates a toxic reaction if too much is in the body.";
  override color = "#801E28";
  override toxpwr = 0;
  override tasteDescription = "french cuisine";
  override tasteMult = 1.3;
  override onMobLife(M: ReagentMob): void {
    if (this.volume >= 10) (M as unknown as Living).adjustToxLoss(5, false);
    super.onMobLife(M);
  }
}
registerReagent(LeaperVenomReagent);

// ---- the mook ----
const enum MookAttack {
  Neutral = 0,
  Warmup = 1,
  Active = 2,
  Recovery = 3,
}
/** ATTACK_INTERMISSION_TIME */
const ATTACK_INTERMISSION_TIME = 500;

/** Fragile but highly aggressive wanderers that pose a large threat in numbers. They leap at their target from afar with their hatchets */
export class Mook extends JungleMob {
  override type = MOOK;
  attackState = MookAttack.Neutral;
  struckTargetLeap = false;

  /** CanPass(): a leaping mook flies over the others */
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    if (mover instanceof Mook && mover.attackState === MookAttack.Active && mover.throwing) return true;
    return super.canPass(mover, target, from);
  }

  // Can you guess the twist
  override death(gibbed = false) {
    this.desc = "A deceased primitive. Upon closer inspection, it was suffering from severe cellular degeneration and its garments are machine made...";
    super.death(gibbed);
  }

  /** AttackingTarget(): the living get a warmed-up attack, a slash combo for the helpless */
  override attackTarget(t: Atom): boolean {
    if (t instanceof Living) {
      if (this.rangedCooldown <= world.time && this.attackState === MookAttack.Neutral) {
        if (t.incapacitated()) {
          this.warmupAttack(true);
          return false;
        }
        this.warmupAttack();
      }
      return false;
    }
    return super.attackTarget(t);
  }

  override goto(target: Atom, delay: number, minimumDistance: number) {
    if (this.attackState !== MookAttack.Neutral) return;
    super.goto(target, delay, minimumDistance);
  }

  /** Move(): rooted while winding up and recovering */
  override step(dir: number, ignoreAnchored = false): boolean {
    if (this.attackState === MookAttack.Warmup || this.attackState === MookAttack.Recovery) return false;
    return super.step(dir, ignoreAnchored);
  }

  /** WarmupAttack(): a slash combo up close (half the time), otherwise a leap */
  warmupAttack(forcedSlashCombo = false) {
    const T = this.target;
    if (this.attackState === MookAttack.Neutral && T) {
      this.attackState = MookAttack.Warmup;
      this.walk(0);
      this.updateIcons();
      if ((prob(50) && getDist(this, T) <= 3) || forcedSlashCombo) {
        this.addTimer(() => this.slashCombo(), ATTACK_INTERMISSION_TIME);
        return;
      }
      this.addTimer(() => this.leapAttack(), ATTACK_INTERMISSION_TIME + rand(0, 3) * 100);
      return;
    }
    this.attackState = MookAttack.Recovery;
    this.resetNeutral();
  }

  /** SlashCombo(): three swings */
  slashCombo() {
    if (this.attackState !== MookAttack.Warmup || this.stat) return;
    this.attackState = MookAttack.Active;
    this.updateIcons();
    this.slashAttack();
    this.addTimer(() => this.slashAttack(), 300);
    this.addTimer(() => this.slashAttack(), 600);
    this.addTimer(() => this.attackRecovery(), 900);
  }

  /** SlashAttack(): a step closer and a swing, through the air if they're not there */
  slashAttack() {
    const T = this.target;
    if (!T || this.stat || this.attackState !== MookAttack.Active) return;
    this.meleeDamageLower = 15;
    this.meleeDamageUpper = 15;
    const mobDirection = dirTo(this.x, this.y, T.x, T.y);
    if (getDist(this, T) > 1) this.step(mobDirection);
    const from = this.from;
    if (from && from.loc?.isTurf() && T.adjacent(from) && T instanceof Living) {
      T.attackAnimal(this);
      return;
    }
    world.spawn("/obj/effect/temp_visual/kinetic_blast", this.getTurf()?.getStep(mobDirection) ?? null);
    this.playSound("sound/weapons/slashmiss.ogg", 50, true);
  }

  /** LeapAttack(): a yell and a leap at the target */
  leapAttack() {
    const T = this.target;
    if (T && !this.stat && this.attackState === MookAttack.Warmup) {
      this.attackState = MookAttack.Active;
      this.density = false;
      this.meleeDamageLower = 30;
      this.meleeDamageUpper = 30;
      this.updateIcons();
      world.spawn("/obj/effect/temp_visual/mook_dust", this.getTurf());
      this.playSound("sound/weapons/thudswoosh.ogg", 25, true);
      this.playSound("sound/voice/mook_leap_yell.ogg", 100, true);
      this.throwAt(T.getTurf(), 7, 1, this, false, false, () => this.attackRecovery());
      return;
    }
    this.attackState = MookAttack.Recovery;
    this.resetNeutral();
  }

  /** AttackRecovery(): back on its feet, going again sometimes (at once on the helpless) */
  attackRecovery() {
    if (this.attackState !== MookAttack.Active || this.stat) return;
    this.attackState = MookAttack.Recovery;
    this.density = true;
    if (this.target) this.faceAtom(this.target);
    if (!this.struckTargetLeap) this.updateIcons();
    this.struckTargetLeap = false;
    if (prob(40)) {
      this.attackState = MookAttack.Neutral;
      const T = this.target;
      if (T instanceof Living && T.incapacitated() && T.stat !== Stat.Dead) {
        this.addTimer(() => this.warmupAttack(true), ATTACK_INTERMISSION_TIME);
        return;
      }
      this.addTimer(() => this.warmupAttack(), ATTACK_INTERMISSION_TIME);
      return;
    }
    this.addTimer(() => this.resetNeutral(), ATTACK_INTERMISSION_TIME);
  }

  /** ResetNeutral(): ready again after a ranged cooldown, and after the target */
  resetNeutral() {
    if (this.attackState !== MookAttack.Recovery) return;
    this.attackState = MookAttack.Neutral;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    this.updateIcons();
    if (this.target && !this.stat) {
      this.updateIcons();
      this.goto(this.target, this.moveToDelay, this.minimumDistance);
    }
  }

  /** throw_impact(): the leap lands on the target, or on whoever is lying under it; landing on another mook it moves off */
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const r = super.throwImpact(hitAtom, TT);
    if (hitAtom instanceof Living && this.attackState === MookAttack.Active && this.canAttack(hitAtom)) {
      hitAtom.attackAnimal(this);
      this.struckTargetLeap = true;
      this.density = true;
      this.updateIcons();
    }
    let mookUnderUs = false;
    for (const A of [...(this.getTurf()?.contents ?? [])]) {
      if (this.struckTargetLeap && mookUnderUs) break;
      if (A === this || !(A instanceof Living)) continue;
      // Check if some joker is attempting to use rest to evade us
      if (!this.struckTargetLeap && this.canAttack(A)) {
        this.struckTargetLeap = true;
        A.attackAnimal(this);
        this.density = true;
        this.updateIcons();
        continue;
      }
      // If we land on the same tile as another mook, spread out so we don't stack our sprite on the same tile
      if (A instanceof Mook && !mookUnderUs && !A.stat) {
        mookUnderUs = true;
        this.step(pick(CARDINALS));
        continue;
      }
    }
    return r;
  }

  override handleAutomatedAction(): unknown {
    if (this.attackState) return undefined;
    return super.handleAutomatedAction();
  }

  /** OpenFire(): a warmed-up attack from range, never at the helpless */
  override openFire(_theTarget: Atom) {
    if (this.target instanceof Living && this.target.incapacitated()) return;
    this.warmupAttack();
  }

  /** update_icons() */
  updateIcons() {
    if (this.stat) return;
    switch (this.attackState) {
      case MookAttack.Neutral:
      case MookAttack.Recovery:
        this.iconState = "mook";
        break;
      case MookAttack.Warmup:
        this.iconState = "mook_warmup";
        break;
      case MookAttack.Active:
        this.iconState = !this.density ? "mook_leap" : this.struckTargetLeap ? "mook_strike" : "mook_slash_combo";
        break;
    }
  }
}

// ---- the seedling ----
const enum SeedlingState {
  Neutral = 0,
  Warmup = 1,
  Active = 2,
  Recovery = 3,
}
const SEEDLING_BEAM_INDICATOR = "seedling beam indicator";
const SEEDLING_SHOT = "/obj/item/projectile/seedling";

/**
 * A plant rooted in the ground that forfeits its melee attack in favor of ranged barrages. It fires flurries of solar
 * energy, and occasionally charges up a powerful blast that makes it vulnerable to attack.
 */
export class Seedling extends JungleMob {
  override type = `${JUNGLE}/seedling`;
  combatantState = SeedlingState.Neutral;
  beamDebuffTarget: Living | null = null;
  solarBeamIdentifier = 0;

  override goto(target: Atom, delay: number, minimumDistance: number) {
    if (this.combatantState !== SeedlingState.Neutral) return;
    super.goto(target, delay, minimumDistance);
  }

  /** AttackingTarget(): the living are shot at, even up close */
  override attackTarget(t: Atom): boolean {
    if (t instanceof Living) {
      if (this.rangedCooldown <= world.time && this.combatantState === SeedlingState.Neutral) this.openFire(t);
      return false;
    }
    return super.attackTarget(t);
  }

  override openFire(_theTarget: Atom) {
    this.warmupAttack();
  }

  /** WarmupAttack(): a solar beam at the far away (always offscreen, 40% from four tiles), otherwise a volley */
  warmupAttack() {
    if (this.combatantState !== SeedlingState.Neutral) return;
    this.combatantState = SeedlingState.Warmup;
    this.walk(0);
    this.updateIcons();
    const T = this.target;
    if (T instanceof Living) {
      // Offscreen check
      if (getDist(this, T) > 7) {
        this.solarBeamStartup(T);
        return;
      }
      if (getDist(this, T) >= 4 && prob(40)) {
        this.solarBeamStartup(T);
        return;
      }
    }
    this.addTimer(() => this.volley(), 500);
  }

  /** SolarBeamStartup(): it's more like requiem than final spark */
  solarBeamStartup(livingTarget: Living) {
    if (this.combatantState !== SeedlingState.Warmup || !this.target) return;
    this.combatantState = SeedlingState.Active;
    applyStatus(livingTarget, SEEDLING_BEAM_INDICATOR, this);
    this.beamDebuffTarget = livingTarget;
    this.playSound("sound/effects/seedling_chargeup.ogg", 100, false);
    if (getDist(this, livingTarget) > 7) livingTarget.playSound("sound/effects/seedling_chargeup.ogg", 100, false);
    const id = (this.solarBeamIdentifier = world.time);
    this.addTimer(() => this.beamu(livingTarget, id), 3500);
  }

  /** Beamu(): the beam comes down on them from the sky, if it wasn't interrupted */
  beamu(livingTarget: Living, beamId = 0) {
    if (this.combatantState === SeedlingState.Active && !livingTarget.destroyed && beamId === this.solarBeamIdentifier && livingTarget.z === this.z) {
      this.updateIcons();
      const S = world.spawn<TempVisual>("/obj/effect/temp_visual/solarbeam_killsat", this.getTurf());
      // matrix().Scale(1, 32), Translate(0, 520): a column of light reaching up off the screen
      S.scaleY = 32;
      S.pixelY = 24;
      const K = world.spawn<TempVisual>("/obj/effect/temp_visual/solarbeam_killsat", livingTarget.getTurf());
      K.scaleY = 32;
      K.pixelY = 16;
      livingTarget.adjustFireLoss(30);
      // Just here for the showmanship
      livingTarget.adjustFireStacks(0.2);
      livingTarget.igniteMob();
      livingTarget.playSound("sound/weapons/sear.ogg", 50, true);
      this.addTimer(() => this.attackRecovery(), 500);
      return;
    }
    this.attackRecovery();
  }

  /** Volley(): thirteen shots of solar energy, one every 100 ms */
  volley() {
    if (this.combatantState !== SeedlingState.Warmup || !this.target) return;
    this.combatantState = SeedlingState.Active;
    this.updateIcons();
    for (let i = 1; i <= 13; i++) this.addTimer(() => this.inaccurateShot(), i * 100);
    this.addTimer(() => this.attackRecovery(), 1400);
  }

  /** InaccurateShot(): up to ten degrees off, unless they're close enough to aim straight at so as not to miss point blank */
  inaccurateShot() {
    const T = this.target;
    if (!T || T.destroyed || this.combatantState !== SeedlingState.Active || this.stat) return;
    if (getDist(this, T) <= 3) {
      this.shoot(T);
      return;
    }
    const ourTurf = this.getTurf();
    if (!ourTurf) return;
    const readiedShot = world.spawn<Projectile>(SEEDLING_SHOT, ourTurf);
    readiedShot.preparePixelProjectile(T, this, null, rand(-10, 10));
    readiedShot.fire();
    if (this.projectilesound) this.playSound(this.projectilesound, 100, true);
  }

  /** AttackRecovery(): a second to recover before it moves again */
  attackRecovery() {
    if (this.combatantState !== SeedlingState.Active) return;
    this.combatantState = SeedlingState.Recovery;
    this.updateIcons();
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    if (this.target) this.faceAtom(this.target);
    this.addTimer(() => this.resetNeutral(), 1000);
  }

  /** ResetNeutral() */
  resetNeutral() {
    this.combatantState = SeedlingState.Neutral;
    if (this.target && !this.stat) {
      this.updateIcons();
      this.goto(this.target, this.moveToDelay, this.minimumDistance);
    }
  }

  /** adjustHealth(): hurting it while it charges a beam interrupts it */
  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (this.combatantState === SeedlingState.Active && this.beamDebuffTarget) {
      removeStatus(this.beamDebuffTarget, SEEDLING_BEAM_INDICATOR);
      this.beamDebuffTarget = null;
      this.solarBeamIdentifier = 0;
      this.attackRecovery();
    }
    return r;
  }

  /** update_icons() */
  updateIcons() {
    if (this.stat) return;
    switch (this.combatantState) {
      case SeedlingState.Neutral:
      case SeedlingState.Recovery:
        this.iconState = "seedling";
        break;
      case SeedlingState.Warmup:
        this.iconState = "seedling_charging";
        break;
      case SeedlingState.Active:
        this.iconState = "seedling_fire";
        break;
    }
  }

  /** GiveTarget(): so it doesn't 180 and blast you in the face while it's firing at someone else */
  override giveTarget(newTarget: Atom | null): boolean {
    if (this.target && (this.combatantState === SeedlingState.Warmup || this.combatantState === SeedlingState.Active)) return false;
    return super.giveTarget(newTarget);
  }

  override loseTarget() {
    if (this.combatantState === SeedlingState.Warmup || this.combatantState === SeedlingState.Active) return;
    super.loseTarget();
  }
}

/** /obj/item/projectile/seedling: solar energy, passing through other jungle mobs */
export class SeedlingShot extends Projectile {
  override type = SEEDLING_SHOT;
  /** Bump(): stops seedlings from destroying other jungle mobs through friendly fire */
  override canHitTarget(target: Atom): boolean {
    if (target instanceof Living && target.faction.includes("jungle")) return false;
    return super.canHitTarget(target);
  }
}

/** /datum/status_effect/seedling_beam_indicator: an arrow on the target's screen pointing at the plant about to fire */
defineStatus({
  id: SEEDLING_BEAM_INDICATOR,
  duration: 3000,
  statusType: "multiple",
  tickInterval: 100,
  apply(s, targetPlant) {
    s.data.target = targetPlant;
  },
});
Living.screenObjProviders.push({
  objects(m) {
    const objects: ScreenObj[] = [];
    for (const s of statusEffects(m)) {
      if (s.def.id !== SEEDLING_BEAM_INDICATOR) continue;
      const plant = s.data.target as Atom | undefined;
      objects.push({ id: `seedling_beam_indicator_${objects.length}`, icon: "icons/mob/jungle/arachnid", state: "seedling_beam_indicator", loc: "CENTER:-16,CENTER:-16", name: "", angle: getAngle(m, plant ?? null) });
    }
    return objects;
  },
});

registerType(JUNGLE, JungleMob);
registerType(`${JUNGLE}/mega_arachnid`, MegaArachnid);
registerType("/obj/item/projectile/mega_arachnid", MegaArachnidSnare);
registerType(LEAPER, Leaper);
registerType("/obj/item/projectile/leaper", LeaperBubbleShot);
registerType("/obj/effect/temp_visual/leaper_projectile_impact", LeaperProjectileImpact);
registerType("/obj/structure/leaper_bubble", LeaperBubble);
registerType(MOOK, Mook);
registerType(`${JUNGLE}/seedling`, Seedling);
registerType(SEEDLING_SHOT, SeedlingShot);
