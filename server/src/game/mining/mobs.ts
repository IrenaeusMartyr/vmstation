// Lavaland's wildlife. Ported from modules/mob/living/simple_animal/hostile/mining_mobs/{mining_mobs,goliath,
// basilisk,hivelord}.dm: mining mobs shrug off thrown junk and weak energy shots, goliaths snare you with
// tentacles from under the rock, watchers freeze (or scorch) you from range, hivelords keep their distance and
// spit broods, and legion skulls burrow into anyone lying helpless nearby and get up wearing them
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { ColourPriority, escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { MOVE_FORCE_DEFAULT, type Movable, type ThrownThing, MOVE_RESIST_DEFAULT, PULL_FORCE_DEFAULT } from "../../engine/movable";
import { Stat } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { deltimer, TimerFlag } from "../../engine/datum";
import { TempVisual } from "../effects/effects";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { AIStatus, HostileAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Mineral } from "../turfs/turfs";
import { TempProjectile, type Projectile } from "../combat/weapons";
import { CARDINALS } from "@vmstation/shared";
import { pick, prob, rand } from "../util";
import { Udder } from "../mobs/animals/farm";
import { SSblackbox, FeedbackType } from "../blackbox";
import { SpawnerComponent } from "./necropolis";
import { transferMind } from "../mobs/observer";

const e = escapeHtml;

/** /mob/living/simple_animal/hostile/asteroid */
export class AsteroidMob extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/asteroid";
  /** bullet_act(): reduces damage from most projectiles to curb off-screen kills (and returns nothing) */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (!this.stat) this.aggro();
    if (P.damage < 30 && P.damageType !== "brute") {
      P.damage = P.damage / 3;
      this.visibleMessage(`<span class='danger'>${e(P.name)} has a reduced effect on ${e(this.name)}!</span>`);
    }
    super.bulletAct(P, defZone);
    return false;
  }
  override death(gibbed = false) {
    SSblackbox.recordFeedback(FeedbackType.Tally, "mobs_killed_mining", 1, this.type);
    super.death(gibbed);
  }
  throwMessage = "bounces off of";
  fromtendril = false;
  iconAggro: string | null = null;
  /**
   * Aggro(): meant to show its aggro icon, but by the time it checks, its vision range is already the aggro one, so
   * it never does
   */
  override aggro() {
    super.aggro();
    if (this.visionRange !== this.aggroVisionRange && this.iconAggro) this.iconState = this.iconAggro;
  }
  /** LoseAggro(): back to its living icon */
  override loseAggro() {
    super.loseAggro();
    if (this.stat === Stat.Dead) return;
    if (this.iconLiving) this.iconState = this.iconLiving;
  }
  /** No floor-tiling them to death, wiseguy */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Item) {
      if (this.stat === Stat.Conscious) this.aggro();
      if (AM.throwforce <= 20) {
        this.visibleMessage(`<span class='notice'>The ${e(AM.name)} ${e(this.throwMessage)} ${e(this.name)}!</span>`);
        return false;
      }
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }
}
// ---- goliaths ----
export class Goliath extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/goliath";
  preAttack = 0;
  preAttackIcon = "Goliath_preattack";
  override initialize() {
    super.initialize();
    // 1% of random lavaland goliaths are ancient
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/goliath/beast/random") && prob(1)) {
      world.spawn("/mob/living/simple_animal/hostile/asteroid/goliath/beast/ancient", this.getTurf());
      this.addTimer(() => this.qdel(), 100);
    }
  }
  override life(seconds: number) {
    super.life(seconds);
    this.handlePreattack();
  }
  override revive(fullHeal = false, adminRevive = false) {
    const revived = super.revive(fullHeal, adminRevive);
    if (revived) this.anchored = true;
    return revived;
  }
  /** death(): the body can be shoved and dragged */
  override death(gibbed = false) {
    this.moveForce = MOVE_FORCE_DEFAULT;
    this.moveResist = MOVE_RESIST_DEFAULT;
    this.pullForce = PULL_FORCE_DEFAULT;
    super.death(gibbed);
  }
  /** The wind-up pose before a tentacle strike */
  handlePreattack() {
    if (this.rangedCooldown <= world.time + this.rangedCooldownTime * 0.25 && !this.preAttack) this.preAttack++;
    if (!this.preAttack || this.stat || this.aiStatus === AIStatus.Idle) return;
    this.iconState = this.preAttackIcon;
  }
  /** OpenFire(): a tentacle under its target, if it's on screen */
  override openFire(_A: Atom) {
    const t = this.target;
    const turf = t?.getTurf();
    if (!t || !turf) return;
    // Screen range check, so you can't get tentacled off screen
    if (Math.max(Math.abs(t.x - this.x), Math.abs(t.y - this.y)) > 7) return;
    this.visibleMessage(`<span class='warning'>${e(this.name)} digs its tentacles under ${e(t.name)}!</span>`);
    world.spawn("/obj/effect/temp_visual/goliath_tentacle/original", turf, { spawner: this });
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    if (this.iconAggro) this.iconState = this.iconAggro;
    this.preAttack = 0;
  }
  /** adjustHealth(): any change to its health brings the next strike sooner */
  override adjustHealth(amount: number, update = true, forced = false): number {
    this.rangedCooldown -= 1000;
    this.handlePreattack();
    return super.adjustHealth(amount, update, forced);
  }
  /** Aggro(): the wider vision and the aggro icon, without the usual taunts */
  override aggro() {
    this.visionRange = this.aggroVisionRange;
    this.handlePreattack();
    if (this.iconAggro && this.iconState !== this.iconAggro) this.iconState = this.iconAggro;
  }
}

