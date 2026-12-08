// Lavaland's wildlife. Ported from modules/mob/living/simple_animal/hostile/mining_mobs/{mining_mobs,goliath,
// basilisk,hivelord}.dm: mining mobs shrug off thrown junk and weak energy shots, goliaths snare you with
// tentacles from under the rock, watchers freeze (or scorch) you from range, hivelords keep their distance and
// spit broods, and legion skulls burrow into anyone lying helpless nearby and get up wearing them
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Movable, ThrownThing } from "../../engine/movable";
import { Stat } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Mineral } from "../turfs/turfs";
import type { Projectile } from "../combat/weapons";
import { CARDINALS } from "@vmstation/shared";
import { prob, rand } from "../util";
import { Udder } from "../mobs/animals/farm";
import { makeBabies } from "../mobs/animals/pets";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;

/** /mob/living/simple_animal/hostile/asteroid */
export class AsteroidMob extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/asteroid";
  override death(gibbed = false) {
    SSblackbox.recordFeedback(FeedbackType.Tally, "mobs_killed_mining", 1, this.type);
    super.death(gibbed);
  }
  throwMessage = "bounces off of";
  fromtendril = false;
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
// bullet_act(): weak energy and burn shots barely tickle them, to curb off-screen kills
world.events.on("mobProjectileHit", (m: Living, p: Projectile) => {
  if (!(m instanceof AsteroidMob)) return;
  if (m.stat === Stat.Conscious) m.aggro();
  if (p.damage < 30 && p.damageType !== "brute") {
    p.damage /= 3;
    m.visibleMessage(`<span class='danger'>${e(p.name)} has a reduced effect on ${e(m.name)}!</span>`);
  }
});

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
      this.addTimer(() => this.qdel(), 1);
    }
  }
  override life(seconds: number) {
    super.life(seconds);
    this.handlePreattack();
  }
  /** The wind-up pose before a tentacle strike */
  handlePreattack() {
    if (this.rangedCooldown <= world.time + this.rangedCooldownTime * 0.25 && !this.preAttack) this.preAttack++;
    if (!this.preAttack || this.stat !== Stat.Conscious || !this.target) return;
    this.iconState = this.preAttackIcon;
  }
  override openFire(t: Atom) {
    const turf = t.getTurf();
    if (!turf) return;
    // Screen range check, so you can't get tentacled off screen
    if (Math.max(Math.abs(t.x - this.x), Math.abs(t.y - this.y)) > 7) return;
    this.visibleMessage(`<span class='warning'>${e(this.name)} digs its tentacles under ${e(t.name)}!</span>`);
    spawnTentacle(turf, this, true);
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    if (this.iconAggro) this.iconState = this.iconAggro;
    this.preAttack = 0;
  }
  // Hurting it makes the next strike come sooner
  override adjustBruteLoss(amount: number, update = true) {
    if (amount > 0) {
      this.rangedCooldown -= 10;
      this.handlePreattack();
    }
    return super.adjustBruteLoss(amount, update);
  }
  override aggro() {
    super.aggro();
    this.handlePreattack();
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
      this.recheckAt = world.time + 100;
      this.cachedTurfs = [...world.turfsInRange(this, 4)].filter((t) => t !== this.loc && !t.density);
    }
    for (const t of this.cachedTurfs) if (prob(10)) spawnTentacle(t, this, false);
  }
}

