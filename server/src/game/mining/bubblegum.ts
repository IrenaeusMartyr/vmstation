// Bubblegum (megafauna/bubblegum.dm): the king of the slaughter demons. It leaves blood wherever it goes and strikes
// up out of the blood under its targets, warps through blood to them and becomes enraged (faster, closing in, and
// deflecting every projectile), charges three times over, and charges with hallucinated copies of itself from all
// sides. Heavy footsteps; only one of it at a time
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { CARDINALS } from "@vmstation/shared";
import { ColourPriority, escapeHtml, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { canBloodcrawlIn } from "../antag/wizard_summons";
import type { Decoy } from "../effects/effects";
import { EXPLODE_HEAVY, EXPLODE_LIGHT } from "../explosion";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { AIStatus } from "../mobs/simple";
import { pick, prob, pThey, rand, shuffle } from "../util";
import { Megafauna } from "./megafauna";

const e = escapeHtml;
const BUBBLEGUM = "/mob/living/simple_animal/hostile/megafauna/bubblegum";
const HALLUCINATION = `${BUBBLEGUM}/hallucination`;
const HANDS = "/obj/effect/temp_visual/bubblegum_hands";
/** rgb(149, 10, 10): its colour while enraged */
const ENRAGE_COLOUR = "#950a0a";

const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
const dist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** get_dir() */
function getDir(A: Atom, B: Atom): number {
  const sx = Math.sign(B.x - A.x);
  const sy = Math.sign(B.y - A.y);
  return (sy > 0 ? 1 : sy < 0 ? 2 : 0) | (sx > 0 ? 4 : sx < 0 ? 8 : 0);
}

/** get_ranged_target_turf(): `range` tiles on in a direction, kept inside the level */
function getRangedTargetTurf(T: Turf, direction: number, range: number): Turf | null {
  const L = world.level(T.z);
  if (!L) return null;
  let x = T.x;
  let y = T.y;
  if (direction & 1) y = Math.min(L.height, y + range);
  else if (direction & 2) y = Math.max(1, y - range);
  if (direction & 4) x = Math.min(L.width, x + range);
  else if (direction & 8) x = Math.max(1, x - range);
  return world.turfAt(x, y, T.z);
}

/** shake_camera() */
function shakeCamera(M: Living, duration: number, strength: number) {
  M.client?.sendFx({ kind: "shake", duration: duration * 100, strength });
}

/** /mob/living/simple_animal/hostile/megafauna/bubblegum */
export class Bubblegum extends Megafauna {
  override type = BUBBLEGUM;
  /** bullet_act(): enraged, it deflects every projectile */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (this.enraged) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} deflects the projectile; ${pThey(this)} can't be hit with ranged weapons while enraged!</span>`, "<span class='userdanger'>You deflect the projectile!</span>");
      this.playSound(pick(["sound/weapons/bulletflyby.ogg", "sound/weapons/bulletflyby2.ogg", "sound/weapons/bulletflyby3.ogg"]), 300, true);
      return BulletAct.Block;
    }
    return super.bulletAct(P, defZone);
  }
  charging = false;
  /** The world.time its enrage ends */
  enrageTill = 0;
  /** How long it stays enraged */
  enrageTime = 70;
  /** Revving up a charge, and not to move */
  revvingCharge = false;

  /** Initialize(): there can be only one */
  override initialize() {
    super.initialize();
    if (this.trueSpawn && [...world.mobs].some((B) => B instanceof Bubblegum && B !== this && !B.destroyed)) this.qdel();
  }

  /** BUBBLEGUM_SMASH: angry, at half health */
  get smash() {
    return this.health <= this.maxHealth * 0.5;
  }

  /** BUBBLEGUM_CAN_ENRAGE */
  get canEnrage() {
    return this.enrageTill + this.enrageTime * 2 <= world.time;
  }

  /** BUBBLEGUM_IS_ENRAGED */
  get enraged() {
    return this.enrageTill > world.time;
  }

  /** SLEEP_CHECK_DEATH() */
  protected async sleepCheckDeath(ds: number): Promise<boolean> {
    await sleep(ds);
    return this.alive();
  }

  override openFire(_t: Atom) {
    if (this.charging) return;
    this.angerModifier = Math.max(0, Math.min(20, (this.maxHealth - this.health) / 60));
    this.enrageTime = Number(resolvedVars(this.type).enrageTime ?? 70) * Math.max(0.5, Math.min(1, this.angerModifier / 20));
    this.rangedCooldown = world.time + 50;
    void this.attackSequence();
  }

  /** The rest of OpenFire(), each attack waiting on the last */
  private async attackSequence() {
    if (this.client) {
      switch (this.chosenAttack) {
        case 1:
          await this.tripleCharge();
          break;
        case 2:
          await this.hallucinationCharge();
          break;
        case 3:
          await this.surroundWithHallucinations();
          break;
        case 4:
          await this.bloodWarp();
          break;
      }
      return;
    }
    if (!this.tryBloodattack() || prob(25 + this.angerModifier)) await this.bloodWarp();
    if (!this.alive()) return;
    if (!this.smash) await this.tripleCharge();
    else if (prob(50 + this.angerModifier)) await this.hallucinationCharge();
    else await this.surroundWithHallucinations();
  }

  /** triple_charge() */
  async tripleCharge() {
    await this.charge(this.target, 6);
    await this.charge(this.target, 4);
    await this.charge(this.target, 2);
    this.setRecoveryTime(15);
  }

  /** hallucination_charge(): a ring of copies charging in; furious, three rings and a triple charge */
  async hallucinationCharge() {
    if (!this.smash || prob(33)) {
      await this.hallucinationChargeAround(6, 8);
      this.setRecoveryTime(10);
    } else {
      await this.hallucinationChargeAround(4, 9);
      await this.hallucinationChargeAround(4, 8);
      await this.hallucinationChargeAround(4, 7);
      await this.tripleCharge();
      this.setRecoveryTime(20);
    }
  }

  /** surround_with_hallucinations(): pairs of copies charging past the target five times, with it charging too */
  async surroundWithHallucinations() {
    for (let i = 1; i <= 5; i++) {
      void this.hallucinationChargeAround(2, 8, 2, false, 4);
      if (this.target instanceof Living || this.target?.isType("/mob")) await this.charge(this.target, 6);
      else if (!(await this.sleepCheckDeath(6))) return;
    }
    this.setRecoveryTime(20);
  }

  /** charge(): a red flash where it stands, then straight at the target's turf and two past it, trampling anything
   * in the way and striking out of the blood at the end */
  async charge(chargeat: Atom | null = this.target, delay = 3, chargepast = 2) {
    if (!chargeat) return;
    const chargeturf = chargeat.getTurf();
    if (!chargeturf) return;
    const dir = getDir(this, chargeturf);
    const T = getRangedTargetTurf(chargeturf, dir, chargepast);
    if (!T) return;
    world.spawn("/obj/effect/temp_visual/dragon_swoop/bubblegum", T);
    this.charging = true;
    this.revvingCharge = true;
    this.destroySurroundings();
    this.walk(0);
    this.dir = dir;
    const D = world.spawn<Decoy>("/obj/effect/temp_visual/decoy", this.loc);
    D.mimic(this);
    D.color = "#FF0000";
    world.fx({ kind: "animate", id: D.id, offsets: [{ px: 0, py: 0, alpha: 0, ms: 300 }] }, D);
    if (!(await this.sleepCheckDeath(delay))) return;
    this.revvingCharge = false;
    const movespeed = 0.7;
    this.walkTowards(T, movespeed);
    if (!(await this.sleepCheckDeath(dist(this, T) * movespeed))) return;
    // Cancel the movement
    this.walk(0);
    this.tryBloodattack();
    this.charging = false;
  }

  /** get_mobs_on_blood(): its targets standing in blood, its own faction only if they're dead */
  getMobsOnBlood(): Living[] {
    const out: Living[] = [];
    for (const L of this.listTargets()) {
      if (!(L instanceof Living)) continue;
      const T = L.getTurf();
      if (T && this.getPools(T, 0).length && (!this.factionCheckMob(L) || L.stat === Stat.Dead)) out.push(L);
    }
    return out;
  }

  /** try_bloodattack() */
  tryBloodattack(): boolean {
    const targets = this.getMobsOnBlood();
    if (targets.length) {
      void this.bloodattack(targets, prob(50));
      return true;
    }
    return false;
  }

  /** bloodattack(): a hand out of the blood under each of up to two of them: grabbing the helpless, smacking the rest */
  async bloodattack(targets: Living[], handedness: boolean) {
    const take = () => targets.splice(Math.floor(Math.random() * targets.length), 1)[0];
    const targetOne = take();
    let targetTwo: Living | undefined;
    if (targets.length) {
      targetTwo = take();
      const targetTwoTurf = targetTwo.getTurf();
      if (targetTwoTurf) {
        if (targetTwo.stat !== Stat.Conscious || prob(10)) await this.bloodgrab(targetTwoTurf, handedness);
        else await this.bloodsmack(targetTwoTurf, handedness);
      }
    }
    if (targetOne) {
      const T = targetOne.getTurf();
      if (T && this.getPools(T, 0).length) {
        if (targetOne.stat !== Stat.Conscious || prob(10)) await this.bloodgrab(T, !handedness);
        else await this.bloodsmack(T, !handedness);
      }
    }
    if (!targetTwo && targetOne) {
      const T = targetOne.getTurf();
      if (T && this.getPools(T, 0).length) {
        if (targetOne.stat !== Stat.Conscious || prob(10)) await this.bloodgrab(T, handedness);
        else await this.bloodsmack(T, handedness);
      }
    }
  }

  /** bloodsmack() */
  async bloodsmack(T: Turf, handedness: boolean) {
    world.spawn(`${HANDS}/${handedness ? "rightsmack" : "leftsmack"}`, T);
    if (!(await this.sleepCheckDeath(4))) return;
    for (const L of [...T.contents]) {
      if (!(L instanceof Living) || this.factionCheckMob(L)) continue;
      L.toChat(`<span class='userdanger'>${e(this.name)} rends you!</span>`);
      T.playSound(this.attackSound, 100, true, -1);
      const zone = pick(["head", "chest", "r_arm", "l_arm", "r_leg", "l_leg"]);
      const limbToHit = L instanceof Carbon && L.getBodypart(zone) ? zone : null;
      L.applyDamage(10, "brute", limbToHit, L.runArmorCheck(limbToHit, "melee", null, null, this.armourPenetration));
    }
    await this.sleepCheckDeath(3);
  }

  /** bloodgrab(): the helpless dragged through the blood to it, and devoured */
  async bloodgrab(T: Turf, handedness: boolean) {
    if (handedness) {
      world.spawn(`${HANDS}/rightpaw`, T);
      world.spawn(`${HANDS}/rightthumb`, T);
    } else {
      world.spawn(`${HANDS}/leftpaw`, T);
      world.spawn(`${HANDS}/leftthumb`, T);
    }
    if (!(await this.sleepCheckDeath(6))) return;
    for (const L of [...T.contents]) {
      if (!(L instanceof Living) || this.factionCheckMob(L) || L.stat === Stat.Conscious) continue;
      L.toChat(`<span class='userdanger'>${e(this.name)} drags you through the blood!</span>`);
      T.playSound("sound/magic/enter_blood.ogg", 100, true, -1);
      const targetturf = this.getTurf()?.getStep(this.dir) ?? null;
      L.forceMove(targetturf);
      targetturf?.playSound("sound/magic/exit_blood.ogg", 100, true, -1);
      this.addTimer(() => this.devour(L), 2);
    }
    await this.sleepCheckDeath(1);
  }

  /** blood_warp(): from blood it's standing by, out of blood four to five tiles from the target, and enraged */
  async bloodWarp(): Promise<boolean> {
    const target = this.target;
    if (!target || this.adjacent(target)) return false;
    const own = this.getTurf();
    if (!own || !this.getPools(own, 1).length) return false;
    const ring = () => {
      const T = target.getTurf();
      if (!T) return [];
      const inner = new Set(this.getPools(T, 4));
      return this.getPools(T, 5).filter((p) => !inner.has(p));
    };
    if (!ring().length) return false;
    const DA = world.spawn<Decoy>("/obj/effect/temp_visual/decoy", this.loc);
    DA.mimic(this);
    DA.color = "#FF0000";
    if (!(await this.sleepCheckDeath(3))) return false;
    DA.qdel();
    const pools = shuffle(ring());
    const foundBloodpool = pools.length ? pick(pools) : null;
    if (!foundBloodpool) return false;
    this.visibleMessage(`<span class='danger'>${e(this.name)} sinks into the blood...</span>`);
    this.getTurf()?.playSound("sound/magic/enter_blood.ogg", 100, true, -1);
    this.forceMove(foundBloodpool.getTurf());
    this.getTurf()?.playSound("sound/magic/exit_blood.ogg", 100, true, -1);
    this.visibleMessage("<span class='danger'>And springs back out!</span>");
    this.bloodEnrage();
    return true;
  }

  /** be_aggressive(): enraged, or its target is down */
  beAggressive(): boolean {
    if (this.enraged) return true;
    const t = this.target;
    if (t instanceof Living) return t.stat !== Stat.Conscious || t.lying;
    return false;
  }

  /** update_approach(): right up close while aggressive, otherwise keeping its distance */
  updateApproach() {
    const v = resolvedVars(this.type);
    this.retreatDistance = this.beAggressive() ? null : Number(v.retreatDistance ?? 5);
    this.minimumDistance = this.beAggressive() ? 1 : Number(v.minimumDistance ?? 5);
  }

  /** blood_enrage() */
  bloodEnrage(): boolean {
    if (!this.canEnrage) return false;
    this.enrageTill = world.time + this.enrageTime;
    this.updateApproach();
    this.changeMoveDelay(3.75);
    this.addAtomColour(ENRAGE_COLOUR, ColourPriority.Temporary);
    this.addTimer(() => this.bloodEnrageEnd(), this.enrageTime);
    return true;
  }

  /** blood_enrage_end() */
  bloodEnrageEnd(newcolor = ENRAGE_COLOUR) {
    this.updateApproach();
    this.changeMoveDelay();
    this.removeAtomColour(ColourPriority.Temporary, newcolor);
  }

  /** change_move_delay(): rechecking its movement at once, so the new speed takes */
  changeMoveDelay(newmove = Number(resolvedVars(this.type).moveToDelay ?? 5)) {
    this.moveToDelay = newmove;
    this.speed = this.moveToDelay;
    this.handleAutomatedAction();
  }

  /** get_pools(): blood it can crawl through in view of a turf */
  getPools(T: Turf, range: number): Atom[] {
    const out: Atom[] = [];
    for (const R of world.turfsInRange(T, range)) {
      for (const nearby of R.contents) {
        if (nearby.isType("/obj/effect/decal/cleanable") && canBloodcrawlIn(nearby) && world.inView(T, nearby, range)) out.push(nearby);
      }
    }
    return out;
  }

  /** hallucination_charge_around(): copies of it (and it, unless told otherwise) around the target, all charging in */
  async hallucinationChargeAround(times = 4, delay = 6, chargepast = 0, useoriginal = true, radius = 0) {
    const startingangle = rand(1, 360);
    if (!this.target) return;
    const chargeat = this.target.getTurf();
    let srcplaced = false;
    if (!radius) radius = times;
    const nest = (this as Megafauna & { nest?: { parent?: Atom | null } | null }).nest;
    for (let i = 1; i <= times; i++) {
      const ang = ((startingangle + (360 / times) * i) * Math.PI) / 180;
      if (!chargeat) return;
      const place = world.turfAt(Math.trunc(chargeat.x + Math.cos(ang) * radius), Math.trunc(chargeat.y + Math.sin(ang) * radius), chargeat.z);
      if (!place) continue;
      if (!nest || (nest.parent && dist(nest.parent, place) <= this.nestRange)) {
        if (!srcplaced && useoriginal) {
          this.forceMove(place);
          srcplaced = true;
          continue;
        }
      }
      const B = world.spawn<BubblegumHallucination>(HALLUCINATION, this.loc);
      B.forceMove(place);
      void B.charge(chargeat, delay, chargepast);
    }
    if (useoriginal) await this.charge(chargeat, delay, chargepast);
  }

  /** adjustBruteLoss(): a hurt Bubblegum spills thick blood about now and then */
  override adjustBruteLoss(amount: number, update = true, forced = false): number {
    const r = super.adjustBruteLoss(amount, update, forced);
    if (r > 0 && prob(25)) {
      const B = world.spawn<Obj>("/obj/effect/decal/cleanable/blood/gibs/bubblegum", this.loc);
      if (prob(40)) B.step(pick(CARDINALS), true);
      else B.dir = pick(CARDINALS);
    }
    return r;
  }

  override doAttackAnimation(target: Atom, item?: Item | null, visualEffectIcon?: string | null) {
    if (!this.charging) super.doAttackAnimation(target, item, visualEffectIcon);
  }

  /** AttackingTarget(): not while charging, and a melee hit only every two seconds */
  override attackTarget(t: Atom): boolean {
    if (this.charging) return false;
    const r = super.attackTarget(t);
    if (r) this.recoveryTime = world.time + 20;
    return r;
  }

  /** Puny mortals: a light blast does nothing, anything stronger hits as a light one */
  override exAct(severity: number) {
    if (severity >= EXPLODE_LIGHT) return;
    super.exAct(EXPLODE_LIGHT);
  }

  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    if (mover instanceof BubblegumHallucination) return true;
    return super.canPass(mover, target, from);
  }

  override goto(target: Atom, delay: number, minimumDistance: number) {
    if (!this.charging) super.goto(target, delay, minimumDistance);
  }

  override moveToTarget(possibleTargets: Atom[]): boolean {
    if (this.charging) return false;
    return super.moveToTarget(possibleTargets);
  }

  /** Move(): its approach rechecked; held while revving; charging, it leaves a fading copy and smashes about */
  override step(dir: number, ignoreAnchored = false): boolean {
    this.updateApproach();
    if (this.revvingCharge) return false;
    if (this.charging) {
      const D = world.spawn<Decoy>("/obj/effect/temp_visual/decoy/fading", this.loc);
      D.mimic(this);
      this.destroySurroundings();
    }
    return super.step(dir, ignoreAnchored);
  }

  /** Moved(): blood where it steps, smashing about while charging, and its footsteps */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.movedEffects(dir);
  }

  override forceMove(dest: Atom | null): boolean {
    const r = super.forceMove(dest);
    if (r) this.movedEffects(0);
    return r;
  }

  private movedEffects(dir: number) {
    if (dir) world.spawn("/obj/effect/decal/cleanable/blood/bubblegum", this.loc);
    if (this.charging) this.destroySurroundings();
    this.playSound("sound/effects/meteorimpact.ogg", 200, true, 2);
  }

  /** Bump(): charging, it blasts through walls and dense things and tramples whoever is in the way */
  override bump(A: Atom): boolean {
    if (this.charging) {
      if (A.isTurf() || (A instanceof Obj && A.density)) A.exAct(EXPLODE_HEAVY);
      this.destroySurroundings();
      if (A instanceof Living) {
        A.visibleMessage(`<span class='danger'>${e(this.name)} slams into ${e(A.name)}!</span>`, `<span class='userdanger'>${e(this.name)} tramples you into the ground!</span>`);
        this.forceMove(A.getTurf());
        A.applyDamage(this instanceof BubblegumHallucination ? 15 : 30, "brute");
        A.getTurf()?.playSound("sound/effects/meteorimpact.ogg", 100, true);
        shakeCamera(A, 4, 3);
        shakeCamera(this, 2, 3);
      }
    }
    return super.bump(A);
  }
}

