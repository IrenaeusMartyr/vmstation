// Simple animals. ian, runtime, poly, carp, mice, spiders, bears... ported from modules/mob/living/simple_animal.
// Most of them are all data (the typetree has their stats), this is the shared brain
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import type { HudPacket } from "@vmstation/shared";
import { CARDINALS, dirTo, turnDir } from "@vmstation/shared";
import { Living, GRAB_KILL, COMBAT_MESSAGE_RANGE, MobSize, type DamageKind } from "./living";
import { MovementType, type Movable } from "../../engine/movable";
import { currentRoundState } from "../gamemodes/round_state";
import type { Slime } from "./slime";
import { Mob, Stat, Intent, inRange, type ClickParams } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { hostileMachineClasses } from "./hostile_machines";
import { initial, pathOf, resolvedVars } from "../../engine/typetree";
import { Obj } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { Subsystem, Master } from "../../controllers/master";
import { processSpacemove, newtonianMove } from "./spacemove";
import { deltimer, TimerFlag, type TimerId } from "../../engine/datum";
import { ENVIRONMENT_SMASH_STRUCTURES, ENVIRONMENT_SMASH_WALLS, ENVIRONMENT_SMASH_RWALLS, OpenTurf } from "../turfs/turfs";
import { airOf } from "../atmos/air";
import type { GasMixture } from "../atmos/gas";
import { BROKEN } from "../machinery/machinery";
import { pThey, getLine } from "../util";
import { pick, pickWeight, prob, rand } from "../util";
import { log, LogCategory } from "../../log";

/** The loot list as drop_loot() walks it: a list, or the keys of an associative one */
const lootList = (loot: unknown): string[] => (Array.isArray(loot) ? loot.map(pathOf) : Object.keys(loot ?? {})).filter((p): p is string => !!p);

/** AIStatus: how a simple animal's AI is run (AI_ON and the rest) */
export enum AIStatus {
  /** Usual processing, in the npc pool */
  On = 1,
  /** Not processing, but woken when an enemy comes near */
  Idle = 2,
  /** Never processing */
  Off = 3,
  /** Temporarily off for want of players on its z-level */
  ZOff = 4,
}
const AI_STATUS_DEFINES: Record<string, AIStatus> = { AI_ON: AIStatus.On, AI_IDLE: AIStatus.Idle, AI_OFF: AIStatus.Off, AI_Z_OFF: AIStatus.ZOff };

/** A typetree path value: "/path" or {$type: "/path"} */
function typePath(v: unknown): string | null {
  if (typeof v === "string") return v;
  const t = (v as { $type?: unknown } | null)?.$type;
  return typeof t === "string" ? t : null;
}
/** A typetree list of paths as a pickweight() list: unweighted entries weigh 1 */
function weightedPaths(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (Array.isArray(v)) for (const x of v) {
    const p = typePath(x);
    if (p) out[p] = 1;
  }
  else if (v && typeof v === "object" && !("$type" in v)) for (const [k, w] of Object.entries(v)) out[k] = Number(w) || 1;
  else {
    const p = typePath(v);
    if (p) out[p] = 1;
  }
  return out;
}

/** SENTIENCE_*: the kinds of creature a sentience potion or lazarus injector works on */
export enum SentienceType {
  Organic = 1,
  Artificial = 2,
  Minebot = 4,
  Boss = 5,
}