/** /obj/effect/temp_visual/goliath_tentacle: bursts out, wiggles, then grabs whoever is standing there */
export class GoliathTentacle extends Obj {
  override type = "/obj/effect/temp_visual/goliath_tentacle";
  spawner: Living | null = null;
}
function spawnTentacle(t: Atom, spawner: Living, original: boolean) {
  const turf = t.getTurf();
  if (!turf || turf.contents.some((c) => c instanceof GoliathTentacle)) return;
  if (turf instanceof Mineral) turf.gets_drilled(null);
  const at = turf.getTurf() ?? turf;
  const tent = world.spawn<GoliathTentacle>("/obj/effect/temp_visual/goliath_tentacle", world.turfAt(at.x, at.y, at.z));
  tent.spawner = spawner;
  tent.iconState = "Goliath_tentacle_spawn";
  // The first one brings three friends on random sides
  if (original) {
    const dirs = [...CARDINALS].sort(() => Math.random() - 0.5).slice(0, 3);
    for (const d of dirs) {
      const next = tent.getTurf()?.getStep(d);
      if (next && !next.density) spawnTentacle(next, spawner, false);
    }
  }
  tent.addTimer(() => {
    tent.iconState = "Goliath_tentacle_wiggle";
    tent.addTimer(() => {
      let latched = false;
      for (const c of [...(tent.getTurf()?.contents ?? [])]) {
        if (!(c instanceof Living) || c.stat === Stat.Dead) continue;
        const s = tent.spawner;
        if (s && !s.destroyed && c instanceof SimpleAnimal && s instanceof SimpleAnimal && c.faction.some((f) => s.faction.includes(f))) continue;
        tent.visibleMessage(`<span class='danger'>${e(tent.name)} grabs hold of ${e(c.name)}!</span>`);
        c.stun(100);
        c.adjustBruteLoss(rand(10, 15));
        latched = true;
      }
      const retract = () => {
        tent.iconState = "Goliath_tentacle_retract";
        tent.addTimer(() => tent.qdel(), 7);
      };
      if (latched) tent.addTimer(retract, 10);
      else retract();
    }, 3);
  }, 7);
}

// ---- basilisks and watchers ----
export class Basilisk extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/basilisk";
  override initialize() {
    super.initialize();
    // Random watchers: 1 in 100 is a winged one, mostly magmawing
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/basilisk/watcher/random") && prob(1)) {
      world.spawn(prob(75) ? "/mob/living/simple_animal/hostile/asteroid/basilisk/watcher/magmawing" : "/mob/living/simple_animal/hostile/asteroid/basilisk/watcher/icewing", this.getTurf());
      this.addTimer(() => this.qdel(), 1);
    }
  }
  override exAct(severity: number) {
    if (severity === 1) this.gib();
    else this.adjustBruteLoss(severity === 2 ? 140 : 110);
  }
}
// The winged watchers' stares: magmawing sets you alight, icewing freezes you in place
world.events.on("projectileHitMob", (p: Projectile, m: Living) => {
  if (p.isType("/obj/item/projectile/temp/basilisk/magmawing")) {
    m.adjustFireStacks(0.1);
    m.igniteMob();
  } else if (p.isType("/obj/item/projectile/temp/basilisk/icewing")) {
    world.events.emit("applyStatus", m, "freon_watcher");
  }
});

// ---- hivelords and legions ----
export class Hivelord extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/hivelord";
  broodType = "/mob/living/simple_animal/hostile/asteroid/hivelordbrood";
  storedMob: Human | null = null;
  dwarfMob = false;
  /** Spits out a brood aimed at the target */
  override openFire(t: Atom) {
    if (world.time < this.rangedCooldown) return;
    const brood = world.spawn<HostileAnimal>(this.broodType, this.getTurf());
    brood.faction = [...this.faction];
    if (t instanceof Living) brood.target = t;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
  }
  override attackTarget(t: Living) {
    this.openFire(t);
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
    }, 100);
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
    const dwarf = h.hasTrait?.("dwarfism" as never) ?? false;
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

registerType("/mob/living/simple_animal/hostile/asteroid", AsteroidMob);
registerType("/mob/living/simple_animal/hostile/asteroid/goliath", Goliath);
registerType("/mob/living/simple_animal/hostile/asteroid/goliath/beast/ancient", AncientGoliath);
registerType("/obj/effect/temp_visual/goliath_tentacle", GoliathTentacle);
registerType("/mob/living/simple_animal/hostile/asteroid/basilisk", Basilisk);
registerType("/mob/living/simple_animal/hostile/asteroid/hivelord", Hivelord);
registerType("/mob/living/simple_animal/hostile/asteroid/hivelordbrood", HivelordBrood);

