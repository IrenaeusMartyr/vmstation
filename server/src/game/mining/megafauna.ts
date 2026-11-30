// Megafauna. Ported from modules/mob/living/simple_animal/hostile/megafauna/{megafauna,drake}.dm: the bosses of
// lavaland take half damage from burns, can't be gibbed or dusted while alive, see you from across the screen
// once they're angry, and pause between their big attacks. The ash drake breathes cones of fire, rains fireballs,
// pools lava around you, and swoops into the sky to crush whatever it lands on
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { HostileAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { martialArtOf } from "../combat/martial";
import type { Projectile } from "../combat/weapons";
import { ALL_DIRS } from "@vmstation/shared";
import { pick, prob, rand } from "../util";

const e = escapeHtml;

export class Megafauna extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/megafauna";
  angerModifier = 0;
  /** No attacks (melee or special) until this world.time */
  recoveryTime = 0;
  override initialize() {
    super.initialize();
    this.lightRange = this.lightRange || 3;
  }
  setRecoveryTime(ds: number) {
    this.recoveryTime = world.time + ds;
    this.rangedCooldown = world.time + ds;
  }
  // damage_coeff: burns do half
  override adjustFireLoss(amount: number, update = true) {
    return super.adjustFireLoss(amount > 0 ? amount * 0.5 : amount, update);
  }
  override gib() {
    if (this.health > 0) return;
    super.gib();
  }
  override attackTarget(t: Living) {
    if (this.recoveryTime >= world.time) return;
    super.attackTarget(t);
    // A free special attack when it lands a hit
    if (t.stat !== Stat.Dead && !this.client && this.ranged && this.rangedCooldown <= world.time) this.openFire(t);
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
