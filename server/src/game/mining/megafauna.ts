// Megafauna (megafauna/megafauna.dm, and the colossus; the other bosses have their own files): the bosses of lavaland
// take half damage from burns, can't be gibbed or dusted while alive, see you from across the screen once they're
// angry, pause between their big attacks, and let a player at the controls pick their attack
import { pathOf, resolvedVars } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { create, registerType } from "../../engine/registry";
import { HostileAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { martialArtOf } from "../combat/martial";
import { Projectile } from "../combat/weapons";
import { ALL_DIRS, dirTo } from "@vmstation/shared";
import { InnateAction } from "../action";
import { SmallSpriteAction } from "../small_sprite";
import { addGpsComponent } from "../components/gps";
import type { SpawnerComponent } from "./necropolis";
import { flashColor, pick, prob } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import { adminFlw, adminJmp } from "../admin_links";
import { messageAdminsHtml } from "../announce";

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
  /** onShuttleMove(): admins hear of one that takes a shuttle */
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    const at = (A: Atom) => `(${A.x},${A.y},${A.z}) ${adminJmp(A)}`;
    messageAdminsHtml(`Megafauna ${escapeHtml(this.name)} ${adminFlw(this)} moved via shuttle from ${at(oldT)} to ${at(this)}`);
  }
  angerModifier = 0;
  /** No attacks (melee or special) until this world.time */
  recoveryTime = 0;
  /** gps_name: its GPS signal, for real ones */
  gpsName: string | null = null;
  /** How far it may stray from the nest that spawned it */
  nestRange = 10;
  /** The attack a player controlling it has chosen with its attack actions */
  chosenAttack = 1;
  /** attack_action_types: the paths of its megafauna_attack actions */
  attackActionTypes: unknown = [];
  /** small_sprite_type: the path of its Toggle Giant Sprite action */
  smallSpriteType: unknown = null;
  override initialize() {
    super.initialize();
    this.lightRange = this.lightRange || 3;
    if (this.gpsName && this.trueSpawn) addGpsComponent(this, this.gpsName);
    this.traits.add(Trait.NoTeleport, "megafauna");
    for (const actionType of Array.isArray(this.attackActionTypes) ? this.attackActionTypes : []) {
      const path = pathOf(actionType);
      if (path) create<MegafaunaAttackAction>(path).grant(this);
    }
    const small = pathOf(this.smallSpriteType);
    if (small) create<SmallSpriteAction>(small).grant(this);
  }
  /** Moved(): teleported or chased too far from its nest, it's put back at the edge of its range and forgets its target */
  override afterMove(oldLoc: Atom | null, dir: number) {
    const parent = (this as Megafauna & { nest?: SpawnerComponent | null }).nest?.parent;
    if (parent && !parent.destroyed && Math.max(Math.abs(parent.x - this.x), Math.abs(parent.y - this.y)) > this.nestRange) {
      let closest = parent.getTurf();
      for (let i = 0; i < this.nestRange && closest; i++) closest = closest.getStep(dirTo(closest.x, closest.y, this.x, this.y)) ?? closest;
      if (closest) this.forceMove(closest);
      this.target = null;
      return;
    }
    super.afterMove(oldLoc, dir);
  }
  override preventContentExplosion() {
    return true;
  }
  /** dust(): not while it's alive, unless forced */
  override dust(justAsh = false, dropItems = false, force = false) {
    if (!force && this.health > 0) return;
    super.dust(justAsh, dropItems, force);
  }
  setRecoveryTime(ms: number) {
    this.recoveryTime = world.time + ms;
    this.rangedCooldown = world.time + ms;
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
  /** AttackingTarget(): not while recovering. A landed hit on the living earns a free special attack; the dead are devoured */
  override attackTarget(t: Atom): boolean {
    if (this.recoveryTime >= world.time) return false;
    const r = super.attackTarget(t);
    if (r && t instanceof Living) {
      if (t.stat !== Stat.Dead) {
        if (!this.client && this.ranged && this.rangedCooldown <= world.time) this.openFire(t);
      } else this.devour(t);
    }
    return r;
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
  later(ms: number, fn: () => void) {
    this.addTimer(() => {
      if (this.alive()) fn();
    }, ms);
  }
}

/** /datum/action/innate/megafauna_attack: picks the attack a player megafauna uses */
export class MegafaunaAttackAction extends InnateAction {
  M: Megafauna | null = null;
  chosenMessage = "";
  chosenAttackNum = 0;
  override grant(L: Mob | null) {
    if (!(L instanceof Megafauna)) return;
    this.M = L;
    super.grant(L);
  }
  override activate() {
    if (!this.M) return;
    this.M.chosenAttack = this.chosenAttackNum;
    this.M.toChat(this.chosenMessage);
  }
}

registerType("/mob/living/simple_animal/hostile/megafauna", Megafauna);
registerType("/datum/action/innate/megafauna_attack", MegafaunaAttackAction);

// ---- the colossus: a bullet hell. Sleeping carp users who'd deflect it all make it angry ----
export class Colossus extends Megafauna {
  override type = "/mob/living/simple_animal/hostile/megafauna/colossus";
  baseMoveDelay = 1000;
  override initialize() {
    super.initialize();
    this.baseMoveDelay = this.moveToDelay;
  }
  enrage(t: Atom | null) {
    return t instanceof Human && martialArtOf(t)?.id === "sleeping_carp";
  }
  override openFire(t: Atom) {
    this.angerModifier = Math.max(0, Math.min(20, (this.maxHealth - this.health) / 50));
    this.rangedCooldown = world.time + 12000;
    if (this.enrage(t)) {
      if (this.moveToDelay === this.baseMoveDelay) this.visibleMessage(`<span class='colossus'>"<b>You can't dodge.</b>"</span>`);
      this.rangedCooldown = world.time + 3000;
      this.telegraph();
      this.dirShots([...ALL_DIRS]);
      this.moveToDelay = 300;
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
        flashColor(m, "#C80000", 100);
      }
    }
    this.playSound("sound/magic/clockwork/narsie_attack.ogg", 200, true);
  }
  /** A colossus bolt at a turf, or at a BYOND angle (0 = north, clockwise) */
  shootProjectile(marker: Turf | null, angle?: number) {
    const from = this.getTurf();
    if (!from || (angle === undefined && (!marker || marker === from))) return;
    // preparePixelProjectile() runtimes on a missing marker
    if (!marker) return;
    const p = world.spawn<Projectile>("/obj/item/projectile/colossus", from);
    p.preparePixelProjectile(marker, from);
    p.firer = this;
    if (this.target) p.original = this.target;
    p.fire(angle ?? null);
  }
  dirShots(dirs: number[]) {
    this.playSound("sound/magic/clockwork/invoke_general.ogg", 200, true, 2);
    for (const d of dirs) this.shootProjectile(this.getTurf()?.getStep(d) ?? null);
  }
  alternatingDirShots() {
    this.rangedCooldown = world.time + 4000;
    const diag = [5, 6, 9, 10], card = [1, 2, 4, 8];
    [diag, card, diag, card].forEach((dirs, i) => this.later(i * 1000, () => this.dirShots(dirs)));
  }
  selectSpiralAttack() {
    this.telegraph();
    if (this.health < this.maxHealth / 3) {
      this.visibleMessage(`<span class='colossus'>"<b>Die.</b>"</span>`);
      this.later(1000, () => {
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
    const startTurf = this.getTurf()?.getStep(pick([...ALL_DIRS])) ?? null;
    let counter = counterStart;
    for (let i = 0; i < 80; i++) {
      counter += negative ? -1 : 1;
      if (counter > 16) counter = 1;
      if (counter < 1) counter = 16;
      const angle = counter * 22.5;
      this.later(i, () => {
        this.shootProjectile(startTurf, angle);
        this.playSound("sound/magic/clockwork/invoke_general.ogg", 20, true);
      });
    }
  }
  randomShots() {
    this.rangedCooldown = world.time + 3000;
    this.playSound("sound/magic/clockwork/invoke_general.ogg", 300, true, 5);
    const here = this.getTurf();
    for (const t of world.turfsInRange(this, 12)) if (t !== here && prob(5)) this.shootProjectile(t);
  }
  /** A shotgun spread of six at the target */
  blast(t: Atom | null = this.target) {
    this.rangedCooldown = world.time + 2000;
    const tt = t?.getTurf();
    if (!tt) return;
    this.playSound("sound/magic/clockwork/invoke_general.ogg", 200, true, 2);
    const angle = ((Math.atan2(tt.x - this.x, tt.y - this.y) * 180) / Math.PI + 360) % 360;
    for (const off of [12.5, 7.5, 2.5, -2.5, -7.5, -12.5]) this.shootProjectile(tt, angle + off);
  }
}

registerType("/mob/living/simple_animal/hostile/megafauna/colossus", Colossus);


