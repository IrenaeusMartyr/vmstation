// The blood-drunk miner (megafauna/blood_drunk_miner.dm): a miner gone feral, dashing at whoever is out of reach of
// its kinetic accelerator, shooting whoever is in it, and hacking at whoever is next to it with a cleaving saw it
// flips between fast light swings and slow cleaving ones. It butchers the dead to heal, and dashes away from blasts
import { dirTo } from "@vmstation/shared";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { Decoy, TempVisual } from "../effects/effects";
import type { MinerCleavingSaw } from "../items/transforming";
import { Living } from "../mobs/living";
import { Chasm, Lava } from "../turfs/turfs";
import { getLine, pick, prob, rand } from "../util";
import { Megafauna } from "./megafauna";

const e = escapeHtml;
const BDM = "/mob/living/simple_animal/hostile/megafauna/blood_drunk_miner";
/** MINER_DASH_RANGE: the kinetic accelerator's reach, and how far a dash goes */
const MINER_DASH_RANGE = 4;
/** initial(dash_cooldown) */
const DASH_COOLDOWN = 15;
const CLICK_CD_MELEE = 8;
const CLICK_CD_RANGE = 4;

const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
const dist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** is_blocked_turf(T, exclude_mobs = TRUE): solid, or something dense that isn't a mob on it */
function isBlockedExcludingMobs(T: Turf): boolean {
  if (T.density) return true;
  return T.contents.some((A) => A.density && !A.isType("/mob"));
}

/** get_cardinal_dir(): the way from A to B along one axis, the axis picked at random weighted by how far along it B is */
function getCardinalDir(A: Atom, B: Atom): number {
  const dx = Math.abs(B.x - A.x);
  const dy = Math.abs(B.y - A.y);
  return dirTo(A.x, A.y, B.x, B.y) & (Math.random() * (dx + dy) < dy ? 3 : 12);
}

/** /mob/living/simple_animal/hostile/megafauna/blood_drunk_miner */
export class BloodDrunkMiner extends Megafauna {
  override type = BDM;
  minerSaw: MinerCleavingSaw | null = null;
  timeUntilNextTransform = 0;
  dashing = false;
  /** The world.time it may next dash */
  dashCooldown = DASH_COOLDOWN;
  /** The guidance kind heals fully from butchering, and a little with every swing */
  guidance = false;
  /** Stops it attacking after transforming its saw until the next attack chain */
  transformStopAttack = false;

  override initialize() {
    super.initialize();
    this.minerSaw = world.spawn<MinerCleavingSaw>("/obj/item/melee/transforming/cleaving_saw/miner", this);
  }

  /** OpenFire(): a player's chosen attack; otherwise closing in, dashing from beyond the accelerator's reach or
   * shooting from within it, then maybe flipping the saw */
  override openFire(_t: Atom) {
    if (this.client) {
      switch (this.chosenAttack) {
        case 1:
          this.dash(this.target);
          break;
        case 2:
          this.shootKa();
          break;
        case 3:
          this.transformWeapon();
          break;
      }
      return;
    }
    if (!this.target) return;
    this.goto(this.target, this.moveToDelay, this.minimumDistance);
    if (dist(this, this.target) > MINER_DASH_RANGE && this.dashCooldown <= world.time) this.dashAttack();
    else this.shootKa();
    this.transformWeapon();
  }

  /** adjustHealth(): being hurt holds off its next attack, but only briefly */
  override adjustHealth(amount: number, update = true, forced = false): number {
    const adjustment = amount * 0.1;
    if (Date.now() + adjustment * 100 > this.nextMove) this.changeNextMove(adjustment);
    return super.adjustHealth(amount, update, forced);
  }

  // death(): megafauna/death() returns nothing, so the original's `if(.)` never leaves the miner_death visual

  /** Move(): not mid-dash, and never into lava or a chasm on its own level */
  override step(dir: number, ignoreAnchored = false): boolean {
    if (this.dashing) return false;
    const newloc = this.getTurf()?.getStep(dir) ?? null;
    if (newloc && newloc.z === this.z && (newloc instanceof Lava || newloc instanceof Chasm)) return false;
    return super.step(dir, ignoreAnchored);
  }

