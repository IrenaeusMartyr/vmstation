// Legion (megafauna/legion.dm): the guardian of the Necropolis, a mass of skulls that sends out legion skulls, spins
// and hurls itself at its target, and raises sentinels that fire blood pulses. Killed, it splits into three smaller
// ones, up to three times; the last of them leaves the staff of storms, which calls up and dispels ash storms
import { CARDINALS } from "@vmstation/shared";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { factionCheck, Stat, type Mob } from "../../engine/mob";
import type { ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { messageAdmins } from "../announce";
import type { Projectile } from "../combat/weapons";
import { PointVector, generateTracerBetweenPoints } from "../combat/projectile_points";
import { Beam } from "../effects/beam";
import { keyName } from "../investigate";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import type { HostileAnimal } from "../mobs/simple";
import { Structure } from "../objects/structures";
import { getAngle, getEdgeTargetTurf, pick, prob, rand } from "../util";
import { makeWeather, SSweather, WeatherStage } from "../weather";
import { Megafauna } from "./megafauna";

const e = escapeHtml;
const LEGION = "/mob/living/simple_animal/hostile/megafauna/legion";
const LEGION_SKULL = "/mob/living/simple_animal/hostile/asteroid/hivelordbrood/legion";

/** is_blocked_turf(T) */
function isBlockedTurf(T: Turf): boolean {
  if (T.density) return true;
  return T.contents.some((A) => A.density);
}

/** get_dir() */
function getDir(A: Atom, B: Atom): number {
  const sx = Math.sign(B.x - A.x);
  const sy = Math.sign(B.y - A.y);
  return (sy > 0 ? 1 : sy < 0 ? 2 : 0) | (sx > 0 ? 4 : sx < 0 ? 8 : 0);
}

/** /mob/living/simple_animal/hostile/megafauna/legion */
export class LegionBoss extends Megafauna {
  override type = LEGION;
  override elimination = true;
  /** How many more times it splits, and how big it is */
  size = 3;
  charging = false;

  override openFire(_t: Atom) {
    if (this.charging) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    if (this.client) {
      switch (this.chosenAttack) {
        case 1:
          this.createLegionSkull();
          break;
        case 2:
          this.chargeTarget();
          break;
        case 3:
          this.createLegionTurrets();
          break;
      }
      return;
    }
    // Larger skulls use more attacks
    const roll = rand(0, 4);
    if (roll <= 2) this.createLegionSkull();
    else if (roll === 3) this.chargeTarget();
    else this.createLegionTurrets();
  }

  /** create_legion_skull(): a skull after its target, with its friends and faction */
  createLegionSkull() {
    const A = world.spawn<HostileAnimal>(LEGION_SKULL, this.loc);
    A.giveTarget(this.target);
    A.friends = this.friends;
    A.faction = this.faction;
  }

  /** charge_target(): spinning, quicker and in melee for six seconds, flinging itself at a living target after two */
  chargeTarget() {
    this.visibleMessage(`<span class='warning'><b>${e(this.name)} charges!</b></span>`);
    // SpinAnimation(speed = 20, loops = 3): a third of a turn every two-thirds of a second
    world.fx({ kind: "animate", id: this.id, offsets: Array.from({ length: 9 }, (_, i) => ({ px: 0, py: 0, turn: 120 * (i + 1), ms: 667 })) }, this);
    this.ranged = 0;
    this.retreatDistance = 0;
    this.minimumDistance = 0;
    this.speed = 0;
    this.charging = true;
    this.addTimer(() => this.resetCharge(), 60);
    const L = this.target;
    if (!(L instanceof Living) || L.stat !== Stat.Dead) this.addTimer(() => this.throwThyself(), 20);
  }

  /** throw_thyself() */
  throwThyself() {
    this.playSound("sound/weapons/sonic_jackhammer.ogg", 50, true);
    this.throwAt(this.target, 7, 1.1, this, false, false, () => this.playSound("sound/effects/meteorimpact.ogg", 50 * this.size, true, 2), Infinity);
  }

  /** throw_impact(): extra damage, less the smaller it is, and a knockback */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const r = super.throwImpact(hit, TT);
    if (hit instanceof Living) {
      this.playSound(this.attackSound, 100, true);
      hit.applyDamage((22 * this.size) / 2);
      // safe_throw_at() with no speed, as in the original
      const dest = this.getTurf()?.getStep(getDir(this, hit)) ?? null;
      if (dest) hit.safeThrowAt(dest, 2, 0);
    }
    return r;
  }

  /** create_legion_turrets(): sentinels on clear turfs it can see within four tiles */
  createLegionTurrets(minimum = 2, maximum = this.size * 2) {
    this.playSound("sound/magic/RATTLEMEBONES.ogg", 100, true);
    const own = this.getTurf();
    const possiblelocations = [...world.turfsInRange(this, 4)].filter((T) => T !== own && world.inView(this, T, 4) && !isBlockedTurf(T));
    const count = Math.min(rand(minimum, maximum), possiblelocations.length);
    for (let i = 0; i < count; i++) {
      const chosen = pick(possiblelocations);
      world.spawn("/obj/structure/legionturret", chosen);
      possiblelocations.splice(possiblelocations.indexOf(chosen), 1);
    }
  }

  override giveTarget(newTarget: Atom | null) {
    const r = super.giveTarget(newTarget);
    if (this.target) this.wander = 1;
    return r;
  }

  /** adjustHealth(): any change to its health opens the gate, so it can't be cheesed from behind it */
  override adjustHealth(amount: number, update = true, forced = false): number {
    if (this.trueSpawn) world.events.emit("legionDamaged");
    return super.adjustHealth(amount, update, forced);
  }

  /** AttackingTarget(): an unconscious human hit becomes a small legion */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    const target = this.target;
    if (r && target instanceof Human && target.stat === Stat.Unconscious) {
      const A = world.spawn<Atom & { infest(h: Human): void }>(LEGION_SKULL, this.loc);
      A.infest(target);
    }
    return r;
  }

  /** reset_charge(): the charge's buffs off, and a little slower than before */
  resetCharge() {
    this.ranged = 1;
    this.retreatDistance = 5;
    this.minimumDistance = 5;
    this.speed = 2;
    this.charging = false;
  }

  /** death(): splitting while it can; the last of them drops the staff, the others a chance at a tendril chest */
  override death(gibbed = false) {
    // Make sure it wasn't cheesed
    if (this.health > 0) return;
    if (this.split()) return;
    const lastLegion = ![...world.mobs].some((m) => m instanceof LegionBoss && m !== this && !m.destroyed);
    if (lastLegion) {
      this.loot = ["/obj/item/staff/storm"];
      this.elimination = false;
    } else if (prob(20)) {
      this.loot = ["/obj/structure/closet/crate/necropolis/tendril"];
      if (!this.trueSpawn) this.loot = null;
    }
    super.death(gibbed);
  }

  /** Split(): healed, a size smaller, and three of them */
  split(): boolean {
    this.size--;
    if (this.size < 1) return false;
    // Healed in preparation of the split
    this.adjustHealth(-this.maxHealth);
    if (this.size >= 3) {
      const v = resolvedVars(this.type);
      this.icon = String(v.icon);
      this.pixelX = Number(v.pixelX ?? 0);
      this.pixelY = Number(v.pixelY ?? 0);
      this.maxHealth = Number(v.maxHealth);
    } else if (this.size === 2) {
      this.icon = "icons/mob/lavaland/64x64megafauna.dmi";
      this.pixelX = -16;
      this.pixelY = -8;
      this.maxHealth = 350;
    } else {
      this.icon = "icons/mob/lavaland/lavaland_monsters.dmi";
      this.pixelX = 0;
      this.pixelY = 0;
      this.maxHealth = 200;
    }
    // The health HUD
    this.adjustHealth(0);
    this.visibleMessage("<span class='boldannounce'>This is getting out of hands. Now there are three of them!</span>");
    // Three skulls in all
    for (let i = 0; i < 2; i++) {
      const L = world.spawn<LegionBoss>(LEGION, this.loc);
      L.setVarsAfterSplit(this);
    }
    return true;
  }

  /** setVarsAfterSplit() */
  setVarsAfterSplit(L: LegionBoss) {
    this.maxHealth = L.maxHealth;
    this.updateHealth();
    this.size = L.size;
    this.icon = L.icon;
    this.pixelX = L.pixelX;
    this.pixelY = L.pixelY;
    this.faction = [...L.faction];
    this.giveTarget(L.target);
  }
}