// ---- goldgrubs: eat ore, run from people, burrow away if you don't catch them in time ----
const GRUB_ORES = ["/obj/item/stack/ore/diamond", "/obj/item/stack/ore/gold", "/obj/item/stack/ore/silver", "/obj/item/stack/ore/uranium"];
export class Goldgrub extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/goldgrub";
  swallowed: string[] = [];
  chaseTime = 100;
  willBurrow = true;
  fleeing = false;
  oreTarget: Item | null = null;
  override initialize() {
    super.initialize();
    for (let i = rand(1, 3); i > 0; i--) this.swallowed.push(GRUB_ORES[rand(0, GRUB_ORES.length - 1)]);
  }
  override findTarget() {
    return world.mobsInView(this, this.visionRange).find((m): m is Living => m instanceof Living && m !== this && m.stat !== Stat.Dead && !(m instanceof AsteroidMob)) ?? null;
  }
  override aiTick() {
    if (this.client || this.stat !== Stat.Conscious || this.incapacitated()) return;
    const threat = this.findTarget();
    if (threat && !this.fleeing) {
      // GiveTarget(): a living thing means run, and burrow away after a while
      this.fleeing = true;
      this.aggro();
      this.visibleMessage(`<span class='danger'>The ${e(this.name)} tries to flee from ${e(threat.name)}!</span>`);
      this.retreatDistance = this.minimumDistance = 10;
      if (this.willBurrow) {
        this.addTimer(() => {
          if (this.stat !== Stat.Conscious) return;
          this.visibleMessage(`<span class='danger'>The ${e(this.name)} buries into the ground, vanishing from sight!</span>`);
          this.qdel();
        }, this.chaseTime);
      }
    }
    if (this.fleeing) return super.aiTick();
    // Otherwise, go eat the shiny ore lying around
    const ore = this.oreTarget && !this.oreTarget.destroyed && this.oreTarget.loc?.isTurf() ? this.oreTarget : ([...world.inRange(this, this.visionRange)].find((a) => a instanceof Item && GRUB_ORES.some((p) => a.isType(p)) && a.loc?.isTurf()) as Item | undefined) ?? null;
    if (ore !== this.oreTarget && ore && this.swallowed.length < 10) this.visibleMessage(`<span class='notice'>The ${e(this.name)} looks at ${e(ore.name)} with hungry eyes.</span>`);
    this.oreTarget = ore;
    if (!ore || this.swallowed.length >= 10) return super.aiTick();
    if (this.adjacent(ore) || ore.getTurf() === this.getTurf()) return this.eatOre(ore);
    const dx = Math.sign(ore.x - this.x), dy = Math.sign(ore.y - this.y);
    this.step((dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0));
  }
  eatOre(ore: Item) {
    for (const o of [...(ore.getTurf()?.contents ?? [])]) {
      if (!(o instanceof Item) || !o.isType("/obj/item/stack/ore") || this.swallowed.length >= 10) continue;
      const stack = o as Item & { amount?: number; use?(n: number): boolean };
      const using = Math.min(10 - this.swallowed.length, stack.amount ?? 1);
      for (let i = 0; i < using; i++) this.swallowed.push(o.type);
      if (stack.use) stack.use(using);
      else o.qdel();
    }
    this.oreTarget = null;
    this.visibleMessage("<span class='notice'>The ore was swallowed whole!</span>");
  }
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    const t = this.getTurf();
    if (t) for (const p of this.swallowed) if (typeExists(p)) world.spawn(p, t);
    this.swallowed = [];
    super.death(gibbed);
  }
  override adjustBruteLoss(amount: number, update = true) {
    this.visionRange = 9;
    return super.adjustBruteLoss(amount, update);
  }
}
// Bullets are repelled by its girth
world.events.on("mobProjectileHit", (m: Living, p: Projectile) => {
  if (!(m instanceof Goldgrub)) return;
  m.visibleMessage(`<span class='danger'>The ${e(p.name)} was repelled by ${e(m.name)}'s girth!</span>`);
  p.nodamage = true;
  p.damage = 0;
  p.stun = p.knockdown = p.paralyze = p.stamina = 0;
});