/** Ancient goliaths churn the ground around them with tentacles all the time */
export class AncientGoliath extends Goliath {
  override type = "/mob/living/simple_animal/hostile/asteroid/goliath/beast/ancient";
  cachedTurfs: Atom[] = [];
  lastLocation: Atom | null = null;
  recheckAt = 0;
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead || !this.loc?.isTurf()) return;
    if (!this.cachedTurfs.length || this.loc !== this.lastLocation || this.recheckAt <= world.time) {
      this.lastLocation = this.loc;
      this.recheckAt = world.time + 10000;
      this.cachedTurfs = [...world.turfsInRange(this, 4)].filter((t) => t !== this.loc && t.isType("/turf/open"));
    }
    for (const t of this.cachedTurfs) if (t.isType("/turf/open") && prob(10)) world.spawn("/obj/effect/temp_visual/goliath_tentacle", t, { spawner: this });
  }
}

/** /obj/effect/temp_visual/goliath_tentacle: bursts out, wiggles, then grabs whoever is standing there */
export class GoliathTentacle extends TempVisual {
  override type = "/obj/effect/temp_visual/goliath_tentacle";
  spawner: Living | null = null;

  override initialize() {
    super.initialize();
    // Only one to a turf: INITIALIZE_HINT_QDEL, deleted once initialisation (and an original's spawning) is over
    if (this.loc?.contents.some((T) => T instanceof GoliathTentacle && T !== this)) {
      queueMicrotask(() => this.qdel());
      return;
    }
    if (this.spawner?.destroyed) this.spawner = null;
    if (this.loc instanceof Mineral) this.loc.getsDrilled(null);
    // Its own schedule instead of the usual fade
    deltimer(this.timerid);
    this.timerid = this.addTimer(() => this.tripanim(), 700, TimerFlag.Stoppable);
  }

  /** tripanim() */
  tripanim() {
    this.iconState = "Goliath_tentacle_wiggle";
    deltimer(this.timerid);
    this.timerid = this.addTimer(() => this.trip(), 300, TimerFlag.Stoppable);
  }

