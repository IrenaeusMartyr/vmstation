// Megafauna. Ported from modules/mob/living/simple_animal/hostile/megafauna/{megafauna,drake}.dm: the bosses of
// lavaland take half damage from burns, can't be gibbed or dusted while alive, see you from across the screen
// once they're angry, and pause between their big attacks. The ash drake breathes cones of fire, rains fireballs,
// pools lava around you, and swoops into the sky to crush whatever it lands on
import { resolvedVars } from "../../engine/typetree";
import { EXPLODE_LIGHT } from "../explosion";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { HostileAnimal, combatHooks } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { martialArtOf } from "../combat/martial";
import { Projectile } from "../combat/weapons";
import { Obj } from "../../engine/obj";
import type { Movable, ThrownThing } from "../../engine/movable";
import { ALL_DIRS } from "@vmstation/shared";
import { pick, prob, rand } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;

export class Megafauna extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/megafauna";
  /** Only the last of its kind to die counts the kill (Legion's splits) */
  elimination = false;
  /** A real one, that counts its kill and has a GPS signal */
  trueSpawn = true;
  /** ex_act(): brute damage by severity, and nothing thrown about or gibbed */
  override exAct(severity: number) {
    switch (severity) {
      case 1:
        this.adjustBruteLoss(250);
        break;
      case 2:
        this.adjustBruteLoss(100);
        break;
      case 3:
        this.adjustBruteLoss(50);
        break;
    }
  }
  angerModifier = 0;
  /** No attacks (melee or special) until this world.time */
  recoveryTime = 0;
  override initialize() {
    super.initialize();
    this.lightRange = this.lightRange || 3;
    this.traits.add(Trait.NoTeleport, "megafauna");
  }
  setRecoveryTime(ds: number) {
    this.recoveryTime = world.time + ds;
    this.rangedCooldown = world.time + ds;
  }
  /** crusher_loot: dropped in place of the loot when crushers did most of the work */
  crusherLoot: unknown = null;
  /** The cheese check, and spawn_crusher_loot() on a crusher kill */
  override death(gibbed = false) {
    if (this.health > 0) return;
    const crusherDamage = (this as Living & { crusherDamageTotal?: number }).crusherDamageTotal ?? 0;
    let crusherKill = false;
    if (crusherDamage && this.crusherLoot && crusherDamage >= this.maxHealth * 0.6) {
      this.loot = this.crusherLoot;
      crusherKill = true;
    }
    if (this.trueSpawn && !this.elimination) SSblackbox.recordFeedback(FeedbackType.Tally, crusherKill ? "megafauna_kills_crusher" : "megafauna_kills", 1, String(resolvedVars(this.type).name));
    super.death(gibbed);
  }
  override gib() {
    if (this.health > 0) return;
    super.gib();
  }
  override attackTarget(t: Living): void {
    if (this.recoveryTime >= world.time) return;
    if (t.stat === Stat.Dead) {
      this.devour(t);
      return;
    }
    super.attackTarget(t);
    // A free special attack when it lands a hit
    if (!this.client && this.ranged && this.rangedCooldown <= world.time) this.openFire(t);
  }
  /** Players: bite the living, eat the dead */
  override unarmedAttack(target: Atom, proximity: boolean) {
    if (this.recoveryTime >= world.time) return;
    if (target instanceof Living && target.stat === Stat.Dead) {
      this.devour(target);
      return;
    }
    return super.unarmedAttack(target, proximity);
  }
  /** Players clicking far away: the special attack */
  override rangedAttack(target: Atom) {
    if (this.ranged && this.rangedCooldown <= world.time && this.stat === Stat.Conscious) this.openFire(target);
  }
  devour(l: Living) {
    if (l.destroyed) return false;
    this.visibleMessage(`<span class='danger'>${e(this.name)} devours ${e(l.name)}!</span>`, `<span class='userdanger'>You feast on ${e(l.name)}, restoring your health!</span>`);
    // NPC monsters won't heal while on station
    if (this.z !== world.stationZ || this.client) this.adjustBruteLoss(-l.maxHealth / 2);
    l.gib();
    return true;
  }
  /** Something to do every tick while dead or alive (SLEEP_CHECK_DEATH: stop when we die) */
  alive() {
    return !this.destroyed && this.stat !== Stat.Dead;
  }
  later(ds: number, fn: () => void) {
    this.addTimer(() => {
      if (this.alive()) fn();
    }, ds);
  }
}

/** getline(): the turfs from a to b, not counting a */
function lineTurfs(from: Turf, to: Turf): Turf[] {
  const out: Turf[] = [];
  let x = from.x, y = from.y;
  const dx = Math.abs(to.x - x), dy = Math.abs(to.y - y);
  const sx = x < to.x ? 1 : -1, sy = y < to.y ? 1 : -1;
  let err = dx - dy;
  while (x !== to.x || y !== to.y) {
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
    const t = world.turfAt(x, y, from.z);
    if (!t) break;
    out.push(t);
  }
  return out;
}

/** Lava that cools back to rock (temp_visual/lava_warning) */
function lavaWarning(t: Turf, resetDs = 30) {
  if (t.density) return;
  const warn = world.spawn<Atom>("/obj/effect/temp_visual/lava_warning", t);
  warn.addTimer?.(() => {
    warn.qdel();
    const turf = world.turfAt(t.x, t.y, t.z);
    if (!turf || turf.density) return;
    const original = turf.type;
    // Anything standing here when it melts gets burned
    for (const c of turf.contents) if (c instanceof Living) c.adjustFireLoss(10);
    const lava = turf.changeTurf("/turf/open/lava/smooth");
    lava.addTimer?.(() => {
      const now = world.turfAt(t.x, t.y, t.z);
      if (now?.type === "/turf/open/lava/smooth") now.changeTurf(original);
    }, resetDs * 10);
  }, 10);
}