/** /obj/structure/legionturret: a sentinel that aims a tracer at someone not of the mining faction, fires a blood pulse
 * down it, and crumbles */
export class LegionTurret extends Structure {
  override type = "/obj/structure/legionturret";
  /** What it actually fires */
  projectileType = "/obj/item/projectile/beam/legion";
  /** Deciseconds until it aims */
  initialFiringTime = 18;
  /** Deciseconds between the tracer and the shot */
  shotDelay = 8;
  /** Whom it won't shoot */
  faction: string[] = ["mining"];

  override initialize() {
    super.initialize();
    this.addTimer(() => this.setUpShot(), this.initialFiringTime);
  }

  /** set_up_shot(): the first living, conscious outsider in sight, or off at the edge of the world */
  setUpShot() {
    for (const L of world.mobsInView(this, 9)) {
      if (!(L instanceof Living) || L.getTurf() === this.getTurf()) continue;
      if (L.stat === Stat.Dead || L.stat === Stat.Unconscious) continue;
      if (factionCheck(this.faction, L.faction, false)) continue;
      this.fire(L);
      return;
    }
    this.fire(getEdgeTargetTurf(this, pick(CARDINALS)));
  }

  /** fire(): the tracer six tiles along the line to the target's turf, then the shot down it */
  fire(target: Atom | null) {
    const T = target?.getTurf();
    const T1 = this.getTurf();
    if (!T || !T1) return;
    // Now we generate the tracer
    const angle = getAngle(T1, T);
    const V = new PointVector(T1.x, T1.y, T1.z, 0, 0, angle);
    generateTracerBetweenPoints(V, V.returnVectorAfterIncrements(6), "/obj/effect/projectile/tracer/legion/tracer", null, this.shotDelay, 0, null, 0, "");
    this.playSound("sound/machines/airlockopen.ogg", 100, true);
    this.addTimer(() => this.fireBeam(angle), this.shotDelay);
  }