  /** trip(): stuns and hurts whoever isn't of its goliath's faction, holding on a second before letting go */
  trip() {
    let latched = false;
    for (const L of [...(this.loc?.contents ?? [])]) {
      if (!(L instanceof Living)) continue;
      if ((this.spawner && !this.spawner.destroyed && this.spawner.factionCheckMob(L)) || L.stat === Stat.Dead) continue;
      this.visibleMessage(`<span class='danger'>${e(this.name)} grabs hold of ${e(L.name)}!</span>`);
      L.stun(10000);
      L.adjustBruteLoss(rand(10, 15));
      latched = true;
    }
    if (!latched) this.retract();
    else {
      deltimer(this.timerid);
      this.timerid = this.addTimer(() => this.retract(), 1000, TimerFlag.Stoppable);
    }
  }

  /** retract() */
  retract() {
    this.iconState = "Goliath_tentacle_retract";
    deltimer(this.timerid);
    this.timerid = this.addTimer(() => this.qdel(), 700, TimerFlag.Stoppable);
  }
}

/** /obj/effect/temp_visual/goliath_tentacle/original: brings three more on random sides (even if it was itself a
 * duplicate and deleted) */
export class OriginalGoliathTentacle extends GoliathTentacle {
  override type = "/obj/effect/temp_visual/goliath_tentacle/original";
  override initialize() {
    super.initialize();
    const directions = [...CARDINALS];
    for (let i = 0; i < 3; i++) {
      const spawndir = directions.splice(Math.floor(Math.random() * directions.length), 1)[0];
      const T = this.getTurf()?.getStep(spawndir) ?? null;
      if (T) world.spawn("/obj/effect/temp_visual/goliath_tentacle", T, { spawner: this.spawner });
    }
  }
}

// ---- basilisks and watchers ----
export class Basilisk extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/basilisk";
  override initialize() {
    super.initialize();
    // Random watchers: 1 in 100 is a winged one, mostly magmawing
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/basilisk/watcher/random") && prob(1)) {
      world.spawn(prob(75) ? "/mob/living/simple_animal/hostile/asteroid/basilisk/watcher/magmawing" : "/mob/living/simple_animal/hostile/asteroid/basilisk/watcher/icewing", this.getTurf());
      this.addTimer(() => this.qdel(), 100);
    }
  }
  override exAct(severity: number) {
    if (severity === 1) this.gib();
    else this.adjustBruteLoss(severity === 2 ? 140 : 110);
  }
}
// ---- hivelords and legions ----
export class Hivelord extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/hivelord";
  broodType = "/mob/living/simple_animal/hostile/asteroid/hivelordbrood";
  storedMob: Human | null = null;
  dwarfMob = false;
  override initialize() {
    super.initialize();
    // Random legions: 1 in 20 is a dwarf legion
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/hivelord/legion/random") && prob(5)) {
      world.spawn("/mob/living/simple_animal/hostile/asteroid/hivelord/legion/dwarf", this.getTurf());
      this.addTimer(() => this.qdel(), 100);
    }
  }
  /** OpenFire(): spits out a brood after its target, sharing its friends */
  override openFire(_A: Atom) {
    if (world.time < this.rangedCooldown) return;
    const brood = world.spawn<HostileAnimal>(this.broodType, this.loc);
    brood.giveTarget(this.target);
    brood.friends = this.friends;
    brood.faction = [...this.faction];
    this.rangedCooldown = world.time + this.rangedCooldownTime;
  }
  /** AttackingTarget(): a brood, even up close */
  override attackTarget(t: Atom): boolean {
    this.openFire(t);
    return true;
  }
  override death(gibbed = false) {
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/hivelord/legion") && this.stat !== Stat.Dead) {
      this.visibleMessage(`<span class='warning'>The skulls on ${e(this.name)} wail in anger as they flee from their dying host!</span>`);
      const t = this.getTurf();
      if (t) {
        if (this.storedMob) {
          this.storedMob.forceMove(t);
          this.storedMob = null;
        } else {
          const corpse = this.fromtendril ? "/obj/effect/mob_spawn/human/corpse/charredskeleton" : this.dwarfMob ? "/obj/effect/mob_spawn/human/corpse/damaged/legioninfested/dwarf" : "/obj/effect/mob_spawn/human/corpse/damaged/legioninfested";
          if (typeExists(corpse)) world.spawn(corpse, t);
        }
      }
    }
    super.death(gibbed);
  }
}