export class AshDrake extends Megafauna {
  override type = "/mob/living/simple_animal/hostile/megafauna/dragon";
  swooping = false;
  override exAct(severity: number) {
    if (severity === EXPLODE_LIGHT) return;
    super.exAct(severity);
  }
  override openFire(t: Atom) {
    if (this.swooping) return;
    this.angerModifier = Math.max(0, Math.min(20, (this.maxHealth - this.health) / 50));
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    if (prob(15 + this.angerModifier)) this.lavaSwoop(t);
    else if (prob(10 + this.angerModifier)) {
      if (this.health < this.maxHealth * 0.5) this.massFire();
      else this.fireCone(t);
    } else this.fireCone(t);
  }
  /** Three lines of fire at the target, 40 degrees apart. Half the time, fireballs rain down too */
  fireCone(at: Atom | null = this.target, meteors = true) {
    if (!at) return;
    this.playSound("sound/magic/fireball.ogg", 200, true);
    if (prob(50) && meteors) this.fireRain(at);
    const angle = (Math.atan2(at.y - this.y, at.x - this.x) * 180) / Math.PI;
    for (const off of [-40, 0, 40]) this.fireLine(this.lineTarget(angle + off, 15));
  }
  lineTarget(angleDeg: number, range: number): Turf[] {
    const from = this.getTurf();
    if (!from) return [];
    const r = (angleDeg * Math.PI) / 180;
    let end = from;
    for (let i = 1; i <= range; i++) {
      const t = world.turfAt(Math.round(this.x + Math.cos(r) * i), Math.round(this.y + Math.sin(r) * i), this.z);
      if (!t) break;
      end = t;
    }
    return lineTurfs(from, end);
  }
  /** dragon_fire_line(): fire runs down the line a tile at a time until it hits a wall */
  fireLine(turfs: Turf[]) {
    const hit = new Set<Living>();
    turfs.forEach((t, i) => {
      this.addTimer(() => {
        if (turfs.slice(0, i + 1).some((x) => x.density)) return;
        const fire = world.spawn<Atom>("/obj/effect/hotspot", t);
        fire.addTimer?.(() => fire.qdel(), 20);
        world.events.emit("heatSource", t, 700);
        for (const c of t.contents) {
          if (!(c instanceof Living) || c === this || hit.has(c)) continue;
          hit.add(c);
          c.adjustFireLoss(20);
          c.toChat(`<span class='userdanger'>You're hit by ${e(this.name)}'s fire breath!</span>`);
        }
      }, Math.round(i * 1.5));
    });
  }
  /** Fireballs land on about one tile in nine around the target */
  fireRain(at: Atom) {
    at.visibleMessage("<span class='boldwarning'>Fire rains from the sky!</span>");
    for (const t of world.turfsInRange(at, 9)) {
      if (!prob(11) || t.density) continue;
      const mark = world.spawn<Atom>("/obj/effect/temp_visual/target", t);
      mark.addTimer?.(() => {
        mark.qdel();
        const fire = world.spawn<Atom>("/obj/effect/hotspot", t);
        fire.addTimer?.(() => fire.qdel(), 20);
        for (const c of t.contents) if (c instanceof Living) {
          c.adjustFireLoss(rand(10, 20));
          c.toChat("<span class='userdanger'>You're hit by a fireball!</span>");
        }
      }, 15);
    }
  }
  lavaPools(at: Atom, amount: number) {
    at.visibleMessage("<span class='boldwarning'>Lava starts to pool up around you!</span>");
    for (let i = 0; i < amount; i++) {
      this.later(Math.round(i * 0.8), () => {
        const t = pick([...world.turfsInRange(at, 1)]);
        if (t) lavaWarning(t, 60);
      });
    }
  }
  /** Twelve lines of fire in a spiral, three times */
  massFire(spirals = 12, range = 15, times = 3) {
    for (let i = 0; i < times; i++) {
      this.later(i * 25, () => {
        this.setRecoveryTime(50);
        this.playSound("sound/magic/fireball.ogg", 200, true);
        const inc = 360 / spirals;
        for (let j = 1; j <= spirals; j++) this.fireLine(this.lineTarget(j * inc + i * (inc / 2), range));
      });
    }
  }
  lavaSwoop(t: Atom) {
    const hurt = this.health < this.maxHealth * 0.5;
    if (!hurt) this.lavaPools(t, 30);
    this.swoop(t, hurt ? 60 : 40, () => {
      this.fireCone();
      if (hurt) {
        this.lavaPools(t, 30);
        this.later(10, () => this.fireCone());
        this.later(20, () => this.fireCone());
      }
    });
  }
  /** Up into the sky (untouchable), a shadow tracks the target, then it slams down on that spot */
  swoop(t: Atom, cooldown: number, after?: () => void) {
    if (this.stat !== Stat.Conscious || this.swooping) return;
    this.swooping = true;
    this.visibleMessage(`<span class='boldwarning'>${e(this.name)} swoops up high!</span>`);
    this.density = false;
    this.alpha = 0;
    this.traits.add("godmode" as never);
    const landAt = () => (t.destroyed ? this.getTurf() : t.getTurf());
    this.later(20, () => {
      const spot = landAt();
      if (spot) {
        const shadow = world.spawn<Atom>("/obj/effect/temp_visual/dragon_swoop", spot);
        shadow.addTimer?.(() => shadow.qdel(), 10);
      }
    });
    this.later(30, () => {
      const spot = landAt();
      if (spot) this.forceMove(spot);
      this.alpha = 255;
      this.traits.delete("godmode" as never);
      this.density = true;
      this.swooping = false;
      this.playSound("sound/effects/meteorimpact.ogg", 200, true);
      for (const p of world.players) if (p.mob && p.mob.z === this.z && Math.max(Math.abs(p.mob.x - this.x), Math.abs(p.mob.y - this.y)) <= 7) p.sendFx?.({ kind: "shake", duration: 1500 });
      for (const m of world.mobsInView(this, 1)) {
        if (!(m instanceof Living) || m === this) continue;
        if (m.stat !== Stat.Conscious) {
          this.visibleMessage(`<span class='warning'>${e(this.name)} slams down on ${e(m.name)}, crushing them!</span>`);
          m.gib();
          continue;
        }
        m.adjustBruteLoss(75);
        if (m.destroyed) continue;
        const dir = m.getTurf() === this.getTurf() ? pick(ALL_DIRS) : dirBetween(this, m);
        let dest = m.getTurf();
        for (let i = 0; i < 3 && dest; i++) dest = dest.getStep(dir) ?? dest;
        if (dest) m.throwAt(dest, 3, 1, this);
        this.visibleMessage(`<span class='warning'>${e(m.name)} is thrown clear of ${e(this.name)}!</span>`);
      }
      this.setRecoveryTime(cooldown);
      after?.();
    });
  }
}