  /** fire_beam(): called shot_delay after the turret shot the tracer. Shoots a projectile into the same direction */
  fireBeam(angle: number) {
    const ouchie = world.spawn<Projectile>(this.projectileType, this.loc);
    ouchie.firer = this;
    ouchie.fire(angle);
    this.playSound("sound/effects/bin_close.ogg", 100, true);
    this.addTimer(() => this.qdel(), 5);
  }
}

/** /obj/item/staff/storm: the staff of storms */
export class StormStaff extends Item {
  override type = "/obj/item/staff/storm";
  stormType = "/datum/weather/ash_storm";
  stormCooldown = 0;
  private static readonly excludedAreas = ["/area/reebe/city_of_cogs"];

  /** attack_self(): dispelling the storm overhead, or calling one down on the area */
  override attackSelf(user: Mob) {
    if (this.stormCooldown > world.time) {
      user.toChat("<span class='warning'>The staff is still recharging!</span>");
      return true;
    }
    const userTurf = user.getTurf();
    const userArea = userTurf?.area ?? null;
    if (!userArea || !userTurf || StormStaff.excludedAreas.includes(userArea.type)) {
      user.toChat("<span class='warning'>Something is preventing you from using the staff here.</span>");
      return true;
    }
    let A = [...SSweather.processing].find((W) => W.impactedZLevels.includes(userTurf.z) && W.areaType === userArea.type) ?? null;
    if (A) {
      if (A.stage !== WeatherStage.End) {
        if (A.stage === WeatherStage.WindDown) {
          user.toChat("<span class='warning'>The storm is already ending! It would be a waste to use the staff now.</span>");
          return true;
        }
        user.visibleMessage(`<span class='warning'>${e(user.name)} holds ${e(this.name)} skywards as an orange beam travels into the sky!</span>`, `<span class='notice'>You hold ${e(this.name)} skyward, dispelling the storm!</span>`);
        user.playSound("sound/magic/staff_change.ogg", 200, false);
        A.windDown();
        log(LogCategory.Game, `${user.name} (${keyName(user)}) has dispelled a storm at ${userArea.name} (${userTurf.x},${userTurf.y},${userTurf.z})`);
        return true;
      }
    } else {
      A = makeWeather(this.stormType, [userTurf.z]);
      A.name = "staff storm";
      log(LogCategory.Game, `${user.name} (${keyName(user)}) has summoned ${A.name} at ${userArea.name} (${userTurf.x},${userTurf.y},${userTurf.z})`);
      if ((user as Mob & { mind?: { specialRole?: string | null } | null }).mind?.specialRole) messageAdmins(`${e(A.name)} has been summoned in ${e(userArea.name)} (${userTurf.x},${userTurf.y},${userTurf.z}) by ${e(keyName(user))}, a non-antagonist`);
      A.areaType = userArea.type;
      A.telegraphDuration = 100;
      A.endDuration = 100;
    }
    user.visibleMessage(`<span class='warning'>${e(user.name)} holds ${e(this.name)} skywards as red lightning crackles into the sky!</span>`, `<span class='notice'>You hold ${e(this.name)} skyward, calling down a terrible storm!</span>`);
    user.playSound("sound/magic/staff_change.ogg", 200, false);
    A.telegraph();
    this.stormCooldown = world.time + 200;
    return true;
  }
}

registerType(LEGION, LegionBoss);
registerType("/obj/structure/legionturret", LegionTurret);
registerType("/obj/item/staff/storm", StormStaff);