  /** ex_act(): it dashes out of the blast if it can */
  override exAct(severity: number) {
    if (this.dash(null)) return;
    super.exAct(severity);
  }

  override meleeAction(patience = true) {
    this.transformStopAttack = false;
    super.meleeAction(patience);
  }

  /** AttackingTarget(): butchering the dead to heal, otherwise a swing of the saw */
  override attackTarget(t: Atom): boolean {
    if (this.client) this.transformStopAttack = false;
    if (t.destroyed || this.transformStopAttack) return false;
    this.faceAtom(t);
    if (t instanceof Living && t.stat === Stat.Dead) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} butchers ${e(t.name)}!</span>`, `<span class='userdanger'>You butcher ${e(t.name)}, restoring your health!</span>`);
      // NPC monsters won't heal while on station
      if (this.z !== world.stationZ || this.client) this.adjustHealth(this.guidance ? -t.maxHealth : -(t.maxHealth * 0.5));
      t.gib();
      return true;
    }
    this.changeNextMove(CLICK_CD_MELEE);
    this.minerSaw?.meleeAttackChain(this, t);
    if (this.guidance) this.adjustHealth(-2);
    return true;
  }

  /** do_attack_animation(): swinging the saw at anything but a floor */
  override doAttackAnimation(target: Atom, item?: Item | null, visualEffectIcon?: string | null) {
    if (!item && !target.isTurf()) item = this.minerSaw;
    super.doAttackAnimation(target, item, visualEffectIcon);
  }

  /** GiveTarget(): a new target sets it wandering */
  override giveTarget(newTarget: Atom | null) {
    const same = newTarget === this.target;
    const r = super.giveTarget(newTarget);
    if (r && this.target && !same) this.wander = 1;
    return r;
  }

  /** dash_attack(): dashing off and shooting from where it lands first */
  dashAttack() {
    this.dash(this.target);
    this.shootKa();
  }

  /** shoot_ka(): a kinetic blast at whoever is in reach but not next to it */
  shootKa() {
    const t = this.target;
    if (!t || this.rangedCooldown > world.time || dist(this, t) > MINER_DASH_RANGE || this.adjacent(t)) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    this.visibleMessage(`<span class='danger'>${e(this.name)} fires the proto-kinetic accelerator!</span>`);
    this.faceAtom(t);
    world.spawn("/obj/effect/temp_visual/dir_setting/firing_effect", this.loc, { dir: this.dir });
    this.shoot(t);
    this.changeNextMove(CLICK_CD_RANGE);
  }

  /** dash(): a jump to an open turf at the edge of its reach along a clear line, as close to `dashTarget` as such a
   * turf gets (and no further than it already is). It's at the first step before this returns; the landing follows */
  dash(dashTarget: Atom | null): boolean {
    if (world.time < this.dashCooldown) return false;
    const ownTurf = this.getTurf();
    if (!ownTurf) return false;
    const targeting = !!dashTarget && !dashTarget.destroyed;
    const selfDistToTarget = targeting ? dist(dashTarget!, ownTurf) : 0;
    const accessible = new Map<Turf, number>();
    for (const O of world.turfsInRange(ownTurf, MINER_DASH_RANGE)) {
      if (O.density || !O.isType("/turf/open")) continue;
      const turfDistToTarget = targeting ? dist(dashTarget!, O) : 0;
      if (dist(this, O) >= MINER_DASH_RANGE && turfDistToTarget <= selfDistToTarget && !(O instanceof Lava) && !(O instanceof Chasm)) {
        if (!getLine(ownTurf, O).some(isBlockedExcludingMobs)) accessible.set(O, turfDistToTarget);
      }
    }
    if (targeting) {
      // Only the turfs closest to the target, and none at all if every one is further than a dash
      let closestDist = MINER_DASH_RANGE;
      for (const d of accessible.values()) if (d < closestDist) closestDist = d;
      for (const [t, d] of accessible) if (d !== closestDist) accessible.delete(t);
    }
    if (!accessible.size) return false;
    this.dashCooldown = world.time + DASH_COOLDOWN;
    const targetTurf = pick([...accessible.keys()]);
    const stepBackTurf = targetTurf.getStep(getCardinalDir(targetTurf, ownTurf));
    const stepForwardTurf = ownTurf.getStep(getCardinalDir(ownTurf, targetTurf));
    world.spawn("/obj/effect/temp_visual/small_smoke/halfsecond", stepBackTurf);
    world.spawn("/obj/effect/temp_visual/small_smoke/halfsecond", stepForwardTurf);
    const D = world.spawn<Decoy>("/obj/effect/temp_visual/decoy/fading/halfsecond", ownTurf);
    D.mimic(this);
    if (stepBackTurf) this.forceMove(stepBackTurf);
    ownTurf.playSound("sound/weapons/punchmiss.ogg", 40, true, -1);
    this.dashing = true;
    this.alpha = 255;
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 0, alpha: 0, ms: 0 }, { px: 0, py: 0, alpha: 255, ms: 500 }] }, this);
    void this.finishDash(D, stepForwardTurf, targetTurf);
    return true;
  }

  /** The rest of dash(): the decoy dragged forward and the miner landing, then free to move again */
  private async finishDash(D: Decoy, stepForwardTurf: Turf | null, targetTurf: Turf) {
    if (!(await this.sleepCheckDeath(2))) return;
    if (!D.destroyed && stepForwardTurf) D.forceMove(stepForwardTurf);
    this.forceMove(targetTurf);
    targetTurf.playSound("sound/weapons/punchmiss.ogg", 40, true, -1);
    if (!(await this.sleepCheckDeath(1))) return;
    this.dashing = false;
  }

  /** SLEEP_CHECK_DEATH(): sleeps, and whether it's still alive after */
  private async sleepCheckDeath(ds: number): Promise<boolean> {
    await sleep(ds);
    return this.alive();
  }

  /** transform_weapon(): flipping the saw every five to ten seconds; folded it swings five times a cycle, open three */
  transformWeapon() {
    const saw = this.minerSaw;
    if (!saw || this.timeUntilNextTransform > world.time) return;
    saw.transformCooldown = 0;
    saw.transformWeapon(this, true);
    this.rapidMelee = saw.active ? 3 : 5;
    this.transformStopAttack = true;
    this.iconState = this.iconLiving = `miner${saw.active ? "_transformed" : ""}`;
    this.timeUntilNextTransform = world.time + rand(50, 100);
  }
}

/** /mob/living/simple_animal/hostile/megafauna/blood_drunk_miner/hunter: dashes off after a landed swing now and then */
export class BloodDrunkHunter extends BloodDrunkMiner {
  override type = `${BDM}/hunter`;
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && prob(12)) this.dash(null);
    return r;
  }
}

/** /obj/effect/temp_visual/dir_setting/miner_death: falling onto its side, greying and fading away */
export class MinerDeath extends TempVisual {
  override type = "/obj/effect/temp_visual/dir_setting/miner_death";
  override initialize() {
    super.initialize();
    void this.fadeOut();
  }

  /** fade_out(): turned onto its side and dropped six pixels, then faded out from 0.9 seconds in. The greying
   * colour matrix animated alongside (from 0.5 seconds) has no counterpart in the client's animations */
  async fadeOut() {
    const turn = pick([90, 270]);
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: -6, turn, ms: 200 }, { px: 0, py: -6, ms: 700 }, { px: 0, py: -6, alpha: 0, ms: 600 }] }, this);
    // Facing east or west, so it falls on its side rather than its face or back
    if (this.dir & (4 | 8)) {
      const finalDir = pick([1, 2]);
      await sleep(2);
      if (!this.destroyed) this.dir = finalDir;
    }
  }
}

registerType(BDM, BloodDrunkMiner);
registerType(`${BDM}/hunter`, BloodDrunkHunter);
registerType("/obj/effect/temp_visual/dir_setting/miner_death", MinerDeath);