// ---- gutlunches: lavaland's scavengers, milked by ashwalkers ----
const GUTLUNCH_FOOD = ["/obj/effect/decal/cleanable/xenoblood/xgibs", "/obj/effect/decal/cleanable/blood/gibs", "/obj/item/organ"];
class NutrientSac extends Udder {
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
  wantedObjects = GUTLUNCH_FOOD;
  nextScanTime = 0;
  childtype: unknown = null;
  animalSpecies: unknown = null;
  /** Only the food it wants, or something lying unconscious that isn't one of its own (stat_attack = UNCONSCIOUS) */
  pickFood(): Atom | null {
    let best: Atom | null = null;
    let bestD = Infinity;
    for (const a of world.inRange(this, this.visionRange)) {
      const wanted = a instanceof Living
        ? a !== this && a.stat === Stat.Unconscious && !(a instanceof AsteroidMob && a.faction.some((f) => this.faction.includes(f)))
        : this.wantedObjects.some((p) => a.isType(p));
      if (!wanted || !world.inView(this, a, this.visionRange)) continue;
      const d = Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y));
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    return best;
  }
  override aiTick() {
    if (this.client || this.stat !== Stat.Conscious || this.incapacitated()) return;
    const food = this.pickFood();
    if (!food) return SimpleAnimal.prototype.aiTick.call(this);
    if (this.adjacent(food) || food.getTurf() === this.getTurf()) {
      if (food instanceof Living) return this.attackTarget(food);
      this.udder.generateMilk();
      this.visibleMessage(`<span class='notice'>${e(this.name)} slurps up ${e(food.name)}.</span>`);
      food.qdel();
      this.updateIcon();
      return;
    }
    const dx = Math.sign(food.x - this.x), dy = Math.sign(food.y - this.y);
    this.step((dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0));
  }
  override attackBy(item: Item, user: import("../../engine/mob").Mob) {
    if (this.stat === Stat.Conscious && item.isType("/obj/item/reagent_containers/glass")) {
      this.udder.milk(item, user, this);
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
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat !== Stat.Conscious) return;
    // Guthens breed when their sac is full
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/gutlunch/guthen") && this.udder.reagents.total >= this.udder.reagents.maxVolume) {
      if (makeBabies(this as never)) this.udder.reagents.clear();
    }
    // Grublunches grow up into a gubbuck or a guthen
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/gutlunch/grublunch") && ++this.growth > 50) {
      const adult = world.spawn<Gutlunch>(prob(45) ? "/mob/living/simple_animal/hostile/asteroid/gutlunch/gubbuck" : "/mob/living/simple_animal/hostile/asteroid/gutlunch/guthen", this.getTurf());
      adult.faction = [...this.faction];
      adult.dir = this.dir;
      adult.stun(20);
      const player = [...world.players].find((p) => p.mob === (this as unknown));
      player?.setMob(adult);
      this.visibleMessage(`<span class='notice'>${e(this.name)} grows up into ${e(adult.name)}.</span>`);
      this.qdel();
    }
  }
  growth = 0;
  override initialize() {
    super.initialize();
    // The typetree's wanted_objects arrives as a list of {$type} entries
    this.wantedObjects = (this.wantedObjects as unknown[]).map((p) => (typeof p === "string" ? p : String((p as { $type?: string })?.$type ?? "")).replace(/\/$/, "")).filter(Boolean);
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/gutlunch/gubbuck")) this.color = ["#E39FBB", "#D97D64", "#CF8C4A"][rand(0, 2)];
    if (this.isType("/mob/living/simple_animal/hostile/asteroid/gutlunch/grublunch")) {
      this.color = "#9E9E9E";
      this.wantedObjects = []; // they don't eat
    }
  }
}

registerType("/mob/living/simple_animal/hostile/asteroid/goldgrub", Goldgrub);
registerType("/mob/living/simple_animal/hostile/asteroid/gutlunch", Gutlunch);