export class HivelordBrood extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/hivelordbrood";
  canInfestDead = false;
  override initialize() {
    super.initialize();
    // Broods only live for ten seconds
    this.addTimer(() => {
      if (!this.destroyed && this.stat !== Stat.Dead) this.death();
    }, 10000);
  }
  override life(seconds: number) {
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/hivelordbrood/legion") && this.loc?.isTurf() && this.stat === Stat.Conscious) {
      for (const m of world.mobsInView(this, 1)) {
        if (m instanceof Human && (m.stat === Stat.Unconscious || (this.canInfestDead && m.stat === Stat.Dead))) {
          this.infest(m);
          return;
        }
      }
    }
    super.life(seconds);
  }
  /** A legion skull burrows into someone helpless and they get up as a legion */
  infest(h: Human) {
    this.visibleMessage(`<span class='warning'>${e(this.name)} burrows into the flesh of ${e(h.name)}!</span>`);
    const dwarf = h.hasTrait?.(Trait.Dwarf) ?? false;
    const legion = world.spawn<Hivelord>(dwarf ? "/mob/living/simple_animal/hostile/asteroid/hivelord/legion/dwarf" : "/mob/living/simple_animal/hostile/asteroid/hivelord/legion", h.getTurf());
    legion.visibleMessage(`<span class='warning'>${e(legion.name)} staggers to their feet!</span>`);
    h.death();
    h.adjustBruteLoss(1000);
    legion.storedMob = h;
    legion.dwarfMob = dwarf;
    h.forceMove(legion);
    this.qdel();
  }
}

/** /mob/living/simple_animal/hostile/big_legion: a legion that spawns legions, one of many */
export class BigLegion extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/big_legion";
  spawner: SpawnerComponent | null = null;
  override initialize() {
    super.initialize();
    // The spawned legions share its faction list
    this.spawner = new SpawnerComponent(this, ["/mob/living/simple_animal/hostile/asteroid/hivelord/legion"], 20000, this.faction, "peels itself off from", 3);
  }
  override destroy() {
    this.spawner?.stopSpawning();
    this.spawner = null;
    super.destroy();
  }
}

registerType("/mob/living/simple_animal/hostile/asteroid", AsteroidMob);
registerType("/mob/living/simple_animal/hostile/big_legion", BigLegion);
registerType("/mob/living/simple_animal/hostile/asteroid/goliath", Goliath);
registerType("/mob/living/simple_animal/hostile/asteroid/goliath/beast/ancient", AncientGoliath);
registerType("/obj/effect/temp_visual/goliath_tentacle", GoliathTentacle);
registerType("/obj/effect/temp_visual/goliath_tentacle/original", OriginalGoliathTentacle);
registerType("/mob/living/simple_animal/hostile/asteroid/basilisk", Basilisk);
registerType("/mob/living/simple_animal/hostile/asteroid/hivelord", Hivelord);
registerType("/mob/living/simple_animal/hostile/asteroid/hivelordbrood", HivelordBrood);