const combatShoot = (type: string, from: Turf, at: Atom, firer: null) => combatHooks.fireProjectile?.(type, from, at, firer);

function dirBetween(a: Atom, b: Atom) {
  const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
  return (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || 2;
}

registerType("/mob/living/simple_animal/hostile/megafauna", Megafauna);
registerType("/mob/living/simple_animal/hostile/megafauna/dragon", AshDrake);

// ---- the colossus: a bullet hell. Sleeping carp users who'd deflect it all make it angry ----
export class Colossus extends Megafauna {
  override type = "/mob/living/simple_animal/hostile/megafauna/colossus";
  baseMoveDelay = 10;
  override initialize() {
    super.initialize();
    this.baseMoveDelay = this.moveToDelay;
  }
  enrage(t: Atom | null) {
    return t instanceof Human && martialArtOf(t)?.id === "sleeping_carp";
  }
  override openFire(t: Atom) {
    this.angerModifier = Math.max(0, Math.min(20, (this.maxHealth - this.health) / 50));
    this.rangedCooldown = world.time + 120;
    if (this.enrage(t)) {
      if (this.moveToDelay === this.baseMoveDelay) this.visibleMessage(`<span class='colossus'>"<b>You can't dodge.</b>"</span>`);
      this.rangedCooldown = world.time + 30;
      this.telegraph();
      this.dirShots([...ALL_DIRS]);
      this.moveToDelay = 3;
      return;
    }
    this.moveToDelay = this.baseMoveDelay;
    if (prob(20 + this.angerModifier)) this.selectSpiralAttack();
    else if (prob(20)) this.randomShots();
    else if (prob(70)) this.blast(t);
    else this.alternatingDirShots();
  }
  telegraph() {
    for (const p of world.players) {
      const m = p.mob;
      if (m && m.z === this.z && Math.max(Math.abs(m.x - this.x), Math.abs(m.y - this.y)) <= 10) {
        p.sendFx?.({ kind: "shake", duration: 400 });
        p.sendFx?.({ kind: "flash", duration: 100, color: "#C80000" } as never);
      }
    }
    this.playSound("sound/magic/clockwork/narsie_attack.ogg", 200, true);
  }
  /** A colossus bolt at a turf, or at a BYOND angle (0 = north, clockwise) */
  shootProjectile(marker: Turf | null, angle?: number) {
    const from = this.getTurf();
    if (!from || (angle === undefined && (!marker || marker === from))) return;
    const p = world.spawn<Projectile>("/obj/item/projectile/colossus", null);
    p.fire(from, marker ?? from, this);
    if (angle !== undefined) p.setAngle(angle);
    if (this.target) p.original = this.target;
  }
  dirShots(dirs: number[]) {
    this.playSound("sound/magic/clockwork/invoke_general.ogg", 200, true);
    for (const d of dirs) this.shootProjectile(this.getTurf()?.getStep(d) ?? null);
  }
  alternatingDirShots() {
    this.rangedCooldown = world.time + 40;
    const diag = [5, 6, 9, 10], card = [1, 2, 4, 8];
    [diag, card, diag, card].forEach((dirs, i) => this.later(i * 10, () => this.dirShots(dirs)));
  }
  selectSpiralAttack() {
    this.telegraph();
    if (this.health < this.maxHealth / 3) {
      this.visibleMessage(`<span class='colossus'>"<b>Die.</b>"</span>`);
      this.later(10, () => {
        this.spiralShoot(false);
        this.spiralShoot(true);
      });
      return;
    }
    this.visibleMessage(`<span class='colossus'>"<b>Judgement.</b>"</span>`);
    this.spiralShoot(prob(50));
  }
  /** 80 bolts sweeping round in 22.5 degree steps */
  spiralShoot(negative: boolean, counterStart = 8) {
    let counter = counterStart;
    for (let i = 0; i < 80; i++) {
      counter += negative ? -1 : 1;
      if (counter > 16) counter = 1;
      if (counter < 1) counter = 16;
      const angle = counter * 22.5;
      this.later(i, () => {
        this.shootProjectile(null, angle);
        this.playSound("sound/magic/clockwork/invoke_general.ogg", 20, true);
      });
    }
  }
  randomShots() {
    this.rangedCooldown = world.time + 30;
    this.playSound("sound/magic/clockwork/invoke_general.ogg", 300, true);
    const here = this.getTurf();
    for (const t of world.turfsInRange(this, 12)) if (t !== here && prob(5)) this.shootProjectile(t);
  }
  /** A shotgun spread of six at the target */
  blast(t: Atom | null = this.target) {
    this.rangedCooldown = world.time + 20;
    const tt = t?.getTurf();
    if (!tt) return;
    this.playSound("sound/magic/clockwork/invoke_general.ogg", 200, true);
    const angle = ((Math.atan2(tt.x - this.x, tt.y - this.y) * 180) / Math.PI + 360) % 360;
    for (const off of [12.5, 7.5, 2.5, -2.5, -7.5, -12.5]) this.shootProjectile(tt, angle + off);
  }
}

registerType("/mob/living/simple_animal/hostile/megafauna/colossus", Colossus);

// ---- Bubblegum: charges, blood pools, and the hands that come out of them ----
const BLOOD = "/obj/effect/decal/cleanable/blood";
export class Bubblegum extends Megafauna {
  override type = "/mob/living/simple_animal/hostile/megafauna/bubblegum";
  charging = false;
  /** Puny mortals: a light blast does nothing, anything stronger hits as a light one */
  override exAct(severity: number) {
    if (severity >= EXPLODE_LIGHT) return;
    super.exAct(EXPLODE_LIGHT);
  }
  enrageTill = 0;
  enrageTime = 70;
  baseMoveDelay = 10;
  override initialize() {
    super.initialize();
    this.baseMoveDelay = this.moveToDelay;
  }
  get smash() {
    return this.health <= this.maxHealth * 0.5;
  }
  isHallucination() {
    return this.isType("/mob/living/simple_animal/hostile/megafauna/bubblegum/hallucination");
  }
  override openFire(t: Atom) {
    if (this.charging) return;
    this.angerModifier = Math.max(0, Math.min(20, (this.maxHealth - this.health) / 60));
    this.enrageTime = 70 * Math.max(0.5, Math.min(1, this.angerModifier / 20));
    this.rangedCooldown = world.time + 50;
    if (!this.tryBloodAttack() || prob(25 + this.angerModifier)) this.bloodWarp();
    if (!this.smash) this.tripleCharge();
    else if (prob(50 + this.angerModifier)) this.hallucinationCharge();
    else this.surroundWithHallucinations();
  }
  /** Bubblegum bleeds wherever it goes, and its footsteps shake the ground */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.isHallucination()) return;
    if (dir && this.loc?.isTurf()) world.spawn(`${BLOOD}/bubblegum`, this.loc);
    this.playSound("sound/effects/meteorimpact.ogg", 200, true);
  }
  tripleCharge() {
    this.charge(this.target, 6);
    this.later(13, () => this.charge(this.target, 4));
    this.later(24, () => this.charge(this.target, 2));
    this.setRecoveryTime(15);
  }
  /** Rev up, then barrel past the target, trampling whatever it hits */
  charge(at: Atom | null, delay = 3, chargepast = 2) {
    const tt = at?.getTurf();
    if (!tt || this.charging) return;
    const dir = dirBetween(this, tt);
    let end: Turf = tt;
    for (let i = 0; i < chargepast; i++) end = end.getStep(dir) ?? end;
    const mark = world.spawn<Atom>("/obj/effect/temp_visual/dragon_swoop/bubblegum", end);
    mark.addTimer?.(() => mark.qdel(), 10);
    this.charging = true;
    this.dir = dir;
    this.later(delay, () => {
      const steps = Math.max(Math.abs(end.x - this.x), Math.abs(end.y - this.y));
      const hit = new Set<Living>();
      for (let i = 0; i < steps; i++) {
        this.later(i, () => {
          const next = this.getTurf()?.getStep(dirBetween(this, end));
          if (!next) return;
          const victim = next.contents.find((c): c is Living => c instanceof Living && c !== this && !hit.has(c) && !(c instanceof Bubblegum));
          if (victim) {
            hit.add(victim);
            victim.visibleMessage(`<span class='danger'>${e(this.name)} slams into ${e(victim.name)}!</span>`, `<span class='userdanger'>${e(this.name)} tramples you into the ground!</span>`);
            this.forceMove(next);
            victim.adjustBruteLoss(this.isHallucination() ? 15 : 30);
            this.playSound("sound/effects/meteorimpact.ogg", 100, true);
          } else if (next.density || next.contents.some((c) => c.density && !(c instanceof Living))) {
            for (const c of next.contents) if (c.density) (c as Atom & { exAct?(s: number): void }).exAct?.(2);
          } else this.step(dirBetween(this, end));
        });
      }
      this.later(steps + 1, () => {
        this.tryBloodAttack();
        this.charging = false;
        if (this.isHallucination()) this.qdel();
      });
    });
  }
  pools(at: Atom, range: number) {
    return [...world.inRange(at, range)].filter((a) => a.isType(BLOOD) && world.inView(at, a, range));
  }
  mobsOnBlood(): Living[] {
    return world.mobsInView(this, this.visionRange).filter((m): m is Living => m instanceof Living && m !== this && !(m instanceof Bubblegum) && this.pools(m, 0).length > 0);
  }
  tryBloodAttack() {
    if (this.isHallucination()) return false;
    const targets = this.mobsOnBlood();
    if (!targets.length) return false;
    for (const t of targets.slice(0, 2)) {
      const turf = t.getTurf();
      if (!turf) continue;
      if (t.stat !== Stat.Conscious || prob(10)) this.bloodGrab(turf);
      else this.bloodSmack(turf);
    }
    return true;
  }
  /** A hand claws up out of the blood */
  bloodSmack(t: Turf) {
    const hand = world.spawn<Atom>(`/obj/effect/temp_visual/bubblegum_hands/${pick(["rightsmack", "leftsmack"])}`, t);
    hand.addTimer?.(() => hand.qdel(), 7);
    this.later(4, () => {
      for (const c of t.contents) {
        if (!(c instanceof Living) || c instanceof Bubblegum) continue;
        c.toChat(`<span class='userdanger'>${e(this.name)} rends you!</span>`);
        this.playSound(this.attackSound ?? "sound/magic/demon_attack1.ogg", 100, true);
        c.applyDamage(10, "brute", pick(["head", "chest", "r_arm", "l_arm", "r_leg", "l_leg"]), c.getArmor("chest", "melee"));
      }
    });
  }
  /** The helpless get dragged through the blood to it, and eaten */
  bloodGrab(t: Turf) {
    const hand = world.spawn<Atom>(`/obj/effect/temp_visual/bubblegum_hands/${pick(["rightpaw", "leftpaw"])}`, t);
    hand.addTimer?.(() => hand.qdel(), 7);
    this.later(6, () => {
      for (const c of t.contents) {
        if (!(c instanceof Living) || c instanceof Bubblegum || c.stat === Stat.Conscious) continue;
        c.toChat(`<span class='userdanger'>${e(this.name)} drags you through the blood!</span>`);
        t.playSound("sound/magic/enter_blood.ogg", 100, true);
        const dest = this.getTurf()?.getStep(this.dir) ?? this.getTurf();
        c.forceMove(dest);
        this.playSound("sound/magic/exit_blood.ogg", 100, true);
        this.later(2, () => this.devour(c));
      }
    });
  }
  /** Sink into a pool of blood, spring out of one near the target, and get angry */
  bloodWarp() {
    const t = this.target;
    if (!t || this.adjacent(t) || !this.pools(this, 1).length) return false;
    const near = this.pools(t, 5);
    const tooClose = new Set(this.pools(t, 4));
    const options = near.filter((p) => !tooClose.has(p));
    if (!options.length) return false;
    const pool = pick(options);
    this.visibleMessage(`<span class='danger'>${e(this.name)} sinks into the blood...</span>`);
    this.playSound("sound/magic/enter_blood.ogg", 100, true);
    this.forceMove(pool.getTurf());
    this.playSound("sound/magic/exit_blood.ogg", 100, true);
    this.visibleMessage("<span class='danger'>And springs back out!</span>");
    this.bloodEnrage();
    return true;
  }
  bloodEnrage() {
    if (this.enrageTill + this.enrageTime * 2 > world.time) return;
    this.enrageTill = world.time + this.enrageTime;
    this.moveToDelay = 3.75;
    this.color = "#950A0A";
    this.addTimer(() => {
      this.moveToDelay = this.baseMoveDelay;
      this.color = null;
    }, this.enrageTime);
  }
  /** Copies of Bubblegum appear in a ring around the target and charge in */
  chargeAround(times = 4, delay = 6, chargepast = 0, useOriginal = true, radius = times) {
    const t = this.target?.getTurf();
    if (!t) return;
    const start = rand(1, 360);
    let placed = false;
    for (let i = 1; i <= times; i++) {
      const ang = ((start + (360 / times) * i) * Math.PI) / 180;
      const place = world.turfAt(Math.round(t.x + Math.cos(ang) * radius), Math.round(t.y + Math.sin(ang) * radius), t.z);
      if (!place) continue;
      if (!placed && useOriginal) {
        this.forceMove(place);
        placed = true;
        continue;
      }
      const ghost = world.spawn<Bubblegum>("/mob/living/simple_animal/hostile/megafauna/bubblegum/hallucination", place);
      ghost.charge(t, delay, chargepast);
    }
    if (useOriginal) this.charge(t, delay, chargepast);
  }
  hallucinationCharge() {
    if (!this.smash || prob(33)) {
      this.chargeAround(6, 8);
      this.setRecoveryTime(10);
    } else {
      this.chargeAround(4, 9);
      this.later(12, () => this.chargeAround(4, 8));
      this.later(24, () => this.chargeAround(4, 7));
      this.later(36, () => this.tripleCharge());
      this.setRecoveryTime(20);
    }
  }
  surroundWithHallucinations() {
    for (let i = 0; i < 5; i++) {
      this.later(i * 7, () => {
        this.chargeAround(2, 8, 2, false, 4);
        if (this.target) this.charge(this.target, 6);
      });
    }
    this.setRecoveryTime(20);
  }
}
/** A hallucinated Bubblegum: it charges once, does half damage, and is gone */
export class BubblegumHallucination extends Bubblegum {
  override type = "/mob/living/simple_animal/hostile/megafauna/bubblegum/hallucination";
  override initialize() {
    super.initialize();
    this.traits.add("godmode" as never);
    this.addTimer(() => this.qdel(), 100);
  }
  override aiTick() {}
}