/** /mob/living/simple_animal/hostile/megafauna/bubblegum/hallucination: a half-seen copy that charges once and bursts */
export class BubblegumHallucination extends Bubblegum {
  override type = HALLUCINATION;
  override trueSpawn = false;

  override initialize() {
    super.initialize();
    this.toggleAi(AIStatus.Off);
  }

  /** charge(): gone once it has charged */
  override async charge(chargeat: Atom | null = this.target, delay = 3, chargepast = 2) {
    await super.charge(chargeat, delay, chargepast);
    this.qdel();
  }

  override destroy() {
    world.spawn("/obj/effect/decal/cleanable/blood", this.getTurf());
    super.destroy();
  }

  /** CanPass(): it doesn't stop Bubblegum or its other copies */
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    if (mover instanceof Bubblegum) return true;
    return super.canPass(mover, target, from);
  }

  override life(_seconds: number) {}
  override adjustBruteLoss(_amount: number, _update = true, _forced = false): number {
    return 0;
  }
  override openFire(_t: Atom) {}
  override attackTarget(_t: Atom): boolean {
    return false;
  }
  override tryBloodattack(): boolean {
    return false;
  }
}

registerType(BUBBLEGUM, Bubblegum);
registerType(HALLUCINATION, BubblegumHallucination);