// ---- goldgrubs: eat ore, run from people, burrow away if you don't catch them in time ----
const GRUB_ORES = ["/obj/item/stack/ore/diamond", "/obj/item/stack/ore/gold", "/obj/item/stack/ore/silver", "/obj/item/stack/ore/uranium"];
export class Goldgrub extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/goldgrub";
  override bulletAct(P: Projectile): BulletAct | false {
    this.visibleMessage(`<span class='danger'>The ${e(P.name)} was repelled by ${e(this.name)}'s girth!</span>`);
    return BulletAct.Block;
  }
  chaseTime = 10000;
  willBurrow = true;
  /** What it has swallowed, coughed up when it dies */
  private get swallowed(): string[] {
    return this.loot as string[];
  }
  override initialize() {
    super.initialize();
    this.loot = Array.isArray(this.loot) ? [...this.loot] : [];
    for (let i = rand(1, 3); i > 0; i--) this.swallowed.push(pick(GRUB_ORES));
  }
  /** GiveTarget(): hungry eyes for ore; anything living, it flees from, and burrows away if not caught in time */
  override giveTarget(newTarget: Atom | null) {
    this.target = newTarget;
    if (!newTarget) return false;
    if (newTarget.isType("/obj/item/stack/ore") && this.swallowed.length < 10) this.visibleMessage(`<span class='notice'>The ${e(this.name)} looks at ${e(newTarget.name)} with hungry eyes.</span>`);
    else if (newTarget instanceof Living) {
      this.aggro();
      this.visibleMessage(`<span class='danger'>The ${e(this.name)} tries to flee from ${e(newTarget.name)}!</span>`);
      this.retreatDistance = 10;
      this.minimumDistance = 10;
      if (this.willBurrow) this.addTimer(() => this.burrow(), this.chaseTime);
    }
    return true;
  }
  /** AttackingTarget(): ore is eaten */
  override attackTarget(t: Atom): boolean {
    if (t.isType("/obj/item/stack/ore")) {
      this.eatOre(t);
      return false;
    }
    return super.attackTarget(t);
  }
  /** EatOre(): every ore stack on its turf, until it's full */
  eatOre(targetedOre: Atom) {
    for (const O of [...(targetedOre.getTurf()?.contents ?? [])]) {
      if (!(O instanceof Item) || !O.isType("/obj/item/stack/ore") || this.swallowed.length >= 10) continue;
      const stack = O as Item & { amount: number; use(n: number): boolean };
      const using = Math.min(10 - this.swallowed.length, stack.amount);
      for (let i = 0; i < using; i++) this.swallowed.push(O.type);
      stack.use(using);
    }
    this.visibleMessage("<span class='notice'>The ore was swallowed whole!</span>");
  }
  /** Burrow(): the chase is lost */
  burrow() {
    if (this.stat) return;
    this.visibleMessage(`<span class='danger'>The ${e(this.name)} buries into the ground, vanishing from sight!</span>`);
    this.qdel();
  }
  override adjustHealth(amount: number, update = true, forced = false): number {
    this.visionRange = 9;
    return super.adjustHealth(amount, update, forced);
  }
}
// ---- gutlunches: lavaland's scavengers, milked by ashwalkers ----
class NutrientSac extends Udder {
  override name = "nutrient sac";
  constructor() {
    super();
    this.reagents.clear(); // starts empty, unlike a cow's udder
  }
  override generateMilk() {
    if (prob(60)) this.reagents.add("/datum/reagent/consumable/cream", rand(2, 5));
    if (prob(45)) this.reagents.add("/datum/reagent/medicine/salglu_solution", rand(2, 5));
  }
}
export class Gutlunch extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/gutlunch";
  udder = new NutrientSac();
  /** Only mobs in exactly its stat_attack state, not just those at least that far gone */
  statExclusive = true;
  /** CanAttack(): its own version, for stat_exclusive: the unconscious outside its factions, or the food it wants */
  override canAttack(theTarget: Atom | null): boolean {
    // Bail out on invalids
    if (!theTarget || theTarget.isTurf()) return false;
    // Target's invisible to us, forget it
    if (this.seeInvisible < theTarget.invisibility) return false;
    if (theTarget instanceof Living) {
      if (this.factionCheckMob(theTarget) && !this.attackSame) return false;
      if (theTarget.stat > this.statAttack || (theTarget.stat !== this.statAttack && this.statExclusive)) return false;
      return true;
    }
    return theTarget instanceof Obj && this.wantedObjects.some((p) => theTarget.isType(p));
  }
  /** AttackingTarget(): what it wants, it slurps up */
  override attackTarget(t: Atom): boolean {
    if (this.wantedObjects.some((p) => t.isType(p))) {
      this.udder.generateMilk();
      this.updateIcon();
      this.visibleMessage(`<span class='notice'>${e(this.name)} slurps up ${e(t.name)}.</span>`);
      t.qdel();
    }
    return super.attackTarget(t);
  }
  override attackBy(item: Item, user: import("../../engine/mob").Mob) {
    if (this.stat === Stat.Conscious && item.isType("/obj/item/reagent_containers/glass")) {
      this.udder.milkAnimal(item, user);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override buildOverlays() {
    const out = super.buildOverlays();
    if (this.udder.reagents.total >= this.udder.reagents.maxVolume) out.push({ icon: this.icon, state: "gl_full" });
    return out;
  }
}

/** /mob/living/simple_animal/hostile/asteroid/gutlunch/gubbuck: the smaller, more colourful males */
export class Gubbuck extends Gutlunch {
  override type = "/mob/living/simple_animal/hostile/asteroid/gutlunch/gubbuck";
  override initialize() {
    super.initialize();
    this.addAtomColour(pick(["#E39FBB", "#D97D64", "#CF8C4A"]), ColourPriority.Fixed);
    this.resize = 0.85;
  }
}

/** /mob/living/simple_animal/hostile/asteroid/gutlunch/guthen: the females, which breed once their sac is full */
export class Guthen extends Gutlunch {
  override type = "/mob/living/simple_animal/hostile/asteroid/gutlunch/guthen";
  override life(seconds: number) {
    super.life(seconds);
    // Only breeding when full
    if (this.udder.reagents.total >= this.udder.reagents.maxVolume && this.makeBabies()) {
      this.udder.reagents.clear();
      this.updateIcon();
    }
  }
}

/** /mob/living/simple_animal/hostile/asteroid/gutlunch/grublunch: a baby, grey and small, that doesn't eat and grows
 * up after fifty ticks */
export class Grublunch extends Gutlunch {
  override type = "/mob/living/simple_animal/hostile/asteroid/gutlunch/grublunch";
  growth = 0;
  override initialize() {
    super.initialize();
    // Somewhat hidden
    this.addAtomColour("#9E9E9E", ColourPriority.Fixed);
    this.resize = 0.45;
  }
  override life(seconds: number) {
    super.life(seconds);
    this.growth++;
    if (this.growth > 50) this.growUp();
  }
  /** growUp(): into a gubbuck or a guthen */
  growUp() {
    const L = world.spawn<Gutlunch>(prob(45) ? "/mob/living/simple_animal/hostile/asteroid/gutlunch/gubbuck" : "/mob/living/simple_animal/hostile/asteroid/gutlunch/guthen", this.loc);
    transferMind(this, L);
    L.faction = this.faction;
    L.dir = this.dir;
    L.stun(2000, true);
    this.visibleMessage(`<span class='notice'>${e(this.name)} grows up into ${e(L.name)}.</span>`);
    this.qdel();
  }
}

registerType("/mob/living/simple_animal/hostile/asteroid/goldgrub", Goldgrub);
registerType("/mob/living/simple_animal/hostile/asteroid/gutlunch", Gutlunch);
registerType("/mob/living/simple_animal/hostile/asteroid/gutlunch/gubbuck", Gubbuck);
registerType("/mob/living/simple_animal/hostile/asteroid/gutlunch/guthen", Guthen);
registerType("/mob/living/simple_animal/hostile/asteroid/gutlunch/grublunch", Grublunch);

/** /obj/item/projectile/temp/basilisk/magmawing: the scorching blast sets you alight */
export class MagmawingBlast extends TempProjectile {
  override type = "/obj/item/projectile/temp/basilisk/magmawing";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (r && target instanceof Living) {
      target.adjustFireStacks(0.1);
      target.igniteMob();
    }
    return r;
  }
}
/** /obj/item/projectile/temp/basilisk/icewing: freezes you in place */
export class IcewingBlast extends TempProjectile {
  override type = "/obj/item/projectile/temp/basilisk/icewing";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (r && target instanceof Living) world.events.emit("applyStatus", target, "freon_watcher");
    return r;
  }
}
registerType("/obj/item/projectile/temp/basilisk", TempProjectile);
registerType("/obj/item/projectile/temp/basilisk/magmawing", MagmawingBlast);
registerType("/obj/item/projectile/temp/basilisk/icewing", IcewingBlast);