registerType("/mob/living/simple_animal/hostile/megafauna/bubblegum", Bubblegum);
registerType("/mob/living/simple_animal/hostile/megafauna/bubblegum/hallucination", BubblegumHallucination);

// ---- Legion: a swarm of skulls that splits in three when "killed" ----
export class LegionBoss extends Megafauna {
  override type = "/mob/living/simple_animal/hostile/megafauna/legion";
  size = 3;
  charging = false;
  override openFire(t: Atom) {
    if (this.charging) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    const roll = rand(0, 4); // larger skulls use more attacks
    if (roll <= 2) this.createSkull(t);
    else if (roll === 3) this.chargeTarget(t);
    else this.createTurrets();
  }
  createSkull(t: Atom) {
    const skull = world.spawn<HostileAnimal>("/mob/living/simple_animal/hostile/asteroid/hivelordbrood/legion", this.getTurf());
    skull.faction = [...this.faction];
    if (t instanceof Living) skull.target = t;
  }
  /** Spins up, then hurls itself at the target */
  chargeTarget(t: Atom) {
    this.visibleMessage(`<span class='warning'><b>${e(this.name)} charges!</b></span>`);
    this.ranged = 0;
    this.retreatDistance = 0;
    this.minimumDistance = 0;
    this.charging = true;
    this.later(60, () => {
      this.ranged = 1;
      this.retreatDistance = 5;
      this.minimumDistance = 5;
      this.charging = false;
    });
    if (!(t instanceof Living) || t.stat !== Stat.Dead) {
      this.later(20, () => {
        const dest = t.getTurf();
        if (!dest) return;
        this.playSound("sound/weapons/sonic_jackhammer.ogg", 50, true);
        this.throwAt(dest, 7, 1, this);
      });
    }
  }
  /** throw_impact(): extra damage, scaled by size, and a shove */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hit, TT);
    if (hit instanceof Living) {
      this.playSound(this.attackSound ?? "sound/weapons/bite.ogg", 100, true);
      hit.applyDamage((22 * this.size) / 2, "brute");
      // The knockback, as in the original, gives no speed, so it never happens
      const dest = this.getTurf()?.getStep(dirBetween(this, hit));
      if (dest) hit.safeThrowAt(dest, 2, 0);
    }
    return caught;
  }
  /** A few skull turrets nearby that aim a tracer, then fire a beam down it */
  createTurrets(minimum = 2, maximum = this.size * 2) {
    this.playSound("sound/magic/RATTLEMEBONES.ogg", 100, true);
    const spots = [...world.turfsInRange(this, 4)].filter((t) => t !== this.getTurf() && !t.density && !t.contents.some((c) => c.density) && world.inView(this, t, 4));
    for (let n = rand(minimum, Math.max(minimum, maximum)); n > 0 && spots.length; n--) {
      const spot = spots.splice(rand(0, spots.length - 1), 1)[0];
      const turret = world.spawn<Atom>("/obj/structure/legionturret", spot);
      turret.addTimer?.(() => {
        const prey = world.mobsInView(turret, 9).find((m) => m instanceof Living && m.stat === Stat.Conscious && !(m instanceof Megafauna) && !(m as HostileAnimal).faction?.includes?.("mining"));
        const aim = prey?.getTurf() ?? turret.getTurf()?.getStep(pick([1, 2, 4, 8]));
        if (!aim) return;
        turret.playSound("sound/machines/airlockopen.ogg", 100, true);
        turret.addTimer?.(() => {
          const from = turret.getTurf();
          if (from) combatShoot("/obj/item/projectile/beam/legion", from, aim, null);
          turret.playSound("sound/effects/bin_close.ogg", 100, true);
          turret.addTimer?.(() => turret.qdel(), 5);
        }, 8);
      }, 18);
    }
  }
  override attackTarget(t: Living) {
    super.attackTarget(t);
    // An unconscious victim becomes a small legion
    if (t instanceof Human && t.stat === Stat.Unconscious) {
      const skull = world.spawn<Atom & { infest(h: Human): void }>("/mob/living/simple_animal/hostile/asteroid/hivelordbrood/legion", this.getTurf());
      skull.infest(t);
    }
  }
  override elimination = true;
  /** The legion behind the gate: hurting it while the gate's closed opens it (no cheesing) */
  override adjustBruteLoss(amount: number, update = true) {
    if (this.trueSpawn && amount !== 0) world.events.emit("legionDamaged");
    return super.adjustBruteLoss(amount, update);
  }
  override adjustFireLoss(amount: number, update = true) {
    if (this.trueSpawn && amount !== 0) world.events.emit("legionDamaged");
    return super.adjustFireLoss(amount, update);
  }
  override death(gibbed = false) {
    if (this.health > 0 || this.stat === Stat.Dead) return;
    if (this.split()) return;
    // What loot it drops: the last of them leaves the staff, the others a chance at a tendril chest
    const lastLegion = ![...world.mobs].some((m) => m instanceof LegionBoss && m !== this);
    if (lastLegion) {
      this.loot = ["/obj/item/staff/storm"];
      this.elimination = false;
    } else if (prob(20)) {
      this.loot = ["/obj/structure/closet/crate/necropolis/tendril"];
      if (!this.trueSpawn) this.loot = null;
    }
    super.death(gibbed);
  }
  /** Three of them now, each a size smaller */
  split() {
    this.size--;
    if (this.size < 1) return false;
    const max = this.size >= 3 ? this.maxHealth : this.size === 2 ? 350 : 200;
    this.maxHealth = max;
    this.adjustBruteLoss(-this.getBruteLoss());
    this.adjustFireLoss(-this.getFireLoss());
    if (this.size === 1) {
      this.icon = "icons/mob/lavaland/lavaland_monsters.dmi";
      this.pixelX = this.pixelY = 0;
    } else if (this.size === 2) {
      this.icon = "icons/mob/lavaland/64x64megafauna.dmi";
      this.pixelX = -16;
      this.pixelY = -8;
    }
    this.visibleMessage("<span class='boldannounce'>This is getting out of hands. Now there are three of them!</span>");
    for (let i = 0; i < 2; i++) {
      const l = world.spawn<LegionBoss>("/mob/living/simple_animal/hostile/megafauna/legion", this.getTurf());
      l.maxHealth = this.maxHealth;
      l.trueSpawn = false;
      l.size = this.size;
      l.icon = this.icon;
      l.pixelX = this.pixelX;
      l.pixelY = this.pixelY;
      l.faction = [...this.faction];
      l.target = this.target;
      l.updateHealth();
    }
    this.updateHealth();
    return true;
  }
}