export class SimpleAnimal extends Living {
  /** update_mobility(): animals never lie down, they have sprites for it; helpless, they drop what they hold */
  override updateMobility() {
    this.mobilityMoveCleared = false;
    if (!this.awakeAndUp()) this.dropAllHeld();
    this.updateTransform();
    this.updateIcon();
    this.updateHud();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.stat === Stat.Dead) out.push(`<span class='deadsay'>Upon closer examination, ${pThey(this)} appear${this.gender === "plural" ? "" : "s"} to be dead.</span>`);
    return out;
  }
  private awakeAndUp(): boolean {
    const now = world.time;
    return this.unconsciousUntil <= now && this.sleepingUntil <= now && !this.isParalyzed() && this.stunnedUntil <= now && this.knockdownUntil <= now && !this.stat && !this.resting;
  }
  override get mobilityMove(): boolean {
    return !this.mobilityMoveCleared && this.awakeAndUp() && !this.buckledTo;
  }
  override get mobilityItem(): boolean {
    return this.awakeAndUp();
  }
  override get mobilityUi(): boolean {
    return this.awakeAndUp();
  }
  override canMove() {
    return super.canMove() && this.awakeAndUp();
  }
  /** update_sight(): its own sight, unless what it looks through overrides it */
  override updateSight() {
    if (!this.client || this.stat === Stat.Dead) return;
    this.seeInvisible = Number(initial(this.type, "seeInvisible") ?? 0);
    this.seeInDark = Number(initial(this.type, "seeInDark") ?? 2);
    this.sight = Number(initial(this.type, "sight") ?? 0);
    if (this.eye && this.eye !== this && this.eye.updateRemoteSight(this)) return void this.changed?.();
    this.changed?.();
  }

  /** bullet_act(): no armour, no effects, just the damage */
  override bulletAct(P: Projectile, _defZone: string | null = null): BulletAct | false {
    this.applyDamage(P.damage, P.damageType);
    P.onHit(this);
    return BulletAct.Hit;
  }
  /** healable: brute packs work on it, and implants go in */
  healable: boolean | number = 1;
  override canBeImplanted(): boolean {
    return !!this.healable;
  }
  /** attack_hulk(): a fifteen brute punch */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    if ((user as Living).hasTrait?.(Trait.Pacifism)) {
      user.toChat(`<span class='warning'>You don't want to hurt ${escapeHtml(this.name)}!</span>`);
      return false;
    }
    super.attackHulk(user, true);
    this.playSound("punch", 25, true, -1);
    this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} punches ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} punches you!</span>`);
    this.adjustBruteLoss(15);
    return true;
  }
  override type = "/mob/living/simple_animal";
  /** Innate access, on an internal ID card */
  accessCard: (Item & { access: number[] }) | null = null;
  getIdCard() {
    return this.accessCard;
  }
  override getAccess(): number[] {
    return this.accessCard?.access ?? [];
  }
  iconLiving = "";
  iconDead = "";
  /** icon_gib: the bursting animation, if it has one */
  iconGib: string | null = null;
  /** simple_animal/gib(): its butchering results drop as it bursts */
  override gib(noBrain = false, noOrgans = false, noBodyparts = false) {
    if (this.butcherResults) {
      const Tsec = this.getTurf();
      for (const [path, n] of Object.entries(this.butcherResults)) for (let i = 0; i < Number(n); i++) world.spawn(path, Tsec);
    }
    super.gib(noBrain, noOrgans, noBodyparts);
  }
  override gibAnimation() {
    if (this.iconGib) world.spawn("/obj/effect/temp_visual/gib_animation/animal", this.loc, { iconState: this.iconGib });
  }
  /** blood_volume: pets, farm animals and a few megafauna bleed */
  bloodVolume = 0;
  override getBloodId(): string | null {
    return this.bloodVolume ? "/datum/reagent/blood" : null;
  }
  speak: string[] = [];
  speakEmote: string[] = [];
  emoteHear: string[] = [];
  emoteSee: string[] = [];
  speakChance = 0;
  turnsPerMove = 1;
  turnsSinceMove = 0;
  wander = 1;
  stopAutomatedMovementWhenPulled = 1;
  responseHelp = "pokes";
  responseDisarm = "shoves";
  responseHarm = "hits";
  harmIntentDamage = 3;
  meleeDamageLower = 0;
  meleeDamageUpper = 0;
  /** melee_damage_type: what its attacks deal (swarmers shock for stamina) */
  meleeDamageType: DamageKind = "brute";
  /** armour_penetration: how much of the armour its attacks ignore */
  armourPenetration = 0;
  attacktext = "attacks";
  attackSound: string | null = null;
  friendlyVerb = "nuzzles";
  /** Don't need air/temperature (carp live in space) */
  atmosRequirements: Record<string, number> | null = null;
  minbodytemp = 250;
  maxbodytemp = 350;
  unsuitableAtmosDamage = 2;
  deathsound: string | null = null;
  override dextrous = false;

  /** canUseTopic(): dextrous animals can, the rest never */
  override canUseTopic(M: Atom, beClose = false, noDextery = false): boolean {
    if (this.incapacitated()) {
      this.toChat("<span class='warning'>You can't do that right now!</span>");
      return false;
    }
    if (beClose && !inRange(M, this, 1)) {
      this.toChat("<span class='warning'>You are too far away!</span>");
      return false;
    }
    if (!(noDextery || this.dextrous)) {
      this.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return false;
    }
    return true;
  }
  /** childtype: the weighted list of what it gives birth to */
  childtype: unknown = null;
  /** animal_species: the type its partner must be */
  animalSpecies: unknown = null;
  nextScanTime = 0;

  /**
   * make_babies() <3 <3 <3: a female alone with an unclaimed male of her species. istype(M, childtype) is handed the
   * childtype list itself, which DM reads as /list, so children are never counted and a male kitten will do as a partner
   */
  makeBabies(): SimpleAnimal | null {
    const species = typePath(this.animalSpecies);
    if (this.gender !== "female" || this.stat || this.nextScanTime > world.time || !this.childtype || !species || !currentRoundState().roundInProgress()) return null;
    this.nextScanTime = world.time + 40000;
    const alone = true;
    let partner: Mob | null = null;
    const children = 0;
    for (const M of world.mobsInView(this, 7)) {
      // Check if it's conscious FIRST
      if (M.stat !== Stat.Conscious) continue;
      if (M.isType(species)) {
        if (M.userkey) continue;
        // Better safe than sorry ;_;
        if ((M as Mob & { gender?: string }).gender === "male") partner = M;
      } else if (M instanceof Living && !this.factionCheckMob(M)) {
        // Shyness check. We're not shy in front of things that share a faction with us. We never mate when not alone
        return null;
      }
    }
    if (alone && partner && children < 3) {
      const childspawn = pickWeight(weightedPaths(this.childtype));
      const target = this.loc?.getTurf();
      if (childspawn && target) return world.spawn<SimpleAnimal>(childspawn, target);
    }
    return null;
  }

  /** MALE/FEMALE/NEUTER/PLURAL from the typetree (Lisa, Ian, the cats); make_babies needs it */
  gender: "male" | "female" | "neuter" | "plural" = "neuter";

  override initialize() {
    super.initialize();
    const g = resolvedVars(this.type).gender as { $raw?: string } | string | undefined;
    const raw = typeof g === "string" ? g : g?.$raw;
    if (raw && ["MALE", "FEMALE", "NEUTER", "PLURAL"].includes(raw.toUpperCase())) this.gender = raw.toLowerCase() as SimpleAnimal["gender"];
    // AIStatus: the define's value, or its name when the typetree couldn't resolve it
    const ai = resolvedVars(this.type).AIStatus as { $raw?: string } | string | number | undefined;
    if (typeof ai === "number" && ai in AIStatus) this.aiStatus = ai;
    else {
      const aiRaw = typeof ai === "string" ? ai : (ai as { $raw?: string } | undefined)?.$raw;
      if (aiRaw && aiRaw in AI_STATUS_DEFINES) this.aiStatus = AI_STATUS_DEFINES[aiRaw];
    }
    this.initialAiStatus = this.aiStatus;
    if (this.iconLiving) this.iconState = this.iconLiving;
  }

  override hasHands() {
    return this.dextrous;
  }
  override canHoldItems() {
    return this.dextrous;
  }
  override isAdvancedToolUser() {
    return this.dextrous;
  }

  /** damage_coeff: how much of each damage type actually hurts. Stamina does nothing to simple animals by default */
  damageCoeff: Record<string, number> = { brute: 1, fire: 1, tox: 1, clone: 1, stamina: 0, oxy: 1 };

  /** adjustHealth(): every kind of damage a simple animal takes is kept as brute loss */
  adjustHealth(amount: number, update = true, forced = false): number {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    this.bruteLoss = Math.round(Math.max(0, Math.min(this.bruteLoss + amount, this.maxHealth)) * 10) / 10;
    if (update) this.updateHealth();
    // Hurt while idling, it wakes up
    if (!this.userkey && !this.stat && this.aiStatus === AIStatus.Idle) this.toggleAi(AIStatus.On);
    return amount;
  }
  private coeffed(kind: string, amount: number, update: boolean, forced: boolean): number {
    if (forced) return this.adjustHealth(amount, update, forced);
    const c = this.damageCoeff[kind] ?? 1;
    return c ? this.adjustHealth(amount * c, update, forced) : 0;
  }
  override adjustBruteLoss(amount: number, update = true, forced = false) {
    return this.coeffed("brute", amount, update, forced);
  }
  override adjustFireLoss(amount: number, update = true, forced = false) {
    return this.coeffed("fire", amount, update, forced);
  }
  override adjustOxyLoss(amount: number, update = true, forced = false) {
    return this.coeffed("oxy", amount, update, forced);
  }
  override adjustToxLoss(amount: number, update = true, forced = false) {
    return this.coeffed("tox", amount, update, forced);
  }
  override adjustCloneLoss(amount: number, update = true, forced = false) {
    return this.coeffed("clone", amount, update, forced);
  }
  override adjustStaminaLoss(_amount: number, _update = true) {
    return 0;
  }

  /** blob_act() */
  override blobAct(_B: Atom | null): unknown {
    this.adjustBruteLoss(20);
    return undefined;
  }

  /** speed: added to the movement delay */
  speed = 100;
  override movementDelay() {
    return super.movementDelay() + this.speed;
  }

  /** obj_damage: how hard it hits objects (0 = it only nuzzles them) */
  objDamage = 0;
  /** How many times a fugu gland has grown it */
  buffed = 0;
  /** environment_smash: smashes walls and the like as it goes */
  environmentSmash = 0;
  /**
   * UnarmedAttack() -> attack_animal(): a player-controlled animal without hands attacks (or nuzzles) whatever it
   * clicks. Dextrous animals use their hands instead. Returns true when it handled the click
   */
  /** AIStatus: whether the npc pools run its AI, and how */
  aiStatus = AIStatus.On;
  /** initial(AIStatus) */
  initialAiStatus = AIStatus.On;
  /** can_have_ai: once sentient, never again */
  canHaveAi = true;
  /** shouldwakeup: wakes an idling AI on its next check */
  shouldWakeup = false;
  /** stop_automated_movement: random wandering is paused (special movement code, a fight) */
  stopAutomatedMovement = 0;
  /** allow_movement_on_non_turfs: wanders even from inside something (a pilot's mech) */
  allowMovementOnNonTurfs = false;

  /** toggle_ai(): a sentient animal's AI only ever switches off */
  toggleAi(togglestatus: AIStatus) {
    if (!this.canHaveAi && togglestatus !== AIStatus.Off) return;
    this.aiStatus = togglestatus;
  }
  /** consider_wakeup(): the idle pool's check, waking it when pulled or asked to */
  considerWakeup() {
    if (this.pulledBy || this.shouldWakeup) this.toggleAi(AIStatus.On);
  }
  /** del_on_death: gone the moment it dies */
  delOnDeath = 0;
  /** deathmessage: the deathgasp's message in its place */
  deathmessage = "";
  /** flip_on_death */
  flipOnDeath = false;
  /** loot: what it leaves behind when it dies */
  loot: unknown = [];

  /** sentience_type: what kind of creature potions and injectors take it for */
  sentienceType: number = SentienceType.Organic;

  /** sentience_act(): called when the animal gains a mind of its own (sentience potions, the sentience event) */
  sentienceAct() {
    // To prevent any weirdness
    this.toggleAi(AIStatus.Off);
    this.canHaveAi = false;
  }

  /** Called after an alien's attack_alien() on this animal (the securitron turns on its attacker) */
  afterAttackAlien(_user: Mob) {}

  /** UnarmedAttack(): attack_animal() on it, unless dextrous, when anything but a mob gets a hand */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (!this.dextrous) return super.unarmedAttack(A, proximity);
    if (A instanceof Mob) return;
    if (!A.attackHandSignal(this)) A.attackHand(this);
    this.updateInhands();
  }

  /** attack_drone(): no kicking dogs even as a rogue drone. Use a weapon */
  override attackDrone(M: Mob) {
    if (M.intent === Intent.Harm) return;
    super.attackDrone(M);
  }

  /** force_threshold: hits at or below this do nothing */
  forceThreshold = 0;

  /** attack_threshold_check(): hits that its damage_coeff brings to the force threshold or below leave it unharmed */
  attackThresholdCheck(damage: number, damagetype: DamageKind = "brute", armorcheck = "melee"): boolean {
    const coeff = this.damageCoeff[damagetype === "burn" ? "fire" : damagetype] ?? 0;
    const temp = coeff ? damage * coeff : 0;
    if (temp >= 0 && temp <= this.forceThreshold) {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} looks unharmed.</span>`);
      return false;
    }
    this.applyDamage(damage, damagetype, null, this.getArmor("", armorcheck));
    return true;
  }

  /** attacked_by(): blows below the force threshold, and stamina weapons, only tap it */
  override attackedBy(item: Item, user: Mob) {
    if (item.force < this.forceThreshold || item.damtype === "stamina") this.playSound("sound/weapons/tap.ogg", item.getClampedVolume(), true, -1);
    else super.attackedBy(item, user);
  }

  /** attack_animal(): another animal's bite, past the force threshold */
  override attackAnimal(M: SimpleAnimal): boolean {
    if (!super.attackAnimal(M)) return false;
    return this.attackThresholdCheck(rand(M.meleeDamageLower, M.meleeDamageUpper), M.meleeDamageType);
  }

  /**
   * simple_animal/ex_act(): devastation gibs it unless its bomb armour holds (then it takes 500 brute); heavy and light
   * blasts do 60 and 30 brute, a third less if its armour holds
   */
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    super.exAct(severity, target);
    const bombArmor = this.getArmor("", "bomb");
    switch (severity) {
      case 1:
        if (prob(bombArmor)) this.adjustBruteLoss(500);
        else this.gib();
        return;
      case 2: {
        let bloss = 60;
        if (prob(bombArmor)) bloss = bloss / 1.5;
        this.adjustBruteLoss(bloss);
        break;
      }
      case 3: {
        let bloss = 30;
        if (prob(bombArmor)) bloss = bloss / 1.5;
        this.adjustBruteLoss(bloss);
        break;
      }
    }
  }

  override updateHealth() {
    super.updateHealth();
    this.health = Math.min(Math.max(this.health, 0), this.maxHealth);
  }
  override updateStat() {
    if (this.hasTrait(Trait.Godmode) || this.stat === Stat.Dead) return;
    if (this.health <= 0) this.death();
    else this.stat = Stat.Conscious;
  }

  /** drop_loot() */
  dropLoot(): void {
    for (const path of lootList(this.loot)) world.spawn(path, this.loc);
  }

  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    this.dropLoot();
    if (this.dextrous) this.dropAllHeld();
    if (!gibbed && (this.deathsound || this.deathmessage || !this.delOnDeath)) this.emote("deathgasp", false);
    if (this.delOnDeath) {
      super.death(gibbed);
      // Prevent infinite loops if the mob's destroy() is overridden in such a manner as to cause a call to death() again
      this.delOnDeath = 0;
      this.qdel();
      return;
    }
    this.health = 0;
    if (this.iconDead) this.iconState = this.iconDead;
    if (this.flipOnDeath) this.turn = (this.turn + 180) % 360;
    this.density = false;
    this.layer = 3.8;
    super.death(gibbed);
  }

  /** revive(): the look, the bulk and the way it moves are back to what they were alive */
  override revive(fullHeal = false, adminRevive = false) {
    if (!super.revive(fullHeal, adminRevive)) return false;
    this.icon = initial<string>(this.type, "icon") ?? this.icon;
    if (this.iconLiving) this.iconState = this.iconLiving;
    this.density = initial<boolean>(this.type, "density") ?? true;
    this.layer = initial<number>(this.type, "layer") ?? this.layer;
    if (this.flipOnDeath) this.turn = (this.turn + 180) % 360;
    this.updateMobility();
    this.setMovetype(initial<number>(this.type, "movementType") ?? this.movementType);
    return true;
  }

  override updateIconState() {}

  /** attacked_sound: played when someone punches it */
  attackedSound = "punch";
  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    user.changeNextMove(800);
    switch (user.intent) {
      case Intent.Help:
        if (this.health > 0) {
          this.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.responseHelp} ${escapeHtml(this.name)}.</span>`, `<span class='notice'>${escapeHtml(user.name)} ${this.responseHelp} you.</span>`);
          this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
        }
        return false;
      case Intent.Grab:
        void this.grabbedBy(user);
        return false;
      default:
        if (user.hasTrait(Trait.Pacifism)) {
          user.toChat(`<span class='warning'>You don't want to hurt ${escapeHtml(this.name)}!</span>`);
          return false;
        }
        user.doAttackAnimation(this, null, "punch");
        // disarming gets the harm response too
        this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} ${this.responseHarm} ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} ${this.responseHarm} you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        this.playSound(this.attackedSound, 25, true, -1);
        this.attackThresholdCheck(this.harmIntentDamage);
        log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} attacked ${this.userkey ?? "npc"}/${this.name}`);
        return true;
    }
  }

  /** attack_paw(): a monkey's bite does 1-3, and a help-intent paw gets the help response */
  override attackPaw(M: Mob): boolean {
    if (super.attackPaw(M)) {
      if (this.stat !== Stat.Dead) {
        this.attackThresholdCheck(rand(1, 3));
        return true;
      }
    }
    if (M.intent === Intent.Help && this.health > 0) {
      this.visibleMessage(`<span class='notice'>${escapeHtml(M.name)} ${this.responseHelp} ${escapeHtml(this.name)}.</span>`, `<span class='notice'>${escapeHtml(M.name)} ${this.responseHelp} you.</span>`);
      this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
    }
    return false;
  }

  /** attack_slime(): a glomp does 15-25, or 20-35 from an adult, past the force threshold */
  override attackSlime(M: Slime): boolean {
    if (!super.attackSlime(M)) return false;
    return this.attackThresholdCheck(M.isAdult ? rand(20, 35) : rand(15, 25));
  }

  /**
   * handle_environment(): its body temperature drifts a fifth of the way to the air's, air outside its requirements
   * hurts, and so does being too hot or too cold
   */
  override handleEnvironment(seconds: number) {
    const own = (this.loc as (Atom & { returnAir?(): GasMixture | null }) | null)?.returnAir?.();
    const environment = own ?? airOf(this.getTurf());
    if (this.loc?.isTurf()) {
      const areatemp = this.getTemperature(environment);
      if (Math.abs(areatemp - this.bodytemperature) > 5) this.adjustBodytemperature((areatemp - this.bodytemperature) / 5);
    }
    if (!this.environmentIsSafe(environment)) this.adjustHealth(this.unsuitableAtmosDamage);
    this.handleTemperatureDamage();
    super.handleEnvironment(seconds);
  }

  /**
   * environment_is_safe(): not being strangled, and the air on its own tile within its requirements (0 being no
   * limit), and the temperature within its limits if asked
   */
  environmentIsSafe(environment: GasMixture | null, checkTemp = false): boolean {
    let safe = true;
    const req = this.atmosRequirements ?? {};
    // Getting choked
    if (this.pulledBy && (this.pulledBy as Living).grabState >= GRAB_KILL && req.min_oxy) safe = false;
    const ST = this.loc;
    if (ST instanceof OpenTurf) {
      const air = airOf(ST);
      if (air) {
        const tox = air.get("plasma");
        const oxy = air.get("o2");
        const n2 = air.get("n2");
        const co2 = air.get("co2");
        if (req.min_oxy && oxy < req.min_oxy) safe = false;
        else if (req.max_oxy && oxy > req.max_oxy) safe = false;
        else if (req.min_tox && tox < req.min_tox) safe = false;
        else if (req.max_tox && tox > req.max_tox) safe = false;
        else if (req.min_n2 && n2 < req.min_n2) safe = false;
        else if (req.max_n2 && n2 > req.max_n2) safe = false;
        else if (req.min_co2 && co2 < req.min_co2) safe = false;
        else if (req.max_co2 && co2 > req.max_co2) safe = false;
      } else if (req.min_oxy || req.min_tox || req.min_n2 || req.min_co2) safe = false;
    }
    if (checkTemp) {
      const areatemp = this.getTemperature(environment);
      if (areatemp < this.minbodytemp || areatemp > this.maxbodytemp) safe = false;
    }
    return safe;
  }

  /** handle_temperature_damage() */
  handleTemperatureDamage() {
    if (this.bodytemperature < this.minbodytemp || this.bodytemperature > this.maxbodytemp) this.adjustHealth(this.unsuitableAtmosDamage);
  }

  /** handle_automated_action(): what its AI does each npc pool tick; nothing for a plain animal */
  handleAutomatedAction(): unknown {
    return undefined;
  }

  /** handle_automated_movement(): a random step every turns_per_move ticks, from a turf, unless held back */
  handleAutomatedMovement(): unknown {
    if (this.stopAutomatedMovement || !this.wander) return undefined;
    // So it only moves if it's not inside a closet, a genetics machine and the like
    if ((!this.loc?.isTurf() && !this.allowMovementOnNonTurfs) || !this.canMove()) return undefined;
    this.turnsSinceMove++;
    if (this.turnsSinceMove >= this.turnsPerMove) {
      // Some animals don't move when pulled
      if (!(this.stopAutomatedMovementWhenPulled && this.pulledBy)) {
        const anydir = pick(CARDINALS);
        if (processSpacemove(this, anydir)) {
          this.glideMs = 200;
          this.step(anydir);
          this.turnsSinceMove = 0;
        }
      }
    }
    return true;
  }

  /** emote(): not while out of it */
  override emote(act: string, intentional = false, message = "") {
    if (this.stat) return;
    super.emote(act, intentional, message);
  }
  /** emote("me", m_type, message) as code calls it, never intentional: the custom emote refuses it, so nothing shows */
  customEmote(message: string) {
    this.emote("me", false, message);
  }

  /** handle_automated_speech(): now and then a line from speak, or an emote, weighted by how many of each it has */
  handleAutomatedSpeech(override = false) {
    if (!this.speakChance || !(prob(this.speakChance) || override)) return;
    const hear = this.emoteHear;
    const see = this.emoteSee;
    if (this.speak.length) {
      if (hear.length || see.length) {
        let randomValue = rand(1, this.speak.length + hear.length + see.length);
        if (randomValue <= this.speak.length) this.say(pick(this.speak));
        else {
          randomValue -= this.speak.length;
          if (see.length && randomValue <= see.length) this.customEmote(`${pick(see)}`);
          else this.customEmote(`${pick(hear)}`);
        }
      } else this.say(pick(this.speak));
      return;
    }
    if (!hear.length && see.length) this.customEmote(`${pick(see)}`);
    if (hear.length && !see.length) this.customEmote(`${pick(hear)}`);
    if (hear.length && see.length) {
      if (rand(1, hear.length + see.length) <= see.length) this.customEmote(`${pick(see)}`);
      else this.customEmote(`${pick(hear)}`);
    }
  }

  /** hud_type: /datum/hud, with nothing on it but the action buttons and alerts */
  override hudData(): HudPacket {
    return { kind: "none", actions: this.actionButtons(), alerts: this.thrownAlerts(), screenObjs: this.providedScreenObjs() };
  }
}

/** Set by combat/weapons.ts, so simple animals can shoot without importing the gun code */
export const combatHooks: { fireProjectile: ((type: string, from: Turf, target: Atom, firer: Mob | null) => unknown) | null } = { fireProjectile: null };

/** SSnpcpool.wait, in milliseconds: the time between hostile AI decisions */
const NPCPOOL_WAIT = 2000;
/** The things any hostile mob notices in its vision range besides mobs (hostile_machines) */
const HOSTILE_MACHINES = ["/obj/machinery/porta_turret", "/obj/mecha", "/obj/structure/destructible/clockwork/ocular_warden"];
/** Whether any of them (mobs/hostile_machines.ts) is within range of T (anywhere in a tile's reach, held or not), a superset of what the
 *  tile scan finds */
function hostileMachineNear(T: Turf, range: number): boolean {
  for (const cls of hostileMachineClasses) {
    for (const M of world.instancesOf(cls)) {
      const t = M.getTurf();
      if (t && t.z === T.z && Math.abs(t.x - T.x) <= range && Math.abs(t.y - T.y) <= range) return true;
    }
  }
  return false;
}
/** What a hostile mob hiding target can be inside, to be dug out of (FindHidden()) */
const HIDING_PLACES = ["/obj/structure/closet", "/obj/machinery/disposal", "/obj/machinery/sleeper"];

/**
 * Hostile mobs (hostile.dm): they list what they can see, pick something they can attack, chase it (or keep their
 * distance and shoot), sidestep in melee, smash their way through obstacles and out of confinement, dig hidden
 * targets out of lockers, lose interest in what they can't reach, and go idle when there's nothing to fight
 */
export class HostileAnimal extends SimpleAnimal {
  override type = "/mob/living/simple_animal/hostile";
  override faction = ["hostile"];
  override stopAutomatedMovementWhenPulled = 0;
  override objDamage = 40;
  /** ENVIRONMENT_SMASH_STRUCTURES: closets, tables, racks and the like */
  override environmentSmash = ENVIRONMENT_SMASH_STRUCTURES;
  target: Atom | null = null;
  ranged = 0;
  /** Shots per volley */
  rapid = 0;
  /** Time between rapid fire shots */
  rapidFireDelay = 200;
  dodging = false;
  /** Closing in, so it dodges */
  approachingTarget = false;
  /** In melee, so it sidesteps */
  inMelee = false;
  dodgeProb = 30;
  /** Sidesteps per npc pool cycle in melee */
  sidestepPerCycle = 1;
  projectiletype: string | null = null;
  projectilesound: string | null = null;
  casingtype: string | null = null;
  /** Delay for the automated movement, in ticks */
  moveToDelay = 300;
  friends = new Set<Atom>();
  emoteTaunt: string[] = [];
  tauntChance = 0;
  private initialTauntChance = 0;
  /** Melee attacks between each npc pool tick, spread evenly */
  rapidMelee = 1;
  /** Close enough to start preparing to hit them, with rapid_melee */
  meleeQueueDistance = 4;
  rangedMessage = "fires";
  /** world.time of the next ranged attack */
  rangedCooldown = 0;
  rangedCooldownTime = 3000;
  /** Fires at a target it can't see, if it smashes its way about */
  rangedIgnoresVision = false;
  /** Holds fire when a friend is in the line */
  checkFriendlyFire = 0;
  /** Runs from targets this close, in tiles */
  retreatDistance: number | null = null;
  /** The closest it approaches, so ranged mobs keep their distance */
  minimumDistance = 1;
  /** The scrutinous searching: stat_attack, friends and attack_same */
  robustSearching = 0;
  visionRange = 9;
  /** The search radius once aggro */
  aggroVisionRange = 9;
  /** initial(vision_range) */
  baseVisionRange = 9;
  /** 0 mobs only; 1 objects too; 2 objects, ignoring mobs until hurt; 3 objects only, even when attacked */
  searchObjects = 0;
  private initialSearchObjects = 0;
  private searchObjectsTimerId: TimerId | null = null;
  /** The delay before it regains its old search_objects after being attacked */
  searchObjectsRegainTime = 3000;
  /** The object types it goes after with search_objects, subtypes included */
  wantedObjects: string[] = [];
  /** The worst state a mob can be in for it to still go after it, with robust searching */
  statAttack = Stat.Conscious;
  /** Its own faction is fair game too */
  attackSame = 0;
  /** Where range and attack calculations are made from, when not the mob itself (a pilot's mech) */
  targetsFrom: Atom | null = null;
  /** Every object is a wanted one */
  attackAllObjects = false;
  private losePatienceTimerId: TimerId | null = null;
  /** Gives up on a target it hasn't managed to attack in this long (stuck) */
  losePatienceTimeout = 30000;

  override initialize() {
    super.initialize();
    this.baseVisionRange = this.visionRange;
    this.initialTauntChance = this.tauntChance;
    this.initialSearchObjects = this.searchObjects;
    // The typetree's wanted_objects is a list of {$type} paths
    this.wantedObjects = (this.wantedObjects as unknown[]).map((p) => pathOf(p)?.replace(/\/$/, "") ?? "").filter(Boolean);
    // And its projectile and casing types are {$type} paths too
    this.projectiletype = pathOf(this.projectiletype);
    this.casingtype = pathOf(this.casingtype);
  }

  override destroy() {
    this.targetsFrom = null;
    super.destroy();
  }

  /** targets_from, defaulting to the mob itself */
  get from(): Atom {
    return this.targetsFrom ?? (this as Atom);
  }

  /** Life(): dead, it stops walking */
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead) this.walk(0);
  }

  /** handle_automated_action(): look around, break out of confinement, chase and fight, or go idle with nothing to do */
  override handleAutomatedAction(): unknown {
    if (this.aiStatus === AIStatus.Off) return 0;
    // We look around for potential targets and make it a list for later use
    const possibleTargets = this.listTargets();
    if (this.environmentSmash) this.escapeConfinement();
    if (this.aiCanContinue(possibleTargets)) {
      if (this.target && !this.target.destroyed && !this.from.adjacent(this.target)) this.destroyPathToTarget();
      // If we lose our target, we try to acquire a new one, otherwise we go idle
      if (!this.moveToTarget(possibleTargets) && this.aiShouldSleep(possibleTargets)) this.toggleAi(AIStatus.Idle);
    }
    return 1;
  }

  /** handle_automated_movement(): in melee, sidesteps through the cycle */
  override handleAutomatedMovement(): unknown {
    const r = super.handleAutomatedMovement();
    const t = this.target;
    if (this.dodging && t && this.inMelee && this.loc?.isTurf() && t.loc?.isTurf()) {
      if (this.sidestepPerCycle > 1) {
        // For more than one, they're spread equally
        const sidestepDelay = NPCPOOL_WAIT / this.sidestepPerCycle;
        for (let i = 1; i <= this.sidestepPerCycle; i++) this.addTimer(() => this.sidestep(), (i - 1) * sidestepDelay);
      } else this.addTimer(() => this.sidestep(), rand(1, NPCPOOL_WAIT / 100) * 100); // Otherwise random, to keep players guessing
    }
    return r;
  }

  /** sidestep(): a step around the target, still facing it */
  sidestep() {
    const t = this.target;
    if (!t || !t.loc?.isTurf() || !this.loc?.isTurf() || this.stat === Stat.Dead) return;
    const targetDir = dirTo(this.x, this.y, t.x, t.y);
    const diagonal = !!(targetDir & (targetDir - 1));
    const chosen = diagonal ? pick([-45, 0, 45]) : pick([-90, -45, 0, 45, 90]);
    if (!chosen) return;
    this.step(turnDir(targetDir, chosen));
    // Looks better if they keep looking at you when dodging
    this.faceAtom(t);
  }

  /** attacked_by(): hit with something while it has no target, it goes for whoever did it */
  override attackedBy(item: Item, user: Mob) {
    if (this.stat === Stat.Conscious && !this.target && this.aiStatus !== AIStatus.Off && !this.client && user) this.findTarget([user], true);
    super.attackedBy(item, user);
  }

  /** bullet_act(), before the hit lands: shot with no target, it goes for a near enough shooter and heads for where it came from */
  /** bullet_act(): shot while idle, it turns on whoever fired (if it can see them) and heads for where it came from */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (this.stat === Stat.Conscious && !this.target && this.aiStatus !== AIStatus.Off && !this.client) {
      if (P.firer && getDist(this, P.firer) <= this.aggroVisionRange) this.findTarget([P.firer], true);
      if (P.starting) this.goto(P.starting, this.moveToDelay, 3);
    }
    return super.bulletAct(P, defZone);
  }

  // ---- targeting and aggression ----

  /** ListTargets(): what it can see. Mobs and hostile machines, or with search_objects, objects and mobs */
  listTargets(): Atom[] {
    const from = this.from;
    const T = from.getTurf();
    if (!T) return [];
    const out: Atom[] = [];
    if (!this.searchObjects) {
      // hearers(), less itself
      for (const m of world.mobsInView(from, this.visionRange)) if (m !== this && m.loc?.isTurf()) out.push(m);
      if (!hostileMachineNear(T, this.visionRange)) return out;
      for (const t of world.turfsInRange(T, this.visionRange)) {
        for (const HM of t.contents) if (HOSTILE_MACHINES.some((p) => HM.isType(p)) && world.inView(from, HM, this.visionRange)) out.push(HM);
      }
      return out;
    }
    // oview(): the objects, then the mobs. The view is worked out once, not once a tile (world.inView() each)
    const seen: Atom[] = [];
    const R = this.visionRange;
    const mask = world.visibleMask(T.x, T.y, T.z, R, R);
    const W = R * 2 + 1;
    // turfsInRange()'s order: by column, then up each one
    for (let dx = -R; dx <= R; dx++) {
      for (let dy = -R; dy <= R; dy++) {
        // The mask's rows go down from the top; its own tile is always in view (it holds the viewer)
        if ((dx || dy) && !mask[(R - dy) * W + dx + R]) continue;
        const t = world.turfAt(T.x + dx, T.y + dy, T.z);
        if (t) for (const A of t.contents) seen.push(A);
      }
    }
    for (const A of seen) if (A instanceof Obj) out.push(A);
    for (const A of seen) if (A instanceof Mob && A !== from && A !== this) out.push(A);
    return out;
  }

  /** FindTarget(): of what it can see, a Found() one, or else one it can attack; picks and takes it on */
  findTarget(possibleTargets: Atom[] | null = null, hasTargetsList = false): Atom | null {
    let candidates: Atom[] = [];
    const list = hasTargetsList && possibleTargets ? possibleTargets : this.listTargets();
    for (const A of list) {
      // Just in case people want to override targetting
      if (this.found(A)) {
        candidates = [A];
        break;
      }
      if (this.canAttack(A)) candidates.push(A);
    }
    const target = this.pickTarget(candidates);
    this.giveTarget(target);
    return target;
  }

  /** PossibleThreats(): what it could attack right now */
  possibleThreats(): Atom[] {
    let out: Atom[] = [];
    for (const A of this.listTargets()) {
      if (this.found(A)) {
        out = [A];
        break;
      }
      if (this.canAttack(A)) out.push(A);
    }
    return out;
  }

  /** Found(): a target it wants above all others, for the kinds that have one */
  found(_A: Atom): boolean {
    return false;
  }

  /** PickTarget(): with a target already, only ones no further away; then one at random */
  pickTarget(targets: Atom[]): Atom | null {
    let pool = targets;
    if (this.target) {
      const targetDist = getDist(this.from, this.target);
      pool = targets.filter((A) => !(targetDist < getDist(this.from, A)));
    }
    return pool.length ? pick(pool) : null;
  }

  /** CanAttack(): whether a possible target is one it would go after */
  canAttack(theTarget: Atom | null): boolean {
    // Bail out on invalids
    if (!theTarget || theTarget.isTurf()) return false;
    // Target is in godmode, ignore it
    if (theTarget instanceof Living && theTarget.hasTrait(Trait.Godmode)) return false;
    // Invisible to us, forget it
    if (this.seeInvisible < theTarget.invisibility) return false;
    if (this.searchObjects < 2) {
      if (theTarget instanceof Living) {
        const factionCheck = this.factionCheckMob(theTarget);
        if (this.robustSearching) {
          if (factionCheck && !this.attackSame) return false;
          if (theTarget.stat > this.statAttack) return false;
          if (this.friends.has(theTarget)) return false;
        } else if ((factionCheck && !this.attackSame) || theTarget.stat) return false;
        return true;
      }
      if (theTarget.isType("/obj/mecha")) {
        // Just so we don't attack empty mechs
        const occupant = (theTarget as Atom & { occupant: Atom | null }).occupant;
        if (occupant && this.canAttack(occupant)) return true;
      }
      if (theTarget.isType("/obj/machinery/porta_turret")) {
        const P = theTarget as Atom & { inFaction(m: Atom): boolean; hasCover: boolean; raised: boolean; stat: number };
        // Not a turret of our faction, an invincible one under cover, or a broken one
        if (P.inFaction(this)) return false;
        if (P.hasCover && !P.raised) return false;
        if (P.stat & BROKEN) return false;
        return true;
      }
      if (theTarget.isType("/obj/structure/destructible/clockwork/ocular_warden")) return (theTarget as Atom & { target: Atom | null }).target === this;
    }
    if (theTarget instanceof Obj && (this.attackAllObjects || this.wantedObjects.some((p) => theTarget.isType(p)))) return true;
    return false;
  }

  /** GiveTarget(): it has a target, and the patience to go with it */
  giveTarget(newTarget: Atom | null) {
    this.target = newTarget;
    this.losePatience();
    if (!newTarget) return false;
    this.gainPatience();
    this.aggro();
    return true;
  }

  /** MeleeAction(): a hit, or rapid_melee's spread through the cycle */
  meleeAction(patience = true) {
    if (this.rapidMelee > 1) {
      const delay = NPCPOOL_WAIT / this.rapidMelee;
      for (let i = 1; i <= this.rapidMelee; i++) this.addTimer(() => this.checkAndAttack(), (i - 1) * delay);
    } else if (this.target) this.attackTarget(this.target);
    if (patience) this.gainPatience();
  }

  /** CheckAndAttack(): a queued rapid hit lands if the target is still in reach */
  checkAndAttack() {
    const t = this.target;
    if (t && this.from.loc?.isTurf() && t.adjacent(this.from) && !this.incapacitated()) this.attackTarget(t);
  }

  /** MoveToTarget(): shoot from range, run or close in, hit them when they're next to us; hidden ones get dug out */
  moveToTarget(possibleTargets: Atom[]): boolean {
    this.stopAutomatedMovement = 1;
    const t = this.target;
    if (!t || !this.canAttack(t)) {
      this.loseTarget();
      return false;
    }
    if (possibleTargets.includes(t)) {
      const T = this.getTurf();
      if (!T || t.z !== T.z) {
        this.loseTarget();
        return false;
      }
      const targetDistance = getDist(this.from, t);
      // Not in range for a melee attack, and the ranged attack's off cooldown
      if (this.ranged && !t.adjacent(this.from) && this.rangedCooldown <= world.time) this.openFire(t);
      // Drifting
      if (!processSpacemove(this)) {
        this.walk(0);
        return true;
      }
      // Too close: run. Otherwise get to the minimum distance, so they're chased
      if (this.retreatDistance !== null && targetDistance <= this.retreatDistance) this.walkAway(t, this.retreatDistance, this.moveToDelay / 2);
      else this.goto(t, this.moveToDelay, this.minimumDistance);
      if (this.target) {
        if (this.from.loc?.isTurf() && this.target.adjacent(this.from)) this.meleeAction();
        else {
          if (this.rapidMelee > 1 && targetDistance <= this.meleeQueueDistance) this.meleeAction(false);
          // Only preparing to strike, so no sidestepping yet
          this.inMelee = false;
        }
        return true;
      }
      return false;
    }
    if (this.environmentSmash) {
      // We can't see our target, but it's in our vision range still
      if (t.loc && getDist(this.from, t.loc) <= this.visionRange) {
        if (this.rangedIgnoresVision && this.rangedCooldown <= world.time) this.openFire(t);
        // Smashing through walls, vision doesn't matter any more
        if (this.environmentSmash & (ENVIRONMENT_SMASH_WALLS | ENVIRONMENT_SMASH_RWALLS)) {
          this.goto(t, this.moveToDelay, this.minimumDistance);
          this.findHidden();
          return true;
        }
        if (this.findHidden()) return true;
      }
    }
    this.loseTarget();
    return false;
  }

  /** Goto(): walk_to(), dodging on the way if it's the target */
  goto(target: Atom, delay: number, minimumDistance: number) {
    this.approachingTarget = target === this.target;
    // walk_to()'s Lag counts ticks, and move_to_delay is given in its place: half of it in milliseconds, as the ticks were
    this.walkTo(target, minimumDistance, delay / 2);
  }

  /** adjustHealth(): hurt, it forgets the object it was after, wakes up, and may change targets */
  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (!this.userkey && !this.stat && this.searchObjects < 3 && r > 0) {
      if (this.searchObjects) {
        // More concerned with fight or flight than the item it was looking at
        this.target = null;
        this.loseSearchObjects();
      }
      if (this.aiStatus !== AIStatus.On && this.aiStatus !== AIStatus.Off) {
        this.toggleAi(AIStatus.On);
        this.findTarget();
      } else if (this.target && prob(40)) this.findTarget(); // No more pulling a mob forever while a second player attacks it
    }
    return r;
  }

  /** AttackingTarget(): attack_animal() on it, and into melee; returns whether it landed */
  attackTarget(t: Atom): boolean {
    world.events.emit("hostileAttackingTarget", this, t);
    this.inMelee = true;
    return t.attackAnimal(this);
  }

  /** Aggro(): looking further, and taunting the target now and then */
  aggro() {
    this.visionRange = this.aggroVisionRange;
    if (this.target && this.emoteTaunt.length && prob(this.tauntChance)) {
      this.customEmote(`${pick(this.emoteTaunt)} at ${this.target.name}.`);
      this.tauntChance = Math.max(this.tauntChance - 7, 2);
    }
  }

  /** LoseAggro() */
  loseAggro() {
    this.stopAutomatedMovement = 0;
    this.visionRange = this.baseVisionRange;
    this.tauntChance = this.initialTauntChance;
  }

  /** LoseTarget() */
  loseTarget() {
    this.target = null;
    this.approachingTarget = false;
    this.inMelee = false;
    this.walk(0);
    this.loseAggro();
  }

  override death(gibbed = false) {
    this.loseTarget();
    super.death(gibbed);
  }

  /** summon_backup(): calls the mobs of its faction in sight to it, with a chime */
  summonBackup(distance: number, exactFactionMatch = false) {
    this.doAlertAnimation(this);
    this.playSound("sound/machines/chime.ogg", 50, true, -1);
    for (const M of world.mobsInView(this.from, distance)) {
      if (!(M instanceof HostileAnimal) || M === this || !this.factionCheckMob(M, exactFactionMatch)) continue;
      if (M.aiStatus === AIStatus.Off) return;
      M.goto(this, M.moveToDelay, M.minimumDistance);
    }
  }

  /** CheckFriendlyFire(): a friend on the line to the target */
  friendlyFireCheck(A: Atom): boolean {
    if (!this.checkFriendlyFire) return false;
    const from = this.getTurf();
    const to = A.getTurf();
    if (!from || !to) return false;
    // Not 100% reliable, but faster than simulating the actual trajectory
    for (const T of getLine(from, to)) {
      for (const L of T.contents) {
        if (!(L instanceof Living) || L === this || L === A) continue;
        if (this.factionCheckMob(L) && !this.attackSame) return true;
      }
    }
    return false;
  }

  /** OpenFire(): a volley at the target */
  openFire(A: Atom) {
    if (this.friendlyFireCheck(A)) return;
    this.visibleMessage(`<span class='danger'><b>${escapeHtml(this.name)}</b> ${escapeHtml(this.rangedMessage)} at ${escapeHtml(A.name)}!</span>`);
    if (this.rapid > 1) for (let i = 1; i <= this.rapid; i++) this.addTimer(() => this.shoot(A), (i - 1) * this.rapidFireDelay);
    else this.shoot(A);
    this.rangedCooldown = world.time + this.rangedCooldownTime;
  }

  /** Shoot(): a casing fired, or a bare projectile, from targets_from */
  shoot(targetedAtom: Atom) {
    if (targetedAtom.destroyed || targetedAtom === this.from.loc || targetedAtom === this.from) return;
    const startloc = this.from.getTurf();
    if (!startloc || !combatHooks.fireProjectile) return;
    if (this.casingtype) {
      const type = pathOf((resolvedVars(this.casingtype) as { projectileType?: unknown }).projectileType);
      // The spent casing
      world.spawn(this.casingtype, startloc);
      if (this.projectilesound) this.playSound(this.projectilesound, 100, true);
      if (type) combatHooks.fireProjectile(type, startloc, targetedAtom, this);
    } else if (this.projectiletype) {
      if (this.projectilesound) this.playSound(this.projectilesound, 100, true);
      // Mindless mobs firing in space aren't sent drifting
      if (this.aiStatus !== AIStatus.On) newtonianMove(this, dirTo(targetedAtom.x, targetedAtom.y, startloc.x, startloc.y));
      return combatHooks.fireProjectile(this.projectiletype, startloc, targetedAtom, this);
    }
  }

  /** CanSmashTurfs() */
  canSmashTurfs(T: Turf): boolean {
    return T.isType("/turf/closed/wall") || T.isType("/turf/closed/mineral");
  }

  /** Move(): closing in on the target, it dodges now and then */
  override step(dir: number, ignoreAnchored = false): boolean {
    if (this.dodging && this.approachingTarget && prob(this.dodgeProb) && !this.movingDiagonally && this.loc?.isTurf()) return this.dodge(dir);
    return super.step(dir, ignoreAnchored);
  }

  /** dodge(): swerving to one side on the way at the target, or carrying straight on if it can't */
  dodge(moveDirection: number): boolean {
    const cdir = turnDir(moveDirection, 45);
    const ccdir = turnDir(moveDirection, -45);
    this.dodging = false;
    let moved = super.step(pick([cdir, ccdir]));
    // Can't dodge there, so we just carry on
    if (!moved) moved = super.step(moveDirection);
    this.dodging = true;
    return moved;
  }

  /** DestroyObjectsInDirection(): a wall it can smash, or a dense machine or structure in the way */
  destroyObjectsInDirection(direction: number) {
    const T = this.from.getTurf()?.getStep(direction);
    if (!T || T.destroyed) return;
    if (T.adjacent(this.from) && this.canSmashTurfs(T)) {
      T.attackAnimal(this);
      return;
    }
    for (const O of T.contents) {
      if (!(O instanceof Obj) || !O.adjacent(this.from)) continue;
      if ((O.isType("/obj/machinery") || O.isType("/obj/structure")) && O.density && this.environmentSmash >= ENVIRONMENT_SMASH_STRUCTURES && !O.isObscured()) {
        O.attackAnimal(this);
        return;
      }
    }
  }

  /** DestroyPathToTarget(): whatever's in the way toward the target, both ways round a diagonal */
  destroyPathToTarget() {
    if (!this.environmentSmash || !this.target) return;
    this.escapeConfinement();
    const dirToTarget = dirTo(this.from.x, this.from.y, this.target.x, this.target.y);
    // A diagonal needs two directions hit
    const dirList = dirToTarget & (dirToTarget - 1) ? CARDINALS.filter((d) => d & dirToTarget) : [dirToTarget];
    for (const direction of dirList) this.destroyObjectsInDirection(direction);
  }

  /** DestroySurroundings(): everything around it, for the megafauna */
  destroySurroundings() {
    if (!this.environmentSmash) return;
    this.escapeConfinement();
    for (const dir of CARDINALS) this.destroyObjectsInDirection(dir);
  }

  /** EscapeConfinement(): bang on whatever it's buckled to or shut in until it gets out */
  escapeConfinement() {
    if (this.buckledTo) this.buckledTo.attackAnimal(this);
    const loc = this.from.loc;
    if (loc && !loc.isTurf()) loc.attackAnimal(this);
  }

  /** FindHidden(): a target in a locker, disposal bin or sleeper; go there and break it open */
  findHidden(): boolean {
    const A = this.target?.loc;
    if (!A || !HIDING_PLACES.some((p) => A.isType(p))) return false;
    this.goto(A, this.moveToDelay, this.minimumDistance);
    if (A.adjacent(this.from)) A.attackAnimal(this);
    return true;
  }

  /** RangedAttack(): a player firing */
  override rangedAttack(A: Atom, params: ClickParams) {
    if (this.ranged && this.rangedCooldown <= world.time) {
      this.target = A;
      this.openFire(A);
    }
    super.rangedAttack(A, params);
  }

  /** UnarmedAttack(): what's clicked becomes the target and is attacked, unless a dextrous one handles an object */
  override unarmedAttack(A: Atom, proximity: boolean) {
    this.target = A;
    if (this.dextrous && !(A instanceof Mob)) return super.unarmedAttack(A, proximity);
    this.attackTarget(A);
  }

  // ---- AI status ----

  /** AICanContinue(): awake, or idling with a target to wake up for */
  aiCanContinue(possibleTargets: Atom[]): boolean {
    if (this.aiStatus === AIStatus.On) return true;
    if (this.aiStatus === AIStatus.Idle) {
      if (!this.findTarget(possibleTargets, true)) return false;
      // Wake up for more than one Life() cycle
      this.toggleAi(AIStatus.On);
      return true;
    }
    return false;
  }

  /** AIShouldSleep() */
  aiShouldSleep(possibleTargets: Atom[]): boolean {
    return !this.findTarget(possibleTargets, true);
  }

  /** GainPatience(): loses the target if it can't attack it in time, probably being stuck */
  gainPatience() {
    if (!this.losePatienceTimeout) return;
    this.losePatience();
    this.losePatienceTimerId = this.addTimer(() => this.loseTarget(), this.losePatienceTimeout, TimerFlag.Stoppable);
  }

  /** LosePatience() */
  losePatience() {
    deltimer(this.losePatienceTimerId);
  }

  /** LoseSearchObjects(): hurt, it fights back for a while */
  loseSearchObjects() {
    this.searchObjects = 0;
    deltimer(this.searchObjectsTimerId);
    this.searchObjectsTimerId = this.addTimer(() => this.regainSearchObjects(), this.searchObjectsRegainTime, TimerFlag.Stoppable);
  }

  /** RegainSearchObjects() */
  regainSearchObjects(value = 0) {
    this.searchObjects = value || this.initialSearchObjects;
  }

  /** consider_wakeup(): switched off with no players on its z-level; woken when it finds a target */
  override considerWakeup() {
    super.considerWakeup();
    const T = this.getTurf();
    if (!T) return;
    if (!clientsByZlevel(T.z).length) {
      this.toggleAi(AIStatus.ZOff);
      return;
    }
    const cheapSearch = T.z !== world.stationZ;
    const tlist = cheapSearch ? this.listTargetsLazy(T.z) : this.listTargets();
    if (this.aiStatus === AIStatus.Idle && this.findTarget(tlist, true)) {
      // Try again with full effort
      if (cheapSearch) this.findTarget();
      this.toggleAi(AIStatus.On);
    }
  }

  /** ListTargetsLazy(): just the players on the level near enough, or the machines they're in */
  listTargetsLazy(z: number): Atom[] {
    const out: Atom[] = [];
    for (const M of clientsByZlevel(z)) {
      if (getDist(M, this) >= this.visionRange) continue;
      if (M.loc?.isTurf()) out.push(M);
      else if (M.loc && HOSTILE_MACHINES.some((p) => M.loc!.isType(p))) out.push(M.loc);
    }
    return out;
  }
}

/** get_dist() */
function getDist(a: Atom, b: Atom): number {
  const A = a.getTurf();
  const B = b.getTurf();
  if (!A || !B) return Infinity;
  return Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y));
}

/**
 * retaliate.dm: peaceful until hurt. Then everything it can see outside its faction (or inside it, for the
 * attack_same ones like goats) becomes an enemy, its friends nearby join in, and it only ever fights enemies
 */
export class RetaliateAnimal extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/retaliate";
  enemies = new Set<Atom>();

  /** Found(): a conscious enemy (the dead ones are forgotten), or a mech with someone in it */
  override found(A: Atom): boolean {
    if (A instanceof Living) {
      if (!A.stat) return true;
      this.enemies.delete(A);
      return false;
    }
    return A.isType("/obj/mecha") && !!(A as Atom & { occupant: Atom | null }).occupant;
  }

  /** ListTargets(): only its enemies */
  override listTargets(): Atom[] {
    if (!this.enemies.size) return [];
    return super.listTargets().filter((A) => this.enemies.has(A));
  }

  /** Retaliate(): everyone in view outside its faction (or in it, attacking its own) is an enemy, shared with its friends */
  retaliate() {
    const around: Atom[] = [];
    const T = this.getTurf();
    if (T) for (const t of world.turfsInRange(T, this.visionRange)) if (world.inView(this, t, this.visionRange)) around.push(...t.contents);
    for (const A of around) {
      if (A === this) continue;
      if (A instanceof Living) {
        if ((this.factionCheckMob(A) && this.attackSame) || !this.factionCheckMob(A)) this.enemies.add(A);
      } else if (A.isType("/obj/mecha")) {
        const occupant = (A as Atom & { occupant: Atom | null }).occupant;
        if (occupant) {
          this.enemies.add(A);
          this.enemies.add(occupant);
        }
      }
    }
    for (const H of around) {
      if (H instanceof RetaliateAnimal && this.factionCheckMob(H) && !this.attackSame && !H.attackSame) for (const E of this.enemies) H.enemies.add(E);
    }
    return 0;
  }

  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (r > 0 && this.stat === Stat.Conscious) this.retaliate();
    return r;
  }
}

/** Pets: ian, runtime, poly etc. They're simple animals that don't fight back */
export class Pet extends SimpleAnimal {
  override type = "/mob/living/simple_animal/pet";
}

/** SSnpcpool: every awake simple animal without a player moves, acts and talks */
class NpcPoolSubsystem extends Subsystem {
  override name = "npcpool";
  override wait = 2000;
  override priority = 32;
  override fire() {
    for (const SA of world.mobs) {
      if (!(SA instanceof SimpleAnimal) || SA.aiStatus !== AIStatus.On || SA.userkey || SA.notransform) continue;
      try {
        if (SA.stat !== Stat.Dead) SA.handleAutomatedMovement();
        if (SA.stat !== Stat.Dead) SA.handleAutomatedAction();
        if (SA.stat !== Stat.Dead) SA.handleAutomatedSpeech();
      } catch (e) {
        console.warn(`npc ${SA.type} AI threw an error`, e);
      }
    }
  }
}
Master.add(new NpcPoolSubsystem());

/** SSidlenpcpool: idling simple animals still wander, and check whether to wake up */
class IdleNpcPoolSubsystem extends Subsystem {
  override name = "idlenpcpool";
  override wait = 6000;
  override priority = 33;
  override fire() {
    for (const SA of world.mobs) {
      if (!(SA instanceof SimpleAnimal) || SA.aiStatus !== AIStatus.Idle || SA.userkey) continue;
      try {
        if (SA.stat !== Stat.Dead) SA.handleAutomatedMovement();
        if (SA.stat !== Stat.Dead) SA.considerWakeup();
      } catch (e) {
        console.warn(`idle npc ${SA.type} threw an error`, e);
      }
    }
  }
}
Master.add(new IdleNpcPoolSubsystem());

/** SSmobs.clients_by_zlevel[z]: the living mobs with a player on a z-level */
export function clientsByZlevel(z: number): Living[] {
  const out: Living[] = [];
  for (const m of world.mobs) if (m instanceof Living && m.client && m.getTurf()?.z === z) out.push(m);
  return out;
}

/** update_z(): a player's living mob arriving on a z-level wakes the animals switched off for want of players there */
function wakeZlevel(z: number) {
  for (const SA of world.mobs) if (SA instanceof SimpleAnimal && SA.aiStatus === AIStatus.ZOff && SA.getTurf()?.z === z) SA.toggleAi(AIStatus.On);
}
world.events.on("mobLogin", (m: Mob) => {
  const z = m instanceof Living ? m.getTurf()?.z : undefined;
  if (z) wakeZlevel(z);
});
world.events.on("movableZChanged", (AM: Atom, oldZ: number, newZ: number) => {
  if (AM instanceof Living && AM.client && newZ) wakeZlevel(newZ);
  // onTransitZ(): one switched off for want of players goes back to how it started on its new level
  if (AM instanceof SimpleAnimal && AM.aiStatus === AIStatus.ZOff && oldZ !== newZ) AM.toggleAi(AM.initialAiStatus);
});

/** /mob/living/simple_animal/cockroach: squashed underfoot half the time, immune to explosions and to the nuke */
class Cockroach extends SimpleAnimal {
  override type = "/mob/living/simple_animal/cockroach";
  squishChance = 50;

  override death(gibbed = false) {
    // If the nuke is going off, then cockroaches are invincible. Keeps the nuke from killing them, cause cockroaches are immune to nukes.
    if (currentRoundState().stationWasNuked()) return;
    super.death(gibbed);
  }

  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    if (AM instanceof Mob) {
      if (!(AM instanceof Living)) return;
      if (AM.mobSize > MobSize.Small && !(AM.movementType & MovementType.Flying)) {
        if (prob(this.squishChance)) {
          AM.visibleMessage(`<span class='notice'>${escapeHtml(AM.name)} squashed ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You squashed ${escapeHtml(this.name)}.</span>`);
          // Kills a normal cockroach
          this.adjustBruteLoss(1);
        } else this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} avoids getting crushed.</span>`);
      }
    } else if (AM.isType("/obj/structure")) {
      if (prob(this.squishChance)) {
        AM.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} was crushed under ${escapeHtml(AM.name)}.</span>`);
        this.adjustBruteLoss(1);
      } else this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} avoids getting crushed.</span>`);
    }
  }

  /** Explosions are a terrible way to handle a cockroach */
  override exAct() {}
}

registerType("/mob/living/simple_animal", SimpleAnimal);
registerType("/mob/living/simple_animal/cockroach", Cockroach);
registerType("/mob/living/simple_animal/hostile", HostileAnimal);
registerType("/mob/living/simple_animal/hostile/retaliate", RetaliateAnimal);