registerType("/mob/living/simple_animal/hostile/megafauna/legion", LegionBoss);

// ---- the blood-drunk miner: dashes about, shoots a kinetic accelerator, and butchers the dead to heal ----
const MINER_DASH_RANGE = 4;
export class BloodDrunkMiner extends Megafauna {
  override type = "/mob/living/simple_animal/hostile/megafauna/blood_drunk_miner";
  dashing = false;
  dashCooldown = 0;
  guidance = false;
  override initialize() {
    super.initialize();
    this.guidance = this.isType("/mob/living/simple_animal/hostile/megafauna/blood_drunk_miner/guidance");
    if (!this.projectiletype) this.projectiletype = "/obj/item/projectile/kinetic/miner";
  }
  dist(a: Atom) {
    return Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y));
  }
  override openFire(t: Atom) {
    if (this.dist(t) > MINER_DASH_RANGE && this.dashCooldown <= world.time) {
      this.dash(t);
      this.shootKa(t);
    } else this.shootKa(t);
  }
  shootKa(t: Atom) {
    if (this.rangedCooldown > world.time || this.dist(t) > MINER_DASH_RANGE || this.adjacent(t)) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    this.visibleMessage(`<span class='danger'>${e(this.name)} fires the proto-kinetic accelerator!</span>`);
    this.faceAtom(t);
    this.shoot(t);
  }
  /** A quick dash to an open tile at least four away that's no further from the target, never into lava or a chasm */
  dash(t: Atom | null) {
    if (world.time < this.dashCooldown) return false;
    const own = this.getTurf();
    if (!own) return false;
    const selfDist = t ? Math.max(Math.abs(t.x - own.x), Math.abs(t.y - own.y)) : 0;
    const spots = [...world.turfsInRange(this, MINER_DASH_RANGE)].filter((o) => {
      if (o.density || o.isType("/turf/open/lava") || o.isType("/turf/open/chasm") || o.contents.some((c) => c.density)) return false;
      if (Math.max(Math.abs(o.x - own.x), Math.abs(o.y - own.y)) < MINER_DASH_RANGE) return false;
      if (t && Math.max(Math.abs(t.x - o.x), Math.abs(t.y - o.y)) > selfDist) return false;
      return world.lineOfSight(own, o);
    });
    if (!spots.length) return false;
    const dest = pick(spots);
    this.dashCooldown = world.time + 15;
    this.dashing = true;
    this.alpha = 0;
    this.playSound("sound/weapons/punchmiss.ogg", 40, true);
    this.later(2, () => {
      this.forceMove(dest);
      this.alpha = 255;
      this.dashing = false;
    });
    return true;
  }
  override exAct(severity: number) {
    if (this.dash(this.target)) return;
    super.exAct(severity);
  }
  /** Butcher the dead to heal; otherwise a cleaving saw swing */
  override attackTarget(t: Living) {
    if (this.recoveryTime >= world.time || t.destroyed) return;
    this.faceAtom(t);
    if (t.stat === Stat.Dead) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} butchers ${e(t.name)}!</span>`, `<span class='userdanger'>You butcher ${e(t.name)}, restoring your health!</span>`);
      if (this.z !== world.stationZ || this.client) this.adjustBruteLoss(-(this.guidance ? t.maxHealth : t.maxHealth * 0.5));
      t.gib();
      return;
    }
    super.attackTarget(t);
    if (this.guidance) this.adjustBruteLoss(-2);
  }
  override death(gibbed = false) {
    if (this.stat !== Stat.Dead && this.health <= 0) {
      const fx = world.spawn<Atom>("/obj/effect/temp_visual/dir_setting/miner_death", this.getTurf());
      fx.dir = this.dir;
      fx.addTimer?.(() => fx.qdel(), 20);
    }
    super.death(gibbed);
  }
}

registerType("/mob/living/simple_animal/hostile/megafauna/blood_drunk_miner", BloodDrunkMiner);

// ---- the Hierophant: vortex blasts that go off a moment after they appear ----
/** temp_visual/hierophant/blast: appears, waits 0.6s, then sears whoever is standing there */
function vortexBlast(t: Turf | null, caster: Atom | null, damage = 10) {
  if (!t) return;
  if (t.isType("/turf/closed/mineral")) (t as Turf & { gets_drilled?(u: unknown): void }).gets_drilled?.(null);
  const turf = world.turfAt(t.x, t.y, t.z);
  if (!turf || turf.density) return;
  const fx = world.spawn<Atom>("/obj/effect/temp_visual/hierophant/blast", turf);
  turf.playSound("sound/magic/blind.ogg", 125, true);
  fx.addTimer?.(() => {
    for (const c of turf.contents) {
      if (!(c instanceof Living) || c === caster || c.stat === Stat.Dead) continue;
      c.client?.sendFx?.({ kind: "flash", duration: 100, color: "#660099" } as never);
      c.playSound("sound/weapons/sear.ogg", 50, true);
      c.visibleMessage(`<span class='danger'>${e(c.name)} is struck by a vortex blast!</span>`, "<span class='userdanger'>You're struck by a vortex blast!</span>");
      c.adjustFireLoss(damage);
    }
    fx.addTimer?.(() => fx.qdel(), 3);
  }, 6);
}

/** temp_visual/hierophant/wall: the arena's walls, for ten seconds. Only the Hierophant (and whatever's dragging
 * it, and its own blasts) get through */
export class HierophantWall extends Obj {
  override type = "/obj/effect/temp_visual/hierophant/wall";
  override density = true;
  override anchored = true;
  caster: Atom | null = null;
  override initialize() {
    super.initialize();
    this.lightRange = 1.4;
    this.addTimer(() => this.qdel(), 100);
  }
  override canPass(mover: Movable) {
    const c = this.caster;
    if (!c || c.destroyed) return false;
    if (mover === (c as Atom & { pulledBy?: Atom | null }).pulledBy) return true;
    if (mover instanceof Projectile && mover.firer === c) return true;
    return mover === c;
  }
}
registerType("/obj/effect/temp_visual/hierophant/wall", HierophantWall);

export class Hierophant extends Megafauna {
  override type = "/mob/living/simple_animal/hostile/megafauna/hierophant";
  burstRange = 3;
  beamRange = 5;
  chaserSpeed = 3;
  chaserCooldown = 0;
  blinking = false;
  /** arena_cooldown: 20 seconds between arenas */
  arenaCooldown = 0;
  calculateRage() {
    this.angerModifier = Math.max(0, Math.min(50, (this.maxHealth - this.health) / 42));
    this.burstRange = 3 + Math.round(this.angerModifier * 0.08);
    this.beamRange = 5 + Math.round(this.angerModifier * 0.12);
  }
  override openFire(t: Atom) {
    if (this.blinking) return;
    this.calculateRage();
    const crossCounter = 1 + Math.round(this.angerModifier * 0.12);
    this.rangedCooldown = world.time + Math.max(5, this.rangedCooldownTime - this.angerModifier * 0.75);
    this.chaserSpeed = Math.max(1, 3 - this.angerModifier * 0.04);
    const dist = Math.max(Math.abs(t.x - this.x), Math.abs(t.y - this.y));
    // Outside its home arena, the target gets one built around them (and it blinks in if it's too far)
    this.arenaTrap(t);
    if (dist >= 11) return this.blink(t);
    if (t instanceof Living && t.stat === Stat.Dead && dist > 2) return this.blink(t);
    if (prob(this.angerModifier * 0.75)) {
      const options: (() => void)[] = [];
      if (crossCounter > 1) options.push(() => {
        for (let i = 0; i < crossCounter; i++) this.later(i * 6, () => this.blasts(this.target, [...ALL_DIRS]));
      });
      if (dist > 2) options.push(() => this.blink(t));
      if (this.chaserCooldown < world.time) options.push(() => this.chaserSwarm(t));
      if (options.length) return pick(options)();
    }
    if (this.chaserCooldown < world.time) {
      this.chaser(t, this.chaserSpeed);
      this.chaserCooldown = world.time + 101;
      if (prob(this.angerModifier) || this.adjacent(t)) this.chaser(t, this.chaserSpeed * 1.5);
    } else if (prob(10 + this.angerModifier * 0.5) && dist > 2) this.blink(t);
    else if (prob(70 - this.angerModifier)) {
      if (prob(this.angerModifier * 2) && this.health < this.maxHealth * 0.5) this.blasts(t, [...ALL_DIRS]);
      else if (prob(60)) this.blasts(t, [1, 2, 4, 8]);
      else this.blasts(t, [5, 6, 9, 10]);
    } else this.burst(this.getTurf());
  }
  /** A blast on the target, then walls of blasts running out from it */
  blasts(victim: Atom | null, dirs: number[]) {
    const t = victim?.getTurf();
    if (!t) return;
    t.playSound("sound/effects/bin_close.ogg", 200, true);
    this.later(2, () => {
      vortexBlast(t, this);
      for (const d of dirs) {
        let j: Turf | null = t;
        for (let i = 0; i < this.beamRange && j; i++) {
          j = j.getStep(d);
          vortexBlast(j, this);
        }
      }
    });
  }
  /** An expanding ring of blasts, faster as it spreads */
  burst(origin: Turf | null, spreadSpeed = 0.5) {
    if (!origin) return;
    origin.playSound("sound/machines/airlockopen.ogg", 200, true);
    let delay = 0;
    for (let r = 0; r <= this.burstRange; r++) {
      delay += r ? 1 + Math.min(this.burstRange - r, 12) * spreadSpeed : 0;
      const ring = [...world.turfsInRange(origin, r)].filter((t) => Math.max(Math.abs(t.x - origin.x), Math.abs(t.y - origin.y)) === r);
      this.later(Math.round(delay), () => ring.forEach((t) => vortexBlast(t, this)));
    }
  }
  /** arena_trap(): a ring of vortex walls eleven tiles out around the target, with blasts along it */
  arenaTrap(victim: Atom) {
    const t = victim.getTurf();
    if (!(victim instanceof Living) || victim.stat === Stat.Dead || !t || this.arenaCooldown > world.time) return;
    if ((t.area.isType("/area/ruin/unpowered/hierophant") || this.getTurf()?.area.isType("/area/ruin/unpowered/hierophant")) && victim !== this) return;
    this.arenaCooldown = world.time + 200;
    // arena_squares(): the effect running out from the target
    for (const d of [1, 2, 4, 8]) {
      let j = t.getStep(d);
      for (let i = 1; i <= 10 && j; i++) {
        const at = j;
        this.later(i * 0.5, () => {
          const sq = world.spawn<Atom>("/obj/effect/temp_visual/hierophant/squares", at);
          sq.dir = d;
          sq.addTimer(() => sq.qdel(), 10);
        });
        j = j.getStep(d);
      }
    }
    for (const r of world.turfsInRange(t, 11)) {
      if (Math.max(Math.abs(r.x - t.x), Math.abs(r.y - t.y)) !== 11) continue;
      const w = world.spawn<HierophantWall>("/obj/effect/temp_visual/hierophant/wall", r);
      w.caster = this;
      vortexBlast(r, this);
    }
    if (Math.max(Math.abs(this.x - t.x), Math.abs(this.y - t.y)) >= 11) this.blink(victim);
  }
  /** Fade out, blasting both ends, and fade in on the target */
  blink(victim: Atom) {
    const dest = victim.getTurf();
    const src = this.getTurf();
    if (this.blinking || !dest || !src) return;
    this.blinking = true;
    dest.playSound("sound/magic/wand_teleport.ogg", 200, true);
    src.playSound("sound/machines/airlockopen.ogg", 200, true);
    this.later(2, () => {
      for (const t of [...world.turfsInRange(dest, 1), ...world.turfsInRange(src, 1)]) vortexBlast(t, this, 30);
      this.alpha = 0;
      this.visibleMessage(`<span class='hierophant_warning'>${e(this.name)} fades out!</span>`);
      this.density = false;
    });
    this.later(5, () => this.forceMove(dest));
    this.later(7, () => {
      this.alpha = 255;
      this.density = true;
      this.visibleMessage(`<span class='hierophant_warning'>${e(this.name)} fades in!</span>`);
      this.blinking = false;
    });
  }
  chaserSwarm(t: Atom) {
    this.chaserCooldown = world.time + 101;
    for (let i = 0; i < 4; i++) this.later(i * 3, () => this.chaser(t, this.chaserSpeed));
  }
  /** A chaser: hunts the target in short straight runs, leaving a blast on every tile, for about ten seconds */
  chaser(t: Atom, speed: number) {
    const start = this.getTurf();
    if (!start) return;
    const fx = world.spawn<Atom & { forceMove(d: Atom | null): void }>("/obj/effect/temp_visual/hierophant/chaser", start);
    let moving = 0;
    let dir = 0;
    const end = world.time + 98;
    const stepOnce = () => {
      if (fx.destroyed || t.destroyed || world.time > end) return fx.qdel();
      const here = fx.getTurf();
      const goal = t.getTurf();
      if (!here || !goal || goal.z !== here.z) return fx.qdel();
      if (!moving) {
        const dx = goal.x - here.x, dy = goal.y - here.y;
        dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 4 : 8) : dy > 0 ? 1 : dy < 0 ? 2 : pick([1, 2, 4, 8]);
        moving = 4;
      }
      const next = here.getStep(dir);
      if (next) fx.forceMove(next);
      vortexBlast(fx.getTurf(), this);
      moving--;
      fx.addTimer?.(stepOnce, Math.max(1, Math.round(speed)));
    };
    fx.addTimer?.(stepOnce, 1);
  }
}

registerType("/mob/living/simple_animal/hostile/megafauna/hierophant", Hierophant);
