// /mob/living - mobs that can get hurt, which is most of them.
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { ReagentMethod } from "../reagents/reagent";
import { getSafeBlood, BLOOD_VOLUME_BAD, BLOOD_VOLUME_MAXIMUM, type BloodData } from "../reagents/blood_types";
import { BulletAct, EmpProtect } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { COMBAT_MESSAGE_RANGE } from "../../engine/atom";
import { STAGE_SIX } from "../../engine/singularity_stage";
import type { Mecha } from "../mecha/mecha";
import type { ChatType, HudPacket } from "@vmstation/shared";
import { turnDir, dirTo, dirOffset, ALL_DIRS, NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { Mob, Stat, Intent, StatusFlag, CLICK_CD_MELEE, CLICK_CD_RESIST, NODROP, factionRef, inRange, MessageType } from "../../engine/mob";
import { Item, TRIGGER_GUARD_ALLOW_ALL, type AttackType } from "../../engine/item";
import { Atom } from "../../engine/atom";
import { Movable, type ThrownThing, PASSMOB, MOVE_FORCE_CRUSH_RATIO, MOVE_FORCE_FORCEPUSH_RATIO, MOVE_FORCE_PUSH_RATIO, MovementType } from "../../engine/movable";
import { Obj, type AnimalAttacker } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import type { LanguageHolder } from "../../engine/language_holder";
import { T0C } from "../atmos/gas";
import type { Window } from "../objects/windows";
import type { Implant } from "../items/implants";
import type { Tether } from "../effects/tether";
import type { Slime } from "./slime";
import { escapeHtml, NOJAUNT_1, TESLA_IGNORE_1 } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { capitalize, getLine, pick, prob, pTheir, pThey, pAre, rand, stationTimeTimestamp, theName } from "../util";
import { closeUIFor } from "../ui";
import { Trait, TraitSet } from "../../engine/traits";
import { Fullscreen } from "../../engine/fullscreen";
import { BODY_ZONE_CHEST, parseZone, ranZone } from "./bodyparts";
import { gameOptions } from "../gamemodes/game_options";
import { BODYTEMP_NORMAL, NUTRITION_LEVEL_FED, NUTRITION_LEVEL_START_MAX, NUTRITION_LEVEL_START_MIN } from "./species_defines";

/** One alert on the HUD */
export type AlertEntry = NonNullable<HudPacket["alerts"]>[number];

/** An /obj/screen/alert that keeps a state of its own, such as an icon that turns as it processes */
export interface ScreenAlert {
  /** What it shows over its type's defaults */
  hudEntry(): Partial<AlertEntry>;
  destroy(): void;
}

/** The /obj/screen/alert types built as objects when thrown */
const SCREEN_ALERT_CLASSES = new Map<string, (viewer: Living) => ScreenAlert>();

/** Register an alert type that has its own object */
export function registerScreenAlert(type: string, make: (viewer: Living) => ScreenAlert): void {
  SCREEN_ALERT_CLASSES.set(type, make);
}

export const HEALTH_THRESHOLD_CRIT = 0;
export const HEALTH_THRESHOLD_FULLCRIT = -30;
export const HEALTH_THRESHOLD_DEAD = -100;

export type DamageKind = "brute" | "fire" | "burn" | "tox" | "oxy" | "clone" | "stamina" | "brain";

/** Grab states, same as tg */
/** Move() to an adjacent loc: a step towards it, blocked like any other */
function stepInto(AM: Movable, dest: Atom | null): boolean {
  if (!dest || !AM.loc) return false;
  return AM.step(dirTo(AM.x, AM.y, dest.x, dest.y)) && AM.loc === dest;
}

/** mob_size */
export enum MobSize {
  Tiny = 0,
  Small = 1,
  Human = 2,
  Large = 3,
}

/** incorporeal_move: how a mob drifts through walls */
export enum IncorporealMove {
  None = 0,
  /** Straight through anything */
  Basic = 1,
  /** The ninja's: a long shadowy leap half the time, with trailing shadows */
  Shadow = 2,
  /** The revenant's: blocked by salt, holy water and NOJAUNT turfs */
  Jaunt = 3,
}
/** MOVEMENT_DELAY_BUFFER and MOVEMENT_DELAY_BUFFER_DELTA: how late a held key can be and still keep the walking cadence */
const MOVEMENT_DELAY_BUFFER = 0.75;
const MOVEMENT_DELAY_BUFFER_DELTA = 1.25;
/** BASE_GRAB_RESIST_CHANCE */
const BASE_GRAB_RESIST_CHANCE = 30;

/** COMBAT_MESSAGE_RANGE: how far the blow-by-blow of a fight carries */
export { COMBAT_MESSAGE_RANGE };
export const GRAB_PASSIVE = 0;
export const GRAB_AGGRESSIVE = 1;
export const GRAB_NECK = 2;
export const GRAB_KILL = 3;
const GRAB_PIXEL_SHIFT_PASSIVE = 6;
const GRAB_PIXEL_SHIFT_AGGRESSIVE = 12;
const GRAB_PIXEL_SHIFT_NECK = 16;
const CLICK_CD_GRABBING = 10;

export type ScreenObj = NonNullable<HudPacket["screenObjs"]>[number];
/** A module's screen objects on living mobs' huds, and what clicking them does */
export interface ScreenObjProvider {
  objects(m: Living): ScreenObj[];
  /** True when the click was this provider's */
  click?(m: Living, id: string): boolean;
}

/** A simple animal as attack_animal() sees it */
export type AnimalAttackerLiving = Living & AnimalAttacker & { meleeDamageType: DamageKind; attacktext: string; attackSound: string | null };

/** STANDARD_GRAVITY: anything above this is high gravity, anything below no gravity */
const STANDARD_GRAVITY = 1;
/** GRAVITY_DAMAGE_TRESHOLD: starting with this value gravity will start to damage mobs */
const GRAVITY_DAMAGE_TRESHOLD = 3;

export { MessageType };

/** EFFECT_*: what apply_effect() does */
export const enum EffectType {
  Stun = "stun",
  Knockdown = "knockdown",
  Unconscious = "unconscious",
  Paralyze = "paralyze",
  Immobilize = "immobilize",
  Irradiate = "irradiate",
  Stutter = "stutter",
  Slur = "slur",
  EyeBlur = "eye_blur",
  Drowsy = "drowsy",
  Jitter = "jitter",
}

const MOB_LAYER = 4, LYING_MOB_LAYER = 3.8;
/** SCREWYHUD_*: what a lying health HUD shows */
export type Screwyhud = "" | "crit" | "dead" | "healthy";

/** One of movespeed_modification's entries: what it adds to the movement delay, for the movement types in movetypes (any,
 *  unless given) and none of blacklistedMovetypes */
export interface MovespeedModifier {
  slowdown: number;
  movetypes?: number;
  blacklistedMovetypes?: number;
  /** MOVE_CONFLICT_*: modifiers that don't add up */
  conflict?: string;
}
/** Modifiers that only help on your own two feet: no use while flying or floating */
export const ON_FOOT = { blacklistedMovetypes: MovementType.Flying | MovementType.Floating };
/** Modifiers that don't count while flying */
export const NOT_FLYING = { movetypes: ~MovementType.Flying };
/** A jetpack or thrusters, not both */
export const JETPACK_SPEED = { movetypes: MovementType.Floating, conflict: "JETPACK" };
/** PULL_PRONE_SLOWDOWN */
const PULL_PRONE_SLOWDOWN = 1.5;

export class Living extends Mob {
  /** The tether component holding it, if any */
  tether: Tether | null = null;
  /** Move(): COMSIG_MOVABLE_PRE_MOVE, a tether stopping the step */
  override canStepTo(dest: Turf): boolean {
    if (this.tether && !this.tether.checkTether(dest)) return false;
    return super.canStepTo(dest);
  }
  /** surgery next_step(): the surgery under way takes a help or disarm click, true when it does. The step's do_after
   *  runs on, and `otherwise` is called if it comes to nothing. Set by medical/surgery.ts */
  static surgeryStep: (user: Mob, target: Living, otherwise: () => void) => boolean = () => false;
  /** attempt_initiate_surgery(): drapes or a bedsheet start or cancel a procedure; false when there was none to start.
   *  Set by medical/surgery.ts */
  static initiateSurgery: (I: Item, target: Living, user: Mob) => Promise<boolean> = async () => false;

  /** The implants in the body */
  implants: Implant[] = [];
  /** can_be_implanted() */
  canBeImplanted(): boolean {
    return true;
  }

  /** has_limbs: arms and legs to brace against walls when the wind blows */
  hasLimbs = false;
  /** bubble_icon: what icon the mob uses for speech bubbles */
  bubbleIcon = "default";
  override type = "/mob/living";

  maxHealth = 100;
  health = 100;
  bruteLoss = 0;
  fireLoss = 0;
  toxLoss = 0;
  oxyLoss = 0;
  cloneLoss = 0;
  staminaLoss = 0;

  // Status effects. All are ms timestamps of when they wear off
  stunnedUntil = 0;
  knockdownUntil = 0;
  unconsciousUntil = 0;
  paralyzedUntil = 0;
  /** Chose to lie down */
  resting = false;
  /** The angle it lies at (resting, knocked down, crit, dead), 0 standing up */
  lying = 0;
  lyingPrev = 0;
  /** Jitter, dizzy, drunk etc, in "units" that tick down */
  jitteriness = 0;
  dizziness = 0;
  drunkenness = 0;
  /** Stored rads (original mob/living radiation). The genetics module does the effects */
  radiation = 0;
  /** weather_immunities: the weather (by its immunity_type) that can't touch us */
  weatherImmunities: string[] = [];
  /** Flat armor bonuses (nanites, etc) */
  armorMods: Record<string, number> = {};
  confused = 0;
  stuttering = 0;
  /** Hallucination points: one wears off each life tick, and while there are any you see things (hallucination.ts) */
  hallucination = 0;
  /** nutrition: how well fed it is (the NUTRITION_LEVEL_ defines) */
  nutrition = rand(NUTRITION_LEVEL_START_MIN, NUTRITION_LEVEL_START_MAX);
  /** adjust_nutrition() */
  adjustNutrition(change: number) {
    this.nutrition = Math.max(0, this.nutrition + change);
  }
  /** set_nutrition() */
  setNutrition(change: number) {
    this.nutrition = Math.max(0, change);
  }
  /** bloodcrawl: 0 for none, 1 (BLOODCRAWL) to crawl through blood, 2 (BLOODCRAWL_EAT) to drag the helpless in and eat them */
  bloodcrawl = 0;
  /** crit_threshold: health at or below this is soft crit. Low sanity raises it (game/mood.ts) */
  critThreshold = HEALTH_THRESHOLD_CRIT;
  slurring = 0;
  /** Drowsiness: blurred eyes and the chance of nodding off (carbon/handle_status_effects) */
  drowsyness = 0;
  silent = 0;
  eyeBlind = 0;
  eyeBlurry = 0;
  /** Ticks of deafness (a carbon's are its ears', medical/internal_organs/ears.ts) */
  protected _earDeaf = 0;
  get earDeaf() {
    return this._earDeaf;
  }
  set earDeaf(v: number) {
    this._earDeaf = v;
  }
  /** InCritical() */
  inCritical() {
    return this.health <= this.critThreshold && (this.stat === Stat.SoftCrit || this.stat === Stat.Unconscious);
  }
  /** InFullCritical() */
  inFullCritical() {
    return this.health <= HEALTH_THRESHOLD_FULLCRIT && this.stat === Stat.Unconscious;
  }
  /** succumb(): someone in critical condition gives up; whispered when it was their last words */
  succumb(whispered = false) {
    if (!this.inCritical()) return;
    log(LogCategory.Attack, `${this.userkey ?? "npc"}/${this.name} has ${whispered ? "whispered his final words" : "succumbed to death"} while in ${this.inFullCritical() ? "hard" : "soft"} critical with ${Math.round(this.health * 10) / 10} points of health!`);
    this.adjustOxyLoss(this.health - HEALTH_THRESHOLD_DEAD);
    this.updateHealth();
    if (!whispered) this.toChat("<span class='notice'>You have given up life and succumbed to death.</span>");
    this.death();
  }

  /** Deafness wears off by itself; a carbon's ears count it down instead */
  tickDeafness(seconds: number) {
    if (this.earDeaf) this.earDeaf = Math.max(0, this.earDeaf - seconds);
  }
  /** STATUS_EFFECT_STASIS: what's holding us (a stasis unit). Life stops while it does (machinery/stasis.ts) */
  stasisFrom: import("../../engine/atom").Atom | null = null;
  /** When the stasis began (ms), to move a corpse's time of death up by */
  stasisSince = 0;
  /** ventcrawler: 0 never, 1 only naked (monkeys, plastic golems), 2 always (mice, xenos) */
  ventcrawler = 0;
  /** Burning! */
  onFire = false;
  fireStacks = 0;
  bodytemperature = BODYTEMP_NORMAL;
  /** Grab state on whatever we're pulling */
  override grabState = GRAB_PASSIVE;
  /** now_pushing: partway through swapping places with or shoving something */
  nowPushing = false;
  /** Last time someone attacked us, for logs/hud */
  lastAttacker: string | null = null;
  /** true for monkeys/humans etc that can use items */
  dextrous = false;
  /** gibs/blood colour */
  bloodColor = "#a10808";
  /** Whether this mob can be pulled by a grab, or is too big */
  mobSize = 2;
  /** Sets AI behaviour that allows mobs to target and dismember limbs with their basic attack */
  limbDestroyer = 0;
  timeOfDeath = 0;
  /** tod: the station time it died at */
  tod = "";
  /** Suicide flag, for the cloner to refuse */
  suiciding = false;
  /** has an ai controller (simple mobs) */
  aiEnabled = false;
  /** Stuff we're immune to: "stun", "sleep", "shock", "pierce" etc */
  traits = new TraitSet();
  /** digitalcamo: the AI can't track this mob through the cameras, and it looks uncanny up close */
  digitalCamo = false;
  /** digitalinvis: the AI can't see this mob at all */
  digitalInvis = false;
  /** handle_diginvis(): hidden from the AI's view while digitally invisible */
  /** wabbajack_act(): the name and the mind go to the new body, and guardians to their new summoner */
  wabbajackAct(newMob: Living): void {
    newMob.name = newMob.realName = this.realName || this.name;
    if (this.mind) this.mind.transferTo(newMob);
    else this.client?.setMob(newMob);
    world.events.emit("wabbajacked", this, newMob);
  }

  visibleTo(m: Mob): boolean {
    return !(this.digitalInvis && m.isType("/mob/living/silicon/ai"));
  }

  /** unique_name: a number after the name, so a swarm of them can be told apart */
  uniqueName = 0;

  override initialize() {
    super.initialize();
    // status_flags GODMODE from the type: the godmode trait
    if (this.statusFlags & StatusFlag.Godmode) this.traits.add(Trait.Godmode, "status_flags");
    if (this.uniqueName) {
      this.name = `${this.name} (${rand(1, 1000)})`;
      this.realName = this.name;
    }
    this.faction.push(factionRef(this));
    world.mobs.add(this);
    this.updateHealth();
  }

  override destroy() {
    this.buckledTo?.unbuckleMob(this, true);
    world.mobs.delete(this);
    super.destroy();
  }

  /** do_alert_animation(): the "!" popping up over an atom, seen by those around */
  doAlertAnimation(A: Atom) {
    world.fx({ kind: "flick", id: A.id, icon: "icons/obj/closet.dmi", state: "cardboard_special", duration: 800, overlay: true }, A);
  }

  hasTrait(t: Trait) {
    return this.traits.has(t);
  }

  // ---- damage ----
  getBruteLoss() { return this.bruteLoss; }
  getFireLoss() { return this.fireLoss; }
  getStaminaLoss() { return this.staminaLoss; }
  getToxLoss() { return this.toxLoss; }
  getOxyLoss() { return this.oxyLoss; }
  getCloneLoss() { return this.cloneLoss; }
  /** setToxLoss() */
  setToxLoss(amount: number, update = true, forced = false) {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    this.toxLoss = amount;
    if (update) this.updateHealth();
    return amount;
  }
  /** setOxyLoss() */
  setOxyLoss(amount: number, update = true, forced = false) {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    this.oxyLoss = amount;
    if (update) this.updateHealth();
    return amount;
  }
  /** setCloneLoss() */
  setCloneLoss(amount: number, update = true, forced = false) {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    this.cloneLoss = amount;
    if (update) this.updateHealth();
    return amount;
  }

  adjustBruteLoss(amount: number, update = true) {
    if (this.hasTrait(Trait.Godmode)) return 0;
    this.bruteLoss = Math.max(0, this.bruteLoss + amount);
    if (update) this.updateHealth();
    return amount;
  }
  adjustFireLoss(amount: number, update = true) {
    if (this.hasTrait(Trait.Godmode)) return 0;
    this.fireLoss = Math.max(0, this.fireLoss + amount);
    if (update) this.updateHealth();
    return amount;
  }
  adjustToxLoss(amount: number, update = true, forced = false) {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    // TRAIT_TOXIMMUNE (androids): toxins can't hurt them
    if (!forced && amount > 0 && this.hasTrait(Trait.ToxImmune)) return 0;
    // TRAIT_TOXINLOVER (jellypeople): damage becomes healing and healing becomes damage, paid for in jelly
    if (!forced && this.hasTrait(Trait.ToxinLover)) {
      amount = -amount;
      const b = this as Living & { bloodVolume?: number };
      if (typeof b.bloodVolume === "number") b.bloodVolume = Math.max(0, b.bloodVolume - (amount > 0 ? 5 * amount : amount));
    }
    this.toxLoss = Math.max(0, this.toxLoss + amount);
    if (update) this.updateHealth();
    return amount;
  }
  adjustOxyLoss(amount: number, update = true) {
    if (this.hasTrait(Trait.Godmode) || (amount > 0 && this.hasTrait(Trait.NoBreath))) return 0;
    this.oxyLoss = Math.max(0, Math.min(this.oxyLoss + amount, this.maxHealth * 2));
    if (update) this.updateHealth();
    return amount;
  }
  adjustCloneLoss(amount: number, update = true) {
    if (this.hasTrait(Trait.Godmode)) return 0;
    this.cloneLoss = Math.max(0, this.cloneLoss + amount);
    if (update) this.updateHealth();
    return amount;
  }
  adjustStaminaLoss(amount: number, update = true) {
    if (this.hasTrait(Trait.Godmode)) return 0;
    this.staminaLoss = Math.max(0, Math.min(this.staminaLoss + amount, 120));
    if (update) this.updateStamina();
    return amount;
  }
  /**
   * show_message(): a message seen or heard, or the alternative when that sense is out (nothing if there is none).
   * Unconscious, only something heard gets through, as a murmur
   */
  override showMessage(msg: string, type = 0, altMsg = "", altType = 0, chat?: ChatType) {
    if (!this.client) return;
    if (type) {
      if (type & MessageType.Visual && this.eyeBlind) {
        if (!altMsg) return;
        msg = altMsg;
        type = altType;
      }
      if (type & MessageType.Audible && !this.canHear()) {
        if (!altMsg) return;
        msg = altMsg;
        type = altType;
        if (type & MessageType.Visual && this.eyeBlind) return;
      }
    }
    if (this.stat === Stat.Unconscious) {
      if (type & MessageType.Audible) this.toChat("<I>... You can almost hear something ...</I>");
    } else this.toChat(msg, chat);
  }

  /** get_language_holder(): the mind's language holder shadows the body's */
  override getLanguageHolder(shadow = true): LanguageHolder {
    if (this.mind && shadow) return this.mind.getLanguageHolder();
    return super.getLanguageHolder(shadow);
  }

  /** adjustOrganLoss(): only carbons have organs to hurt */
  adjustOrganLoss(_slot: string, _amount: number, _maximum?: number): void {}
  /** setOrganLoss() */
  setOrganLoss(_slot: string, _amount: number): void {}
  /** getOrganLoss(): null in the original, so nothing */
  getOrganLoss(_slot: string): number {
    return 0;
  }

  /** The generic "hurt this mob" function. zone is used by humans */
  applyDamage(amount: number, kind: DamageKind = "brute", zone: string | null = null, blocked = 0): number {
    const dmg = amount * (1 - Math.min(100, blocked) / 100);
    if (dmg <= 0) return 0;
    switch (kind) {
      case "brute": this.adjustBruteLoss(dmg); break;
      case "fire":
      case "burn": this.adjustFireLoss(dmg); break;
      case "tox": this.adjustToxLoss(dmg); break;
      case "oxy": this.adjustOxyLoss(dmg); break;
      case "clone": this.adjustCloneLoss(dmg); break;
      case "stamina": this.adjustStaminaLoss(dmg); break;
      case "brain": this.adjustOrganLoss("brain", dmg); break;
    }
    // Per-limb bookkeeping (mobs/limbs.ts)
    world.events.emit("damageApplied", this, kind, dmg, zone);
    return dmg;
  }

  /** get_damage_amount() */
  getDamageAmount(kind: DamageKind): number {
    switch (kind) {
      case "brute": return this.getBruteLoss();
      case "fire":
      case "burn": return this.getFireLoss();
      case "tox": return this.toxLoss;
      case "oxy": return this.getOxyLoss();
      case "clone": return this.cloneLoss;
      case "stamina": return this.staminaLoss;
      case "brain": return this.getOrganLoss("brain");
    }
  }
  /** heal_ordered_damage(): heals this much, one kind after another; returns how much there was to heal */
  healOrderedDamage(amount: number, kinds: readonly DamageKind[]): number {
    let left = amount;
    for (const kind of kinds) {
      if (left <= 0) break;
      const healed = Math.min(left, this.getDamageAmount(kind));
      if (healed <= 0) continue;
      switch (kind) {
        case "brute": this.adjustBruteLoss(-healed); break;
        case "fire":
        case "burn": this.adjustFireLoss(-healed); break;
        case "tox": this.adjustToxLoss(-healed); break;
        case "oxy": this.adjustOxyLoss(-healed); break;
        case "clone": this.adjustCloneLoss(-healed); break;
        case "stamina": this.adjustStaminaLoss(-healed); break;
        case "brain": this.adjustOrganLoss("brain", -healed); break;
      }
      left -= healed;
    }
    return amount - left;
  }

  /** cure_husk(): with no source every source of TRAIT_HUSK goes; true once no husk is left */
  cureHusk(source?: string): boolean {
    this.traits.delete(Trait.Husk, source);
    if (this.hasTrait(Trait.Husk)) return false;
    this.traits.delete(Trait.Disfigured, "husk");
    this.updateIcon();
    return true;
  }

  /** become_husk(): true if we weren't a husk before */
  becomeHusk(source: string): boolean {
    let became = false;
    if (!this.hasTrait(Trait.Husk)) {
      this.traits.add(Trait.Disfigured, "husk");
      this.updateIcon();
      became = true;
    }
    this.traits.add(Trait.Husk, source);
    return became;
  }

  /** remove_CC(): everything that keeps it down or still is over */
  removeCC() {
    this.setStun(0);
    this.setKnockdown(0);
    this.setImmobilized(0);
    this.setParalyzed(0);
    this.setSleeping(0);
    this.setStaminaLoss(0);
    this.setUnconscious(0);
    this.updateMobility();
  }

  /** setStaminaLoss() */
  setStaminaLoss(amount: number) {
    if (this.hasTrait(Trait.Godmode)) return;
    this.staminaLoss = amount;
    this.updateStamina();
  }

  /** fully_heal(): everything mended and cured; an admin's also grows back what's missing */
  fullyHeal(_adminRevive = false) {
    this.setToxLoss(0, false);
    this.setOxyLoss(0, false);
    this.setCloneLoss(0, false);
    this.removeCC();
    this.radiation = 0;
    this.setNutrition(NUTRITION_LEVEL_FED + 50);
    this.bodytemperature = BODYTEMP_NORMAL;
    this.setBlindness(0);
    this.setBlurriness(0);
    this.cureNearsighted();
    this.cureBlind();
    this.cureHusk();
    this.hallucination = 0;
    this.healAllDamage();
    this.extinguish();
    this.fireStacks = 0;
    this.confused = 0;
    this.dizziness = 0;
    this.drowsyness = 0;
    this.stuttering = 0;
    this.slurring = 0;
    this.jitteriness = 0;
    this.updateMobility();
    this.client?.sendSound({ file: "", volume: 0, channel: "heartbeat", stop: true });
  }
  /** heal_overall_damage(INFINITY, INFINITY, INFINITY): carbons heal it limb by limb */
  protected healAllDamage() {
    this.adjustBruteLoss(-Infinity, false);
    this.adjustFireLoss(-Infinity, false);
    this.adjustStaminaLoss(-Infinity, false);
    this.updateHealth();
  }

  updateHealth() {
    if (this.hasTrait(Trait.Godmode)) {
      this.health = this.maxHealth;
      this.stat = Stat.Conscious;
      return;
    }
    this.health = this.maxHealth - this.oxyLoss - this.toxLoss - this.getFireLoss() - this.getBruteLoss() - this.cloneLoss;
    this.updateStat();
    this.updateDamageHud();
    this.updateHud();
  }

  /** update_damage_hud(): the damage fullscreens. Carbons and slimes have them */
  updateDamageHud() {}

  updateStamina() {
    if (this.getStaminaLoss() >= 100 && !this.hasTrait(Trait.StunImmune)) {
      if (this.knockdownUntil < Date.now()) this.toChat("<span class='notice'>You're too exhausted to keep going...</span>");
      this.knockdown(100);
    }
    this.updateHud();
  }

  updateStat() {
    if (this.stat === Stat.Dead) return;
    if (this.health <= HEALTH_THRESHOLD_DEAD && !this.hasTrait(Trait.NoDeath)) {
      this.death();
      return;
    }
    const now = Date.now();
    if (this.unconsciousUntil > now || this.sleepingUntil > now || this.suffocated() || (this.health <= HEALTH_THRESHOLD_FULLCRIT && !this.hasTrait(Trait.NoHardCrit)) || this.hasTrait(Trait.DeathComa)) {
      this.stat = Stat.Unconscious;
    } else if (this.health <= this.critThreshold && !this.hasTrait(Trait.NoSoftCrit)) {
      this.stat = Stat.SoftCrit;
    } else {
      this.stat = Stat.Conscious;
    }
    this.updateMobility();
  }

  /** Whether oxygen damage alone keeps it unconscious: only carbons */
  protected suffocated(): boolean {
    return false;
  }

  /** get_num_legs(): mobs without bodyparts always have their legs */
  getNumLegs(_checkDisabled = true) {
    return 2;
  }
  /** get_num_arms() */
  getNumArms(_checkDisabled = true) {
    return 2;
  }
  /** get_leg_ignore(): whether legs don't matter for standing and moving */
  getLegIgnore() {
    return false;
  }

  /** status_effect_examines(): each status effect's examine text, SUBJECTPRONOUN made the right pronoun */
  statusEffectExamines(pronounReplacement = pThey(this, true)): string | null {
    const texts: string[] = [];
    world.events.emit("statusEffectExamineTexts", this, texts);
    const dat: string[] = [];
    for (const t of texts) {
      // To make sure something become "They are" or "She is", not "They are" and "She are"
      const newText = t.replaceAll("SUBJECTPRONOUN", pronounReplacement).replaceAll(`${pronounReplacement} is`, `${pronounReplacement} ${pAre(this)}`);
      dat.push(`${newText}\n`);
    }
    return dat.length ? dat.join("") : null;
  }

  /** MOBILITY_MOVE taken out of mobility_flags by hand (the step trigger thrower), until update_mobility() recomputes it */
  mobilityMoveCleared = false;
  /** update_mobility(): whether it lies down, and at what angle; those who can't use their hands drop what they hold */
  override updateMobility() {
    this.mobilityMoveCleared = false;
    const now = Date.now();
    const buckleLying = this.buckledTo?.buckleLying ?? -1;
    const conscious = this.unconsciousUntil <= now && this.sleepingUntil <= now && this.stat === Stat.Conscious && !this.hasTrait(Trait.DeathComa);
    const chokehold = !!this.pulledBy && (this.pulledBy as Living).grabState >= GRAB_NECK;
    const canStand = conscious && this.knockdownUntil <= now && !chokehold && this.paralyzedUntil <= now && (this.getLegIgnore() || this.getNumLegs() > 0) && !(this.buckledTo && buckleLying);
    if (buckleLying !== -1 ? buckleLying : !canStand || this.resting) {
      if (buckleLying !== -1) this.lying = buckleLying;
      this.lying ||= pick([90, 270]);
    } else this.lying = 0;
    if (!this.mobilityItem && this.held.some(Boolean)) this.dropAllHeld();
    if (this.pulling && (this.lying || this.restrained() || this.incapacitated())) this.stopPulling();
    this.density = !this.lying;
    const standing = Number(initial(this.type, "layer") ?? MOB_LAYER);
    if (this.lying) {
      if (!this.lyingPrev) this.fall(!canStand);
      // to avoid special cases like hiding larvas
      if (this.layer === standing) this.layer = LYING_MOB_LAYER;
    } else if (this.layer === LYING_MOB_LAYER) this.layer = standing;
    this.updateTransform();
    if (this.lying !== this.lyingPrev) this.updateIcon();
    this.lyingPrev = this.lying;
    this.updateHud();
  }
  /** get_mob_buckling_height(): being on top of a small mob doesn't put you very high */
  override mobBucklingHeight(seat: Mob): number {
    return seat instanceof Living && seat.mobSize <= MobSize.Small ? 0 : 9;
  }
  /** update_transform(): turned to lie as it does now; only carbons turn */
  updateTransform() {}

  /** fall(): without the use of its hands, what it held falls with it */
  fall(_forced: boolean) {
    if (this.incapacitated(true, true)) this.dropAllHeld();
  }

  /** unequip_everything(): what's worn comes off onto the floor, then what's held */
  unequipEverything() {
    this.dropAllHeld();
  }

  override incapacitated(ignoreRestraints = false, ignoreGrab = false) {
    const now = Date.now();
    if (this.stat !== Stat.Conscious) return true;
    if (this.stasisFrom) return true;
    if (this.stunnedUntil > now || this.paralyzedUntil > now || this.unconsciousUntil > now || this.sleepingUntil > now) return true;
    if (!ignoreRestraints && this.restrained(ignoreGrab)) return true;
    return false;
  }

  override canMove() {
    if (!super.canMove()) return false;
    const now = Date.now();
    if (this.stunnedUntil > now || this.paralyzedUntil > now || this.unconsciousUntil > now || this.sleepingUntil > now) return false;
    if (this.immobilizedUntil > now) return false;
    if (this.stasisFrom) return false;
    // IsFrozen(): stuck in a freon ice cube
    if (this.hasTrait("frozen" as Trait)) return false;
    if (this.pulledBy && (this.pulledBy as Living).grabState >= GRAB_AGGRESSIVE) return false;
    return true;
  }

  /** mob/living/experience_pressure_difference(): bracing against walls or anchored things beside you helps */
  override experiencePressureDifference(pressureDifference: number, direction: number, pressureResistanceProbDelta = 0) {
    if (this.buckledTo) return;
    if (this.client && this.nextStep >= Date.now() + 100) pressureResistanceProbDelta -= 30;
    if (this.hasLimbs) {
      for (const side of [-90, 90]) {
        const T = this.getTurf()?.getStep(turnDir(direction, side));
        if (!T) continue;
        if (T.density) {
          pressureResistanceProbDelta -= 20;
          continue;
        }
        if (T.contents.some((AM) => AM.density && (AM as { anchored?: boolean }).anchored)) pressureResistanceProbDelta -= 20;
      }
    }
    super.experiencePressureDifference(pressureDifference, direction, pressureResistanceProbDelta);
  }

  /** can_inject(): needles and medical packs get through. Humans check for thick clothing, silicons never */
  canInject(_user: Mob | null, _errorMsg = false, _zone?: string, _penetrateThick = false): boolean {
    return true;
  }

  /** is_injectable(): anything that can be injected, while mobs are allowed */
  override isInjectable(user: Mob | null = null, allowmobs = true): boolean {
    return allowmobs && !!(this as { reagents?: unknown }).reagents && this.canInject(user);
  }
  /** is_drawable() */
  override isDrawable(user: Mob | null = null, allowmobs = true): boolean {
    return allowmobs && !!(this as { reagents?: unknown }).reagents && this.canInject(user);
  }

  /** is_muzzled(): only carbons wear muzzles */
  isMuzzled(): boolean {
    return false;
  }
  /** is_mouth_covered(): only carbons have masks and helmets over the mouth */
  isMouthCovered(_headOnly = false, _maskOnly = false): boolean {
    return false;
  }

  /** attack_paw(): a monkey's bite on harm intent, which lands three times in four; true when it bit */
  override attackPaw(M: Mob): boolean {
    if (!(M instanceof Living)) return false;
    if (this.loc?.isTurf() && this.getTurf()?.area.isType("/area/start")) {
      M.toChat("No attacking people at spawn, you jackass.");
      return false;
    }
    if (M.intent !== Intent.Harm) return false;
    if (M.hasTrait(Trait.Pacifism)) {
      M.toChat("<span class='warning'>You don't want to hurt anyone!</span>");
      return false;
    }
    if (M.isMuzzled() || M.isMouthCovered(false, true)) {
      M.toChat("<span class='warning'>You can't bite with your mouth covered!</span>");
      return false;
    }
    M.doAttackAnimation(this, null, "bite");
    if (prob(75)) {
      log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} attacked ${this.userkey ?? "npc"}/${this.name}`);
      this.playSound("sound/weapons/bite.ogg", 50, true, -1);
      this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} bites ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} bites you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      return true;
    }
    this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)}'s bite misses ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(M.name)}'s bite misses you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    return false;
  }

  // ---- status effects ----
  /** stun_absorption: named wards (Vanguard and friends) that eat stuns while active and keep count of what they ate */
  stunAbsorption = new Map<string, { endTime: number; priority: number; absorbed: number; message: string; selfMessage: string; examine: string }>();
  addStunAbsorption(key: string, durationDs: number, priority: number, message = "", selfMessage = "", examine = "") {
    const old = this.stunAbsorption.get(key);
    this.stunAbsorption.set(key, { endTime: durationDs === Infinity ? Infinity : Date.now() + durationDs * 100, priority, absorbed: old && old.endTime > Date.now() ? old.absorbed : 0, message, selfMessage, examine });
  }
  /** stun_absorb_check(): the highest priority active ward takes the stun */
  absorbStun(ds: number) {
    let best: { endTime: number; priority: number; absorbed: number; message: string; selfMessage: string } | null = null;
    const now = Date.now();
    for (const a of this.stunAbsorption.values()) if (a.endTime > now && (!best || a.priority > best.priority)) best = a;
    if (!best) return false;
    best.absorbed += ds;
    if (best.message || best.selfMessage) this.visibleMessage(best.message ? `<span class='warning'>${escapeHtml(this.name)}${best.message}</span>` : "", best.selfMessage ? `<span class='boldwarning'>${best.selfMessage}</span>` : undefined, undefined, this);
    return true;
  }
  /** can_use_guns(): anything with a trigger guard needs an advanced tool user (and is used for more than guns) */
  canUseGuns(G: Item): boolean {
    if (G.triggerGuard !== TRIGGER_GUARD_ALLOW_ALL && !this.isAdvancedToolUser()) {
      this.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return false;
    }
    return true;
  }
  stun(ds: number, ignoreCanstun = false) {
    if ((this.hasTrait(Trait.StunImmune) && !ignoreCanstun) || this.absorbStun(ds)) return;
    if (ds > 0) world.events.emit("mobStunned", this, ds);
    this.stunnedUntil = Math.max(this.stunnedUntil, Date.now() + ds * 100);
    this.updateMobility();
    this.addTimer(() => this.updateMobility(), ds + 1);
  }
  /** IsStun() || IsParalyzed() end a do_after */
  protected override doAfterStunned(): boolean {
    const now = Date.now();
    return this.stunnedUntil > now || this.paralyzedUntil > now;
  }

  /** take_bodypart_damage(): no bodyparts to pick from */
  takeBodypartDamage(brute = 0, burn = 0, stamina = 0, updatingHealth = true, _requiredStatus: number | null = null, _checkArmor = false) {
    this.adjustBruteLoss(brute, false);
    this.adjustFireLoss(burn, false);
    this.adjustStaminaLoss(stamina, false);
    if (updatingHealth) {
      this.updateHealth();
      this.updateStamina();
    }
  }
  /** acid_act(): the acid eats at a limb */
  override acidAct(acidpwr: number, acidVolume: number, _bodyzoneHit: string | null = null): boolean {
    this.takeBodypartDamage(acidpwr * Math.min(1, acidVolume * 0.1));
    return true;
  }

  /** take_overall_damage(): no bodyparts to spread it over */
  takeOverallDamage(brute = 0, burn = 0, stamina = 0, updatingHealth = true) {
    this.adjustBruteLoss(brute, false);
    this.adjustFireLoss(burn, false);
    this.adjustStaminaLoss(stamina, false);
    if (updatingHealth) this.updateHealth();
  }

  /** living_defense.dm mech_melee_attack(): punched, burnt or injected on harm intent, pushed aside otherwise */
  override mechMeleeAttack(M: Mecha): unknown {
    const pilot = M.occupant;
    if (pilot?.intent === Intent.Harm) {
      M.doAttackAnimation(this);
      if (M.damtype === "brute") this.stepAway(M, 15);
      switch (M.damtype) {
        case "brute":
          this.unconscious(20);
          this.takeOverallDamage(rand(M.force / 2, M.force));
          this.playSound("sound/weapons/punch4.ogg", 50, true);
          break;
        case "fire":
          this.takeOverallDamage(0, rand(M.force / 2, M.force));
          this.playSound("sound/items/welder.ogg", 50, true);
          break;
        case "tox":
          M.mechToxinDamage(this);
          break;
        default:
          return undefined;
      }
      this.updateHealth();
      this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} hits ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} hits you!</span>`);
      log(LogCategory.Attack, `${pilot.userkey ?? pilot.name} attacked ${this.userkey ?? this.name} with ${M.name} (INTENT: ${pilot.intent.toUpperCase()}) (DAMTYPE: ${M.damtype.toUpperCase()})`);
    } else {
      this.stepAway(M);
      log(LogCategory.Attack, `${pilot?.userkey ?? "nobody"} pushed ${this.userkey ?? this.name} with ${M.name}`);
      this.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} pushes ${escapeHtml(this.name)} out of the way.</span>`, `<span class='warning'>${escapeHtml(M.name)} pushes you out of the way.</span>`);
    }
    return undefined;
  }

  /** onZImpact(): a fall hurts */
  override onZImpact(T: Turf, levels: number) {
    this.zImpactDamage(T, levels);
    return super.onZImpact(T, levels);
  }

  /** ZImpactDamage() */
  protected zImpactDamage(T: Turf, levels: number) {
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} crashes into ${escapeHtml(T.name)} with a sickening noise!</span>`);
    this.adjustBruteLoss((levels * 5) ** 1.5);
    this.knockdown(levels * 50);
  }

  /** canZMove(): only by flying */
  override canZMove(dir: number, target: Turf | null) {
    return this.canZTravel(target, dir) && !!(this.movementType & MovementType.Flying);
  }

  knockdown(ds: number) {
    world.events.emit("livingStatusKnockdown", this, ds);
    if (this.hasTrait(Trait.StunImmune) || this.absorbStun(ds)) return;
    if (ds > 0) world.events.emit("mobStunned", this, ds);
    this.knockdownUntil = Math.max(this.knockdownUntil, Date.now() + ds * 100);
    this.updateMobility();
    this.addTimer(() => this.updateMobility(), ds + 1);
  }
  incorporealMove = IncorporealMove.None;
  /** Immobilize(): unable to move, though the hands still work */
  immobilizedUntil = 0;
  immobilize(ds: number, ignoreCanstun = false) {
    if ((this.hasTrait(Trait.StunImmune) && !ignoreCanstun) || this.absorbStun(ds)) return;
    this.immobilizedUntil = Math.max(this.immobilizedUntil, Date.now() + ds * 100);
    this.updateMobility();
    this.addTimer(() => this.updateMobility(), ds + 1);
  }
  paralyze(ds: number, ignoreCanstun = false) {
    if ((this.hasTrait(Trait.StunImmune) && !ignoreCanstun) || this.absorbStun(ds)) return;
    if (ds > 0) world.events.emit("mobStunned", this, ds);
    this.paralyzedUntil = Math.max(this.paralyzedUntil, Date.now() + ds * 100);
    this.updateMobility();
    this.addTimer(() => this.updateMobility(), ds + 1);
  }
  /** AdjustAllImmobility(): shortens (or lengthens) every running stun, knockdown, immobilization and paralysis */
  adjustAllImmobility(ds: number) {
    const now = Date.now();
    const adjust = (until: number) => (until > now ? Math.max(now, until + ds * 100) : until);
    this.stunnedUntil = adjust(this.stunnedUntil);
    this.knockdownUntil = adjust(this.knockdownUntil);
    this.immobilizedUntil = adjust(this.immobilizedUntil);
    this.paralyzedUntil = adjust(this.paralyzedUntil);
    this.updateMobility();
  }
  /** SetSleeping(0), SetUnconscious(0), SetStun(0), SetKnockdown(0), SetImmobilized(0) and SetParalyzed(0) */
  clearAllImmobility() {
    this.sleepingUntil = this.unconsciousUntil = this.stunnedUntil = this.knockdownUntil = this.immobilizedUntil = this.paralyzedUntil = 0;
    this.updateStat();
    this.updateMobility();
  }
  /** Sleeping(): asleep for at least this long (the sleeping status effect, status_effects.ts) */
  sleepingUntil = 0;
  sleeping(ds: number, ignoreCanstun = false) {
    if (this.hasTrait(Trait.SleepImmune) && !ignoreCanstun) return;
    const until = Date.now() + ds * 100;
    if (this.sleepingUntil > Date.now()) this.sleepingUntil = Math.max(until, this.sleepingUntil);
    else if (ds > 0) {
      this.sleepingUntil = until;
      world.events.emit("fellAsleep", this);
    }
    this.updateStat();
    this.addTimer(() => this.updateStat(), ds + 1);
  }
  isSleeping() {
    return this.sleepingUntil > Date.now();
  }
  /** AmountSleeping(): deciseconds of sleep left */
  amountSleeping() {
    return Math.max(0, Math.ceil((this.sleepingUntil - Date.now()) / 100));
  }

  // ---- screen alerts (throw_alert/clear_alert) ----
  /** The alerts thrown on this mob: category -> /obj/screen/alert type */
  screenAlerts = new Map<string, string>();
  /** The thrown alerts with a state of their own, by category */
  private readonly screenAlertObjects = new Map<string, ScreenAlert>();
  /** Which throwing of each alert is up, for those that time out */
  private screenAlertThrown = new Map<string, object>();
  /** The severity each thrown alert was given, its number on the end of the icon state */
  private readonly screenAlertSeverity = new Map<string, number>();
  /** throw_alert(): show an alert, by category, of a /obj/screen/alert type and severity; the alert's own object when it has one */
  throwAlert(category: string, type: string, severity = 0): ScreenAlert | null {
    const timeout = Number(resolvedVars(type).timeout) || 0;
    if (this.screenAlerts.get(category) === type && !timeout) {
      // no need to update
      if (!severity || severity === this.screenAlertSeverity.get(category)) return null;
      this.screenAlertSeverity.set(category, severity);
      this.updateHud();
      return this.screenAlertObjects.get(category) ?? null;
    }
    // A different type in the category is cleared first
    if (this.screenAlerts.has(category)) this.clearAlert(category);
    this.screenAlerts.set(category, type);
    this.screenAlertSeverity.set(category, severity);
    const make = SCREEN_ALERT_CLASSES.get(type);
    const thealert = make ? make(this) : null;
    if (thealert) this.screenAlertObjects.set(category, thealert);
    this.updateHud();
    // alert_timeout(): the passing ones clear themselves, unless thrown again since
    if (timeout) {
      const thrown = {};
      this.screenAlertThrown.set(category, thrown);
      this.addTimer(() => {
        if (this.screenAlertThrown.get(category) === thrown) this.clearAlert(category);
      }, timeout);
    }
    return thealert;
  }
  /** clear_alert() */
  clearAlert(category: string) {
    if (!this.screenAlerts.delete(category)) return;
    this.screenAlertSeverity.delete(category);
    this.screenAlertThrown.delete(category);
    this.screenAlertObjects.get(category)?.destroy();
    this.screenAlertObjects.delete(category);
    this.updateHud();
  }
  /** The thrown alerts as HUD entries, from their own state or read from their /obj/screen/alert types */
  thrownAlerts(): AlertEntry[] {
    const out: AlertEntry[] = [];
    for (const [id, type] of this.screenAlerts) {
      const v = resolvedVars(type);
      const entry: AlertEntry = { id, icon: String(v.icon ?? "icons/mob/screen_alert").replace(/\.dmi$/, ""), state: `${String(v.iconState ?? "default")}${this.screenAlertSeverity.get(id) || ""}`, name: String(v.name ?? "Alert"), desc: String(v.desc ?? ""), theme: v.alerttooltipstyle ? String(v.alerttooltipstyle) : undefined };
      const own = this.screenAlertObjects.get(id);
      out.push(own ? { ...entry, ...own.hudEntry() } : entry);
    }
    return out;
  }
  unconscious(ds: number) {
    if (this.hasTrait(Trait.SleepImmune)) return;
    this.unconsciousUntil = Math.max(this.unconsciousUntil, Date.now() + ds * 100);
    this.updateStat();
    this.addTimer(() => this.updateStat(), ds + 1);
  }
  /** Stuns, knockdowns etc all at once, like tg's Paralyze+Knockdown for stunbatons */
  /** set_resting() */
  setResting(r: boolean, silent = true) {
    if (!silent) this.toChat(r ? "<span class='notice'>You are now resting.</span>" : "<span class='notice'>You get up.</span>");
    if (r === this.resting) return;
    this.resting = r;
    this.updateMobility();
  }

  /** lay_down(), the Rest verb: down at once, back up after a second's effort */
  async layDown() {
    if (!this.resting) return this.setResting(true, false);
    if (await this.doAfter(10, this)) this.setResting(false, false);
    else this.toChat("<span class='warning'>You fail to get up!</span>");
  }

  isLying() {
    return this.lying !== 0;
  }

  // ---- fire ----
  igniteMob() {
    if (this.hasTrait(Trait.NoFire)) return false;
    if (this.fireStacks > 0 && !this.onFire) {
      this.onFire = true;
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} catches fire!</span>`, "<span class='userdanger'>You're set on fire!</span>", undefined, this);
      this.updateIcon();
      return true;
    }
    return false;
  }
  /** handle_fire(): true when they aren't (or are no longer) on fire */
  handleFire(seconds: number): boolean {
    if (!this.onFire) return true;
    this.adjustFireStacks(-0.1 * seconds);
    if (this.onFire) this.adjustFireLoss(this.fireStacks * 0.5 + 1);
    else this.updateIcon();
    return !this.onFire;
  }
  extinguish() {
    if (this.onFire) {
      this.onFire = false;
      this.fireStacks = 0;
      this.updateIcon();
    }
  }
  adjustFireStacks(n: number) {
    this.fireStacks = Math.max(-20, Math.min(20, this.fireStacks + n));
    if (this.onFire && this.fireStacks <= 0) this.extinguish();
  }

  // ---- blindness (become_blind/cure_blind): TRAIT_BLIND by its sources (eye damage, covered eyes...) ----
  becomeBlind(source: string) {
    if (!this.hasTrait(Trait.Blind)) this.blindEyes(1);
    this.traits.add(Trait.Blind, source);
  }
  cureBlind(source?: string) {
    this.traits.delete(Trait.Blind, source);
    if (!this.hasTrait(Trait.Blind)) this.adjustBlindness(-1);
  }
  // ---- fake death (fakedeath/cure_fakedeath) ----
  /** fakedeath(): look dead, in a coma, until cured from the same source */
  fakedeath(source: string, silent = false) {
    if (this.stat === Stat.Dead) return;
    if (!silent) this.emote("deathgasp");
    this.traits.add(Trait.FakeDeath, source);
    this.traits.add(Trait.DeathComa, source);
    this.tod = stationTimeTimestamp(world.time);
    this.timeOfDeath = Date.now();
    this.updateStat();
  }
  cureFakedeath(source: string) {
    this.traits.delete(Trait.FakeDeath, source);
    this.traits.delete(Trait.DeathComa, source);
    if (this.stat !== Stat.Dead) this.timeOfDeath = 0;
    this.updateStat();
  }

  // ---- nearsightedness (become_nearsighted/cure_nearsighted): TRAIT_NEARSIGHT by its sources ----
  becomeNearsighted(source: string) {
    if (!this.hasTrait(Trait.Nearsight)) this.overlayFullscreen("nearsighted", Fullscreen.Impaired, 1);
    this.traits.add(Trait.Nearsight, source);
  }
  cureNearsighted(source?: string) {
    this.traits.delete(Trait.Nearsight, source);
    if (!this.hasTrait(Trait.Nearsight)) this.clearFullscreen("nearsighted");
  }
  /** get_permeability_protection(): how much of the body is covered against reagents and viruses (none for most) */
  getPermeabilityProtection(): number {
    return 0;
  }

  /** living/forceMove(): it lets go of what it pulls and is buckled to, and looks out from wherever it ends up */
  override forceMove(dest: Atom | null): boolean {
    this.stopPulling();
    this.buckledTo?.unbuckleMob(this, true);
    this.unbuckleAllMobs(true);
    const moved = super.forceMove(dest);
    if (moved && this.client) this.resetPerspective(null);
    // asleep inside a container and now out of it, it falls
    this.updateMobility();
    return moved;
  }

  /** living/reset_perspective(): the sight, and the remote view fullscreen of what we look through */
  override resetPerspective(A: Atom | null = null) {
    super.resetPerspective(A);
    if (!this.client) return;
    this.updateSight();
    this.updateRemoteView();
  }

  /** is_blind(): eye_blind */
  override isBlind() {
    return this.eyeBlind > 0;
  }

  /**
   * blind_examine_check() (tgstation#52727 and #53313): the blind examine by touch. They have to be next to it and
   * awake, with a working hand that's empty or holding the very thing, and no more searches going than they have hands.
   * Finding it takes a second or two, half as long again for an object and twice as long for someone else, and then
   * they touch it on help intent
   */
  protected override async blindExamineCheck(target: Atom): Promise<boolean> {
    if (!this.adjacent(target) || this.incapacitated()) {
      this.toChat("<span class='warning'>Something is there, but you can't see it!</span>");
      return false;
    }
    const activeItem = this.getActiveHeld();
    if (activeItem && activeItem !== target) {
      this.toChat("<span class='warning'>Your hands are too full to examine this!</span>");
      return false;
    }
    const parts = (this as { bodyparts?: { heldIndex: number; disabled: unknown }[] }).bodyparts;
    const activeHand = parts?.find((B) => B.heldIndex === this.activeHand + 1) ?? null;
    if (!activeHand || activeHand.disabled || this.doAfters.length >= this.getNumArms()) {
      this.toChat("<span class='warning'>You don't have a free hand to examine this!</span>");
      return false;
    }
    if (this.doAfters.some((d) => d.target === target)) return false;
    this.toChat("<span class='notice'>You start feeling around for something...</span>");
    this.visibleMessage(`<span class='notice'> ${escapeHtml(this.name)} begins feeling around for ${escapeHtml(theName(target.name))}...</span>`);
    // client.recent_examines (examine_more) is from a later version than this codebase
    let delay = rand(10, 20);
    if (target instanceof Obj) delay *= 1.5;
    else if (target instanceof Mob && target !== this) delay *= 2;
    if (delay > 0 && !(await this.doAfter(delay, target))) {
      this.toChat("<span class='notice'>You can't get a good feel for what is there.</span>");
      return false;
    }
    const previousIntent = this.intent;
    this.intent = Intent.Help;
    target.attackHand(this);
    this.intent = previousIntent;
    return true;
  }

  /** blur_eyes(): at least this much blur */
  blurEyes(amount: number) {
    if (amount > 0) this.eyeBlurry = Math.max(amount, this.eyeBlurry);
  }
  /** The blind alert and fullscreen when the eyes first go */
  private eyesGone(alertNeedsClient: boolean) {
    if ((!alertNeedsClient || this.client) && (this.stat === Stat.Conscious || this.stat === Stat.SoftCrit)) this.throwAlert("blind", "/obj/screen/alert/blind");
    this.overlayFullscreen("blind", Fullscreen.Blind);
  }
  /** The blind and the unconscious stay blind */
  private blindMinimum() {
    return (this.stat !== Stat.Conscious && this.stat !== Stat.SoftCrit) || this.hasTrait(Trait.Blind) ? 1 : 0;
  }
  /** blind_eyes(): blinded for at least this long */
  blindEyes(amount: number) {
    if (amount <= 0) return;
    const old = this.eyeBlind;
    this.eyeBlind = Math.max(this.eyeBlind, amount);
    if (!old) this.eyesGone(false);
  }

  /** set_blindness() */
  setBlindness(amount: number) {
    if (amount > 0) {
      const old = this.eyeBlind;
      this.eyeBlind = amount;
      // Only with a client, unlike blind_eyes() and adjust_blindness()
      if (this.client && !old) this.eyesGone(true);
    } else if (this.eyeBlind) {
      this.eyeBlind = this.blindMinimum();
      if (!this.eyeBlind) {
        this.clearAlert("blind");
        this.clearFullscreen("blind");
      }
    }
  }
  /** adjust_blindness() */
  adjustBlindness(amount: number) {
    if (amount > 0) {
      const old = this.eyeBlind;
      this.eyeBlind += amount;
      if (!old) this.eyesGone(false);
    } else if (this.eyeBlind) {
      this.eyeBlind = Math.max(this.eyeBlind + amount, this.blindMinimum());
      if (!this.eyeBlind) {
        this.clearAlert("blind");
        this.clearFullscreen("blind");
      }
    }
  }
  /** adjust_blurriness() */
  adjustBlurriness(amount: number) {
    this.eyeBlurry = Math.max(this.eyeBlurry + amount, 0);
  }
  /** set_blurriness() */
  setBlurriness(amount: number) {
    this.eyeBlurry = Math.max(amount, 0);
  }

  // ---- status_procs.dm ----
  /** Jitter(): at least this jittery */
  jitter(amount: number) {
    this.jitteriness = Math.max(this.jitteriness, amount, 0);
  }
  /** Dizzy(): at least this dizzy */
  dizzy(amount: number) {
    this.dizziness = Math.max(this.dizziness, amount, 0);
  }
  /** do_jitter_animation(): shakes the sprite about for a moment, more the more jittery */
  doJitterAnimation(jitteriness: number) {
    const amplitude = Math.min(4, jitteriness / 100 + 1);
    const finalX = this.pixelX;
    const finalY = this.pixelY;
    // Six two-decisecond shakes, then back where it was
    for (let i = 0; i < 6; i++) {
      this.addTimer(() => {
        this.pixelX = finalX + rand(-amplitude, amplitude);
        this.pixelY = finalY + rand(-amplitude / 3, amplitude / 3);
      }, i * 2);
    }
    this.addTimer(() => {
      this.pixelX = finalX;
      this.pixelY = finalY;
    }, 12);
  }
  /** set_dizziness() */
  setDizziness(amount: number) {
    this.dizziness = Math.max(amount, 0);
  }
  /** adjust_bodytemperature(): only within the bounds, and kept within them */
  adjustBodytemperature(amount: number, minTemp = 0, maxTemp = Infinity) {
    if (this.bodytemperature >= minTemp && this.bodytemperature <= maxTemp) this.bodytemperature = Math.min(Math.max(this.bodytemperature + amount, minTemp), maxTemp);
  }
  /** How high this mob is */
  druggy = 0;
  /** adjust_drugginess(): only carbons get high */
  adjustDrugginess(_amount: number) {}
  /** set_drugginess() */
  setDrugginess(_amount: number) {}

  /** Adds deciseconds to a timed state that is running, or starts it with the given proc */
  private adjustTimed(key: "stunnedUntil" | "knockdownUntil" | "immobilizedUntil" | "paralyzedUntil", ds: number, start: (ds: number) => void) {
    const now = Date.now();
    if (this[key] > now) {
      this[key] = Math.max(now, this[key] + ds * 100);
      this.updateMobility();
    } else if (ds > 0) start(ds);
  }
  /** Sets the time left on a timed state, ending it at zero */
  private setTimed(key: "stunnedUntil" | "knockdownUntil" | "immobilizedUntil" | "paralyzedUntil", ds: number, start: (ds: number) => void) {
    const now = Date.now();
    if (ds <= 0) {
      if (this[key] > now) this[key] = now;
      this.updateMobility();
    } else if (this[key] > now) {
      this[key] = now + ds * 100;
      this.updateMobility();
    } else start(ds);
  }
  /** AdjustStun() */
  adjustStun(ds: number) {
    if (this.hasTrait(Trait.StunImmune) || this.absorbStun(ds)) return;
    this.adjustTimed("stunnedUntil", ds, (d) => this.stun(d));
  }
  /** SetStun() */
  setStun(ds: number) {
    if (this.hasTrait(Trait.StunImmune) || (ds > 0 && this.absorbStun(ds))) return;
    this.setTimed("stunnedUntil", ds, (d) => this.stun(d));
  }
  /** AdjustKnockdown() */
  adjustKnockdown(ds: number) {
    if (this.hasTrait(Trait.StunImmune) || this.absorbStun(ds)) return;
    this.adjustTimed("knockdownUntil", ds, (d) => this.knockdown(d));
  }
  /** SetKnockdown() */
  setKnockdown(ds: number) {
    if (this.hasTrait(Trait.StunImmune) || (ds > 0 && this.absorbStun(ds))) return;
    this.setTimed("knockdownUntil", ds, (d) => this.knockdown(d));
  }
  /** AdjustImmobilized() */
  adjustImmobilized(ds: number) {
    if (this.hasTrait(Trait.StunImmune) || this.absorbStun(ds)) return;
    this.adjustTimed("immobilizedUntil", ds, (d) => this.immobilize(d));
  }
  /** SetImmobilized() */
  setImmobilized(ds: number) {
    if (this.hasTrait(Trait.StunImmune) || (ds > 0 && this.absorbStun(ds))) return;
    this.setTimed("immobilizedUntil", ds, (d) => this.immobilize(d));
  }
  /** AdjustParalyzed() */
  adjustParalyzed(ds: number) {
    if (this.hasTrait(Trait.StunImmune) || this.absorbStun(ds)) return;
    this.adjustTimed("paralyzedUntil", ds, (d) => this.paralyze(d));
  }
  /** SetParalyzed() */
  setParalyzed(ds: number) {
    if (this.hasTrait(Trait.StunImmune) || (ds > 0 && this.absorbStun(ds))) return;
    this.setTimed("paralyzedUntil", ds, (d) => this.paralyze(d));
  }
  /** AdjustUnconscious() */
  adjustUnconscious(ds: number) {
    if (this.hasTrait(Trait.StunImmune)) return;
    const now = Date.now();
    if (this.unconsciousUntil > now) {
      this.unconsciousUntil = Math.max(now, this.unconsciousUntil + ds * 100);
      this.updateStat();
    } else if (ds > 0) this.unconscious(ds);
  }
  /** SetUnconscious() */
  setUnconscious(ds: number) {
    if (this.hasTrait(Trait.StunImmune)) return;
    const now = Date.now();
    if (ds <= 0) {
      if (this.unconsciousUntil > now) this.unconsciousUntil = now;
      this.updateStat();
    } else if (this.unconsciousUntil > now) {
      this.unconsciousUntil = now + ds * 100;
      this.updateStat();
    } else this.unconscious(ds);
  }
  /** AdjustSleeping() */
  adjustSleeping(ds: number) {
    if (this.hasTrait(Trait.SleepImmune)) return;
    const now = Date.now();
    if (this.sleepingUntil > now) {
      this.sleepingUntil = Math.max(now, this.sleepingUntil + ds * 100);
      this.updateStat();
    } else if (ds > 0) this.sleeping(ds);
  }
  /** SetSleeping() */
  setSleeping(ds: number) {
    if (this.hasTrait(Trait.SleepImmune)) return;
    const now = Date.now();
    if (ds <= 0) {
      if (this.sleepingUntil > now) this.sleepingUntil = now;
      this.updateStat();
    } else if (this.sleepingUntil > now) {
      this.sleepingUntil = now + ds * 100;
      this.updateStat();
    } else this.sleeping(ds);
  }

  /** update_sight(): carbons set theirs from their eyes and glasses (medical/internal_organs/eyes.ts) */
  updateSight() {}

  /** How well your eyes are covered vs flashes. 1 = sunglasses, 2 = welding */
  flashProtection(): number {
    return 0;
  }

  /** flash_act(): a white screen for two and a half seconds, if the eyes aren't protected enough. True when flashed */
  flashAct(intensity = 1, overrideBlindnessCheck = false, _affectSilicon = false, _visual = false, type = Fullscreen.Flash): boolean {
    if (this.flashProtection() < intensity && (overrideBlindnessCheck || !this.hasTrait(Trait.Blind))) {
      this.overlayFullscreen("flash", type);
      this.addTimer(() => this.clearFullscreen("flash", 25), 25);
      return true;
    }
    return false;
  }
  /** soundbang_act(): only carbons are affected by loud bangs */
  soundbangAct(_intensity = 1, _stunPwr = 20, _damagePwr = 5, _deafenPwr = 15): number {
    return 0;
  }
  /** get_ear_protection() */
  getEarProtection(): number {
    return 0;
  }

  /** Standing in fire (or a hot enough room) sets you on fire */
  override fireAct(temp: number, volume: number) {
    if (temp > 373 && !this.hasTrait(Trait.ResistHeat)) {
      this.adjustFireStacks(1);
      this.igniteMob();
    }
  }

  // ---- death and revival ----
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    this.stat = Stat.Dead;
    this.timeOfDeath = Date.now();
    this.tod = stationTimeTimestamp(world.time);
    log(LogCategory.Attack, `${this.userkey ?? "npc"}/${this.realName || this.name} died at ${this.x},${this.y},${this.z}`);
    // living/death(): everything that was happening to the body stops (drugs, nausea, sleep, the shakes), and the
    // eyes close: blind_eyes(1), so all that's left is the faint view a corpse gets (Human.screens, Player's sight)
    this.silent = 0;
    this.jitteriness = 0;
    this.dizziness = 0;
    this.unconsciousUntil = 0;
    this.blindEyes(1);
    // reset_perspective(null): stop looking through cameras
    if (this.eye && this.eye !== this && this.eye !== this.loc) this.eye = null;
    this.stopPulling();
    this.updateMobility();
    this.updateIcon();
    this.updateHud();
    for (const I of [...this.contents]) if (I instanceof Item) I.onMobDeath(this, gibbed);
    world.events.emit("mobDeath", this);
  }

  /** fakefire() and fakefireextinguish(): the look of burning alone, for those with a sprite for it */
  fakeFire() {}
  fakeFireExtinguish() {}

  /**
   * revive(): back to life, if it can be. True only when it was dead and no longer is. A full heal comes first, and
   * an admin's (or anything as strong) grows back the limbs and organs too
   */
  revive(fullHeal = false, adminRevive = false): boolean {
    world.events.emit("livingRevive", this, fullHeal, adminRevive);
    if (fullHeal) this.fullyHeal(adminRevive);
    // In some cases you can't revive (no brain, for one)
    if (this.stat !== Stat.Dead || !this.canBeRevived()) return false;
    world.events.emit("setSuicide", this, false);
    // It starts out unconscious, and then we check if it should wake up
    this.stat = Stat.Unconscious;
    this.blindEyes(1);
    this.updateHealth();
    this.updateMobility();
    this.updateSight();
    this.clearAlert("not_enough_oxy");
    this.updateIcon();
    this.updateHud();
    return true;
  }
  /** can_be_revived(): not if it would die again at once */
  canBeRevived(): boolean {
    return this.health > HEALTH_THRESHOLD_DEAD;
  }

  /** living/ex_act(): only the contents; each kind of mob takes its own damage */
  override exAct(severity: number, target?: Atom) {
    super.exAct(severity, target);
  }

  /** emp_act(): passed on to everything they carry */
  override empAct(severity: number): number | void {
    const protection = super.empAct(severity) ?? 0;
    if (!(protection & EmpProtect.Contents)) for (const O of [...this.contents]) if (O.isType("/obj")) O.empAct(severity);
    return protection;
  }

  /**
   * gib(): the body bursts. The organs spill and the limbs fly unless told not to, gibs spread about, and whatever
   * it carried is lost with it
   */
  gib(noBrain = false, noOrgans = false, noBodyparts = false) {
    const prevLying = this.lying;
    if (this.stat !== Stat.Dead) this.death(true);
    if (!prevLying) this.gibAnimation();
    this.spillOrgans(noBrain, noOrgans, noBodyparts);
    if (!noBodyparts) this.spreadBodyparts(noBrain, noOrgans);
    this.spawnGibs(noBodyparts);
    this.qdel();
  }
  /** gib_animation() */
  gibAnimation() {}
  /** spawn_gibs(): with the mob's blood and its diseases */
  spawnGibs(_withBodyparts = false) {
    world.spawn("/obj/effect/gibspawner/generic", this.getTurf(), { sourceMob: this, diseasesFromSource: true });
  }
  /** spill_organs() */
  spillOrgans(_noBrain = false, _noOrgans = false, _noBodyparts = false) {}
  /** spread_bodyparts() */
  spreadBodyparts(_noBrain = false, _noOrgans = false) {}

  dust(justAsh = false, dropItems = false, _force = false) {
    this.death(true);
    if (dropItems) this.unequipEverything();
    this.buckledTo?.unbuckleMob(this, true);
    this.dustAnimation();
    this.spawnDust(justAsh);
    if (this.client) this.ghostize(false);
    this.qdel();
  }
  /** dust_animation(): most mobs just vanish */
  dustAnimation() {}
  /** spawn_dust(): what's left behind */
  spawnDust(_justAsh = false) {
    if (this.loc) world.spawn("/obj/effect/decal/cleanable/ash", this.loc);
  }

  /** Life() in stasis: handle_fire() is all that still happens */
  stasisLife(seconds: number) {
    if (this.destroyed || !this.onFire) return;
    this.adjustFireStacks(-0.1 * seconds);
    if (this.onFire) this.adjustFireLoss(this.fireStacks * 0.5 + 1);
    else this.updateIcon();
  }

  // ---- speech (living/say.dm) ----
  /** derpspeech: the gibbering speech of the badly brain damaged */
  derpspeech = 0;
  /** cultslurring: a stun talisman's victim's speech */
  cultslurring = 0;
  /** last_words: what they whispered with their last breath */
  lastWords = "";
  /** get_blood_id(): the reagent this mob bleeds, if any */
  getBloodId(): string | null {
    return null;
  }
  /** get_blood_data(): what a sample of this mob's blood carries (only carbons' says anything) */
  getBloodData(_bloodId: string): BloodData | null {
    return null;
  }
  /**
   * transfer_blood_to(): draw blood into something with reagents. A carbon that bleeds the same takes it straight
   * into its veins (catching its viruses, poisoned by the wrong type)
   */
  transferBloodTo(AM: Atom, amount: number, forced = false): boolean {
    const self = this as Living & { bloodVolume?: number };
    const R = (AM as Atom & { reagents?: { add(type: string, amount: number, data?: Record<string, unknown> | null, reagtemp?: number): number } | null }).reagents;
    if (!self.bloodVolume || !R) return false;
    if (self.bloodVolume < BLOOD_VOLUME_BAD && !forced) return false;
    if (self.bloodVolume < amount) amount = self.bloodVolume;
    const bloodId = this.getBloodId();
    if (!bloodId) return false;
    self.bloodVolume -= amount;
    const bloodData = this.getBloodData(bloodId);
    if (AM.isType("/mob/living/carbon")) {
      const C = AM as Living & { bloodVolume: number; bloodType?: string; reagents: { add(type: string, amount: number): number } };
      // both mobs have the same blood substance
      if (bloodId === C.getBloodId()) {
        if (bloodId === "/datum/reagent/blood") {
          if (bloodData?.viruses?.length) world.events.emit("bloodViruses", C, ReagentMethod.Inject, bloodData.viruses);
          if (!getSafeBlood(C.bloodType).includes(bloodData?.bloodType ?? "")) {
            C.reagents.add("/datum/reagent/toxin", amount * 0.5);
            return true;
          }
        }
        C.bloodVolume = Math.min(C.bloodVolume + Math.round(amount * 10) / 10, BLOOD_VOLUME_MAXIMUM);
        return true;
      }
    }
    R.add(bloodId, amount, bloodData as Record<string, unknown> | null, this.bodytemperature);
    return true;
  }
  /** can_hear(): carbons need working ears (medical/organs.ts) */
  canHear(): boolean {
    return !this.earDeaf && !this.hasTrait(Trait.Deaf);
  }

  // ---- life ----
  /** times_fired, for things that happen every few Life() ticks (breathing) */
  lifeTicks = 0;
  override life(seconds: number) {
    if (this.destroyed) return;
    if (this.movementType & MovementType.Flying && !(this.movementType & MovementType.Floating)) this.float(true);
    const now = Date.now();
    if (this.stat !== Stat.Dead) {
      // Crit = slowly suffocating. Old school ss13 style
      if (this.stat === Stat.SoftCrit || this.stat === Stat.Unconscious) {
        if (this.health <= this.critThreshold && !this.hasTrait(Trait.NoCritDamage)) this.adjustOxyLoss(1);
      }
      if (this.getStaminaLoss() > 0 && this.knockdownUntil < now) this.adjustStaminaLoss(-3 * seconds);
      this.handleFire(seconds);
      this.tickDeafness(seconds);
      this.updateHealth();
      this.handleMutationsAndRadiation();
      // handle_breathing(): carbons breathe (atmos/breathing.ts)
      this.lifeTicks++;
      world.events.emit("handleBreathing", this, this.lifeTicks);
    }
    // handle_diseases(): every disease may spread, and acts unless its host is dead (disease/disease.ts)
    world.events.emit("handleDiseases", this);
    if (this.destroyed) return;
    // Random events (vomiting etc)
    if (this.stat !== Stat.Dead) this.handleRandomEvents();
    if (this.stat !== Stat.Dead) this.handleEnvironment(seconds);
    this.handleGravity();
    if (this.stat !== Stat.Dead) {
      this.handleTraits(); // eye, ear, brain damages
      this.handleStatusEffects(seconds / 2);
    }
    if (this.destroyed) return;
    // The machine being used checks whether we can still see through it
    this.machine?.checkEye?.(this);
    this.updateMobility();
  }

  /** SSticker.HasRoundStarted(), set by the ticker (which imports the mobs) */
  static hasRoundStarted: () => boolean = () => true;
  /** SSticker.mode.check_win(), set by the ticker */
  static checkWin: () => void = () => {};

  /** mob_negates_gravity(): the port's magboots, flight suits and constructs give TRAIT_NEGATES_GRAVITY */
  mobNegatesGravity(): boolean {
    return this.hasTrait(Trait.NegatesGravity);
  }

  /** singularity_pull(): your puny magboots/wings/whatever will not save you against supermatter singularity */
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_SIX) this.throwAt(S, 14, 3, this, true);
    else if (!this.mobNegatesGravity()) this.stepTowards(S);
  }

  /** mob_has_gravity(): the strength of gravity where we are */
  mobHasGravity(): number {
    return Atom.gravityLevelOf(this);
  }

  /** handle_gravity(): the gravity alert and floating, and high gravity crushing us */
  handleGravity() {
    const gravity = this.mobHasGravity();
    this.updateGravity(gravity);
    if (gravity > STANDARD_GRAVITY) this.handleHighGravity(gravity);
  }

  /** update_gravity(): weightless, high or crushing gravity on the alert, and floating without any */
  updateGravity(gravity: number, override = false) {
    if (!Living.hasRoundStarted()) return;
    if (gravity) {
      if (gravity === 1) this.clearAlert("gravity");
      else if (gravity >= GRAVITY_DAMAGE_TRESHOLD) this.throwAlert("gravity", "/obj/screen/alert/veryhighgravity");
      else this.throwAlert("gravity", "/obj/screen/alert/highgravity");
    } else this.throwAlert("gravity", "/obj/screen/alert/weightless");
    if (!override && !(this.movementType & MovementType.Flying)) this.float(!gravity);
  }

  /** handle_high_gravity(): from three up, a point of brute for each step past it, at most three */
  handleHighGravity(gravity: number) {
    if (gravity >= GRAVITY_DAMAGE_TRESHOLD) this.adjustBruteLoss(Math.min(gravity - GRAVITY_DAMAGE_TRESHOLD, 3));
  }

  /** float(): never while thrown, nor while anchored or buckled to something anchored */
  override float(on: boolean) {
    if (this.throwing) return;
    const fixed = this.anchored || !!this.buckledTo?.anchored;
    if (on && !(this.movementType & MovementType.Floating) && !fixed) super.float(true);
    else if ((!on || fixed) && this.movementType & MovementType.Floating) super.float(false);
  }

  /** butcher_results: yielded from butchering, each with the butchering tool's effectiveness as its chance */
  butcherResults: Record<string, number> | null = null;
  /** guaranteed_butcher_results: always yielded from butchering */
  guaranteedButcherResults: Record<string, number> | null = null;
  /** butcher_difficulty: taken off the butchering tool's effectiveness; negative makes it easier */
  butcherDifficulty = 0;
  /** harvest(): extra things it gives up when butchered, by whoever (or whatever mech) butchered it */
  harvest(_user: Atom | null) {}

  /** mob_light(): a light carried about on the mob, gone after `duration` deciseconds if one is given */
  mobLight(color: string | null, range: number, power = 0, duration = 0): Atom {
    const glow = world.spawn("/obj/effect/dummy/lighting_obj/moblight", this);
    if (range) glow.lightRange = range;
    if (power) glow.lightPower = power;
    if (color) glow.lightColor = color;
    if (duration) glow.addTimer(() => glow.destroyed || glow.qdel(), duration);
    return glow;
  }

  /** get_temperature(): the air's, or what it's inside's if that has a temperature of its own, or bare space's */
  getTemperature(environment: { temperature: number } | null): number {
    let locTemp = environment ? environment.temperature : T0C;
    const L = this.loc;
    if (L?.isType("/obj")) {
      const objTemp = (L as Atom & { returnTemperature?(): number | null }).returnTemperature?.();
      if (objTemp !== null && objTemp !== undefined) locTemp = objTemp;
    } else {
      const T = this.getTurf();
      if (T?.isType("/turf/open/space")) locTemp = (T as Turf & { temperature: number }).temperature;
    }
    return locTemp;
  }

  /** handle_mutations_and_radiation() */
  handleMutationsAndRadiation() {}
  /** handle_traits(): blindness heals slowly over time, but not while out cold or TRAIT_BLIND; else blurriness */
  handleTraits() {
    if (this.eyeBlind) {
      if (!this.stat && !this.hasTrait(Trait.Blind)) {
        this.eyeBlind = Math.max(this.eyeBlind - 1, 0);
        if (this.client && !this.eyeBlind) {
          this.clearAlert("blind");
          this.clearFullscreen("blind");
        }
      } else this.eyeBlind = Math.max(this.eyeBlind - 1, 1);
    } else if (this.eyeBlurry) this.eyeBlurry = Math.max(this.eyeBlurry - 1, 0);
  }
  /** handle_status_effects(): all the special effects wear off, over this many of the original's life ticks */
  handleStatusEffects(ticks: number) {
    if (this.confused) this.confused = Math.max(0, this.confused - ticks);
  }
  /** handle_random_events(): vomiting and the like */
  handleRandomEvents() {}

  /** Atmos hurting you. Filled in by the atmos module (pressure, temperature) */
  handleEnvironment(seconds: number) {
    world.events.emit("lifeEnvironment", this, seconds);
  }

  // ---- combat ----
  /** check_block(): a martial artist braced on throw mode may block; only humans know martial arts */
  checkBlock(): boolean {
    return false;
  }
  /** check_shields(): only humans block, with what they hold and wear (mobs/human.ts) */
  checkShields(_by: Atom, _damage: number, _text = "the attack", _kind: AttackType = "melee", _armourPenetration = 0): boolean {
    return false;
  }
  /** check_reflect(): only humans turn energy projectiles back (mobs/human.ts) */
  checkReflect(_defZone: string | null): boolean {
    return false;
  }

  /** has_bane() and check_devil_bane_multiplier(), supplied by the devil antagonist */
  static devilBaneHook: ((L: Living, weapon: Item, attacker: Mob) => number) | null = null;
  /** check_weakness(): the multiplier for a weapon's damage (not a boolean) */
  checkWeakness(weapon: Item, attacker: Mob): number {
    return Living.devilBaneHook?.(this, weapon, attacker) ?? 1;
  }

  /** attackby(): the item's attack(), whatever the intent; its result is whether afterattack() is skipped */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const r = super.attackBy(item, user, params);
    if (r instanceof Promise || r) return r;
    user.changeNextMove(CLICK_CD_MELEE);
    const hit = item.attack(this, user);
    return hit instanceof Promise || hit === true;
  }

  override attackedBy(item: Item, user: Mob) {
    if (item.force > 0 && user !== this && this.checkShields(user, item.force, `the ${escapeHtml(item.name)}`, "melee", item.armourPenetration)) {
      user.doAttackAnimation(this, item);
      user.changeNextMove(8);
      return;
    }
    if (this.checkBlock()) {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} blocks ${escapeHtml(item.name)}!</span>`, `<span class='userdanger'>You block ${escapeHtml(item.name)}!</span>`);
      return;
    }
    // send_item_attack_message(): a harmless item is only remarked on if it has attack verbs
    if (item.force <= 0) {
      if (item.attackVerb?.length) {
        const message = `${escapeHtml(user.name)} has ${pick(item.attackVerb)} ${escapeHtml(this.name)} with ${escapeHtml(item.name)}!`;
        this.visibleMessage(`<span class='danger'>${message}</span>`, `<span class='userdanger'>${message}</span>`, undefined, this);
      }
      return;
    }
    const verb = item.attackVerb?.length ? pick(item.attackVerb) : "attacked";
    const zone = user.zoneSelected;
    const armor = this.getArmor(zone, "melee") - item.armourPenetration;
    const weakness = this.checkWeakness(item, user);
    this.applyDamage(item.force * weakness, item.damtype === "fire" ? "burn" : (item.damtype as DamageKind), zone, Math.max(0, armor));
    this.visibleMessage(
      `<span class='danger'>${escapeHtml(this.name)} has been ${verb} ${zoneText(zone)}with ${escapeHtml(item.name)} by ${escapeHtml(user.name)}!</span>`,
      `<span class='userdanger'>${escapeHtml(this.name)} has been ${verb} ${zoneText(zone)}with ${escapeHtml(item.name)} by ${escapeHtml(user.name)}!</span>`,
      undefined,
      this,
    );
    this.lastAttacker = user.userkey;
    log(LogCategory.Attack, `${user.userkey}/${user.name} attacked ${this.userkey ?? "npc"}/${this.name} with ${item.name} (${item.force} ${item.damtype}, ${zone})`);
    if (item.damtype === "stamina") this.adjustStaminaLoss(item.force);
    world.events.emit("meleeHit", this, item, user, zone);
  }

  /** send_item_attack_message(): what a hit with an item looks like; nothing for a harmless item without attack verbs */
  sendItemAttackMessage(I: Item, user: Mob, hitArea: string | null = null): boolean {
    let messageVerb = "attacked";
    if (I.attackVerb?.length) messageVerb = pick(I.attackVerb);
    else if (!I.force) return false;
    const messageHitArea = hitArea ? ` in the ${hitArea}` : "";
    let attackMessage = `${escapeHtml(this.name)} is ${messageVerb}${messageHitArea} with ${escapeHtml(I.name)}!`;
    let attackMessageLocal = `You're ${messageVerb}${messageHitArea} with ${escapeHtml(I.name)}!`;
    if (world.mobsInView(this).includes(user)) {
      attackMessage = `${escapeHtml(user.name)} ${messageVerb} ${escapeHtml(this.name)}${messageHitArea} with ${escapeHtml(I.name)}!`;
      attackMessageLocal = `${escapeHtml(this.name)} ${messageVerb} you${messageHitArea} with ${escapeHtml(I.name)}!`;
    }
    // COMBAT_MESSAGE_RANGE
    this.visibleMessage(`<span class='danger'>${attackMessage}</span>`, `<span class='userdanger'>${attackMessageLocal}</span>`, undefined, undefined, 3);
    return true;
  }

  /** getarmor(): with no zone, the average over the body */
  getArmor(zone: string | null, kind: string): number {
    return 0;
  }

  /** electrocute_act(): returns the damage dealt, or false if it didn't take */
  electrocuteAct(shockDamage: number, source: { name: string } | string, siemensCoeff = 1, safety = false, override = false, teslaShock = false, illusion = false, stun = true): number | false {
    void safety, stun;
    world.events.emit("electrocuteAct", this, shockDamage, siemensCoeff, illusion);
    shockDamage *= siemensCoeff;
    if (teslaShock && this.flags1 & TESLA_IGNORE_1) return false;
    if (this.hasTrait(Trait.ShockImmune)) return false;
    if (shockDamage < 1 && !override) return false;
    if (!illusion) this.adjustFireLoss(shockDamage);
    else this.adjustStaminaLoss(shockDamage);
    const what = typeof source === "string" ? source : source.name;
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} was shocked by the ${escapeHtml(what)}!</span>`, "<span class='userdanger'>You feel a powerful shock coursing through your body!</span>", "<span class='italics'>You hear a heavy electrical crack.</span>");
    return shockDamage;
  }

  /** mob/living/rad_act: past skin protection, rads soak in (less with rad armor) and burn past the threshold */
  override radAct(amount: number) {
    super.radAct(amount);
    // RAD_MOB_SKIN_PROTECTION, RAD_BACKGROUND_RADIATION, RAD_BURN_THRESHOLD, RAD_MOB_COEFFICIENT, RAD_OVERDOSE_REDUCTION (game/radiation.ts)
    if (!amount || amount < 14 || this.hasTrait(Trait.RadImmune)) return;
    amount -= 9;
    const blocked = this.getArmor("chest", "rad");
    if (amount > 1000) this.applyDamage((amount - 1000) / 1000, "burn", null, blocked);
    // apply_effect(EFFECT_IRRADIATE)
    const hit = (100 - blocked) / 100;
    if (hit <= 0) return;
    this.radiation += Math.max(((amount * 0.2) / Math.max(1, this.radiation ** 2 * 0.000001)) * hit, 0);
  }

  /** UnarmedAttack(): animals and all the unspecified bite (attack_animal()) */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    A.attackAnimal(this);
  }

  /** attack_slime(): a glomp, if the round's begun, the slime isn't eating and we're alive; true when it landed */
  override attackSlime(M: Slime): boolean {
    if (!Living.hasRoundStarted()) {
      M.toChat("You cannot attack people before the game has started.");
      return false;
    }
    if (M.buckledTo) {
      if (this.buckledMobs.includes(M)) M.feedstop();
      // can't attack while eating!
      return false;
    }
    if (this.hasTrait(Trait.Pacifism)) {
      M.toChat("<span class='warning'>You don't want to hurt anyone!</span>");
      return false;
    }
    if (this.stat === Stat.Dead) return false;
    log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} attacked ${this.userkey ?? "npc"}/${this.name}`);
    M.doAttackAnimation(this);
    this.visibleMessage(`<span class='danger'>The ${escapeHtml(M.name)} glomps ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>The ${escapeHtml(M.name)} glomps you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    return true;
  }

  /** attack_animal(): the friendly nuzzle, or the bite announced; the damage is each kind of mob's own */
  override attackAnimal(M: AnimalAttackerLiving): boolean {
    M.faceAtom(this);
    if (M.meleeDamageUpper === 0) {
      M.visibleMessage(`<span class='notice'>The ${escapeHtml(M.name)} ${escapeHtml(M.friendlyVerb)} ${escapeHtml(this.name)}!</span>`, `<span class='notice'>The ${escapeHtml(M.name)} ${escapeHtml(M.friendlyVerb)} you!</span>`);
      return false;
    }
    if (M.hasTrait(Trait.Pacifism)) {
      M.toChat("<span class='warning'>You don't want to hurt anyone!</span>");
      return false;
    }
    if (M.attackSound) this.playSound(M.attackSound, 50, true);
    M.doAttackAnimation(this);
    this.visibleMessage(`<span class='danger'>The ${escapeHtml(M.name)} ${escapeHtml(M.attacktext)} ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>The ${escapeHtml(M.name)} ${escapeHtml(M.attacktext)} you!</span>`, undefined, this);
    log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} attacked ${this.userkey ?? "npc"}/${this.name}`);
    return true;
  }

  /** punched/clawed/bit by something with no item */
  attackedUnarmed(user: Living, damage: number, verb: string, sound: string, kind: DamageKind = "brute") {
    user.doAttackAnimation(this);
    user.changeNextMove(8);
    this.playSound(sound, 25, true);
    this.applyDamage(damage, kind, user.zoneSelected, this.getArmor(user.zoneSelected, "melee"));
    this.visibleMessage(
      `<span class='danger'>${escapeHtml(user.name)} ${verb} ${escapeHtml(this.name)}!</span>`,
      `<span class='userdanger'>${escapeHtml(user.name)} ${verb} you!</span>`,
      undefined,
      this,
    );
    log(LogCategory.Attack, `${user.userkey}/${user.name} ${verb} ${this.userkey ?? "npc"}/${this.name} (${damage})`);
  }

  /** knockOver(): a mob in this one's way trips over it (only player mobs, to spare the monkey hordes) */
  knockOver(C: Living) {
    if (C.userkey) {
      C.visibleMessage(`<span class='warning'>${pick([`${escapeHtml(C.name)} dives out of ${escapeHtml(this.name)}'s way!`, `${escapeHtml(C.name)} stumbles over ${escapeHtml(this.name)}!`, `${escapeHtml(C.name)} jumps out of ${escapeHtml(this.name)}'s path!`, `${escapeHtml(C.name)} trips over ${escapeHtml(this.name)} and falls!`, `${escapeHtml(C.name)} topples over ${escapeHtml(this.name)}!`, `${escapeHtml(C.name)} leaps out of ${escapeHtml(this.name)}'s way!`])}</span>`);
    }
    C.paralyze(40);
  }

  /** throw_at(): let go of whatever you're pulling first */
  override throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force?: number): boolean {
    this.stopPulling();
    return super.throwAt(target, range, speed, thrower, spin, diagonalsFirst, callback, force);
  }

  /** bullet_act(): the armour, the projectile's on_hit(), then its damage and effects unless that blocked it */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const armor = this.runArmorCheck(defZone, P.flag, "", "", P.armourPenetration);
    const onHitState = P.onHit(this, armor);
    if (!P.nodamage && onHitState !== BulletAct.Block) {
      this.applyDamage(P.damage, P.damageType, defZone, armor);
      this.applyEffects(P.stun, P.knockdown, P.unconscious, P.irradiate, P.slur, P.stutter, P.eyeblur, P.drowsy, 0, P.stamina, P.jitter, P.paralyze, P.immobilize);
      if (P.dismemberment) this.checkProjectileDismemberment(P, defZone);
    }
    // BULLET_ACT_BLOCK is a true value too, so this is a hit unless on_hit() gave back nothing
    return onHitState ? BulletAct.Hit : BulletAct.Block;
  }

  /** check_projectile_dismemberment() */
  checkProjectileDismemberment(_P: Projectile, _defZone: string | null) {}

  /** apply_effect(): one effect, cut by how much was blocked */
  applyEffect(effect: number, effecttype: EffectType, blocked = 0): boolean {
    const hitPercent = (100 - blocked) / 100;
    if (!effect || hitPercent <= 0) return false;
    const amount = effect * hitPercent;
    const canStun = !!(this.statusFlags & StatusFlag.CanStun) && !this.hasTrait(Trait.StunImmune);
    switch (effecttype) {
      case EffectType.Stun:
        this.stun(amount);
        break;
      case EffectType.Knockdown:
        this.knockdown(amount);
        break;
      case EffectType.Paralyze:
        this.paralyze(amount);
        break;
      case EffectType.Immobilize:
        this.immobilize(amount);
        break;
      case EffectType.Unconscious:
        this.unconscious(amount);
        break;
      case EffectType.Irradiate:
        this.radiation += Math.max(amount, 0);
        break;
      case EffectType.Slur:
        this.slurring = Math.max(this.slurring, amount);
        break;
      case EffectType.Stutter:
        // stun is usually associated with stutter
        if (canStun) this.stuttering = Math.max(this.stuttering, amount);
        break;
      case EffectType.EyeBlur:
        this.blurEyes(amount);
        break;
      case EffectType.Drowsy:
        this.drowsyness = Math.max(this.drowsyness, amount);
        break;
      case EffectType.Jitter:
        if (canStun) this.jitteriness = Math.max(this.jitteriness, amount);
        break;
    }
    return true;
  }

  /** apply_effects() */
  applyEffects(stun = 0, knockdown = 0, unconscious = 0, irradiate = 0, slur = 0, stutter = 0, eyeblur = 0, drowsy = 0, blocked = 0, stamina = 0, jitter = 0, paralyze = 0, immobilize = 0): BulletAct {
    if (blocked >= 100) return BulletAct.Block;
    if (stun) this.applyEffect(stun, EffectType.Stun, blocked);
    if (knockdown) this.applyEffect(knockdown, EffectType.Knockdown, blocked);
    if (unconscious) this.applyEffect(unconscious, EffectType.Unconscious, blocked);
    if (paralyze) this.applyEffect(paralyze, EffectType.Paralyze, blocked);
    if (immobilize) this.applyEffect(immobilize, EffectType.Immobilize, blocked);
    if (irradiate) this.applyEffect(irradiate, EffectType.Irradiate, blocked);
    if (slur) this.applyEffect(slur, EffectType.Slur, blocked);
    if (stutter) this.applyEffect(stutter, EffectType.Stutter, blocked);
    if (eyeblur) this.applyEffect(eyeblur, EffectType.EyeBlur, blocked);
    if (drowsy) this.applyEffect(drowsy, EffectType.Drowsy, blocked);
    if (stamina) this.applyDamage(stamina, "stamina", null, blocked);
    if (jitter) this.applyEffect(jitter, EffectType.Jitter, blocked);
    return BulletAct.Hit;
  }

  /** run_armor_check(): the armour on a zone, less any penetration, told to the wearer */
  runArmorCheck(defZone: string | null = null, attackFlag = "melee", absorbText: string | null = null, softenText: string | null = null, armourPenetration = 0, penetratedText: string | null = null): number {
    let armor = this.getArmor(defZone ?? "chest", attackFlag);
    if (armor > 0 && armourPenetration) {
      armor = Math.max(0, armor - armourPenetration);
      this.toChat(`<span class='userdanger'>${penetratedText || "Your armor was penetrated!"}</span>`);
    } else if (armor >= 100) {
      this.toChat(`<span class='notice'>${absorbText || "Your armor absorbs the blow!"}</span>`);
    } else if (armor > 0) {
      this.toChat(`<span class='warning'>${softenText || "Your armor softens the blow!"}</span>`);
    }
    return armor;
  }

  /** hitby(): a thrown item lands somewhere around the chest, unless something already blocked it */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Item) {
      const I = AM;
      const zone = ranZone(BODY_ZONE_CHEST, 65);
      const volume = I.getVolumeByThrowforceAndOrWClass();
      world.events.emit("thrownItemHit", this, I, zone);
      if (I.throwforce > 0) world.playSound(this.getTurf() ?? this, I.throwhitsound ?? I.hitsound ?? "sound/weapons/genhit.ogg", volume, true, -1);
      // The original passes the volume as the vary argument here, so the tap is all but silent
      if (!I.throwforce) world.playSound(this.getTurf() ?? this, "sound/weapons/throwtap.ogg", 1, true, -1);
      if (blocked) return true;
      this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} is hit by ${escapeHtml(I.name)}!</span>`, `<span class='userdanger'>You're hit by ${escapeHtml(I.name)}!</span>`);
      const armor = this.runArmorCheck(zone, "melee", `Your armor has protected your ${parseZone(zone)}.`, `Your armor has softened hit to your ${parseZone(zone)}.`, I.armourPenetration);
      this.applyDamage(I.throwforce, I.damtype as DamageKind, zone, armor);
      const thrower = I.thrownBy as Mob | null;
      if (thrower) log(LogCategory.Attack, `${thrower.userkey ?? "npc"}/${thrower.name} threw and hit ${this.userkey ?? "npc"}/${this.name} with ${I.name}`);
    } else {
      world.playSound(this.getTurf() ?? this, "sound/weapons/genhit.ogg", 50, true, -1);
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  // ---- bumping ----
  /** CanPass(): crawl over the fallen, let the non-dense by, and stay out of the way of your own throws */
  override canPass(mover: Movable, _target: Turf, _from: Turf | null): boolean {
    if (mover.passFlags & PASSMOB) return true;
    // A projectile passes over whoever it can't hit
    if (mover.isType("/obj/item/projectile")) {
      const P = mover as Movable & { permutated: ReadonlySet<Atom>; original: Atom | null; canHitTarget(target: Atom, passthrough: ReadonlySet<Atom>, directTarget: boolean, ignoreLoc: boolean): boolean };
      return !P.canHitTarget(this, P.permutated, this === P.original, true);
    }
    if (mover.throwing) return !this.density || !!this.lying || (mover.throwing.thrower === this && !(mover instanceof Mob));
    if (this.buckledTo === mover) return true;
    if (mover instanceof Mob && this.buckledMobs.includes(mover)) return true;
    return !mover.density || !this.density || !!this.lying;
  }

  /** Bump(): something thrown hits instead; otherwise mobs swap or shove, then anything gets pushed */
  override bump(A: Atom): boolean {
    // Thrown onto something
    if (super.bump(A)) return true;
    if (this.buckledTo || this.nowPushing) return false;
    if (A instanceof Mob && this.mobBump(A)) return false;
    if (A instanceof Obj && this.objBump(A)) return false;
    if (A instanceof Movable) this.pushAM(A, this.moveForce);
    return false;
  }

  /** MobBump(): returns true when the bump is dealt with; false lets the mob be pushed */
  mobBump(M: Mob): boolean {
    // Even without pushing or swapping, touching them spreads fire
    if (M instanceof Living) this.spreadFire(M);
    if (this.nowPushing) return true;
    let theyCanMove = true;
    if (M instanceof Living) {
      theyCanMove = M.canMove();
      // And diseases spread by skin contact
      world.events.emit("livingSkinContact", this, M);
      // A restrained person being pulled by someone else can't be pushed past
      if (M.pulledBy && M.pulledBy !== this && M.restrained()) {
        if (!(world.time % 5)) this.toChat(`<span class='warning'>${escapeHtml(M.name)} is restrained, you cannot push past.</span>`);
        return true;
      }
      if (M.pulling instanceof Mob && M.pulling.restrained()) {
        if (!(world.time % 5)) this.toChat(`<span class='warning'>${escapeHtml(M.name)} is restraining ${escapeHtml(M.pulling.name)}, you cannot push past.</span>`);
        return true;
      }
    }
    // No swapping during diagonal moves
    if (this.movingDiagonally) return true;
    if (!M.buckledTo && !M.buckledMobs.length) {
      let mobSwap = false;
      // Immovable mobs can't be swapped with unless they help
      const tooStrong = M.moveResist > this.moveForce;
      if (!theyCanMove) {
        if (!tooStrong) mobSwap = true;
      } else if (M.pulledBy === this && this.intent === Intent.Grab && !tooStrong) {
        // Swap with whoever you're dragging on grab intent
        mobSwap = true;
      } else if (!((M instanceof Living && M.hasTrait(Trait.NoMobSwap)) || this.hasTrait(Trait.NoMobSwap)) && ((M.restrained() && !tooStrong) || M.intent === Intent.Help) && (this.restrained() || this.intent === Intent.Help)) {
        mobSwap = true;
      }
      if (mobSwap) {
        const oldLoc = this.loc;
        const oldMLoc = M.loc;
        if (oldLoc && oldMLoc && !world.adjacent(oldLoc, oldMLoc)) return true;
        this.nowPushing = true;
        // Both get PASSMOB so the swap doesn't bump anyone else
        const mPassmob = M.passFlags & PASSMOB;
        const srcPassmob = this.passFlags & PASSMOB;
        M.passFlags |= PASSMOB;
        this.passFlags |= PASSMOB;
        let moveFailed = false;
        if (!stepInto(M, oldLoc) || !stepInto(this, oldMLoc)) {
          M.forceMove(oldMLoc);
          this.forceMove(oldLoc);
          moveFailed = true;
        }
        if (!srcPassmob) this.passFlags &= ~PASSMOB;
        if (!mPassmob) M.passFlags &= ~PASSMOB;
        this.nowPushing = false;
        if (!moveFailed) return true;
      }
    }
    // No swap; can they be pushed?
    if (!(M.statusFlags & StatusFlag.CanPush)) return true;
    if (M instanceof Living && M.hasTrait(Trait.PushImmune)) return true;
    // Humans not on help intent stand their ground
    if (M.isType("/mob/living/carbon/human") && M.intent !== Intent.Help) return true;
    // Anti-riot equipment rolls to block the push, though either way the push goes ahead, as in the original
    for (const I of M.held) if (I && prob(I.blockChance * 2)) return false;
    return false;
  }

  /** ObjBump(): bumping into an obj */
  objBump(_O: Obj): boolean {
    return false;
  }

  /** PushAM(): crush past, force past or shove it a step and follow */
  pushAM(AM: Movable, force = this.moveForce): boolean {
    if (this.nowPushing) return true;
    // No pushing during diagonal moves
    if (this.movingDiagonally) return true;
    if (!this.client && this.mobSize < MobSize.Small) return false;
    this.nowPushing = true;
    const t = dirTo(this.x, this.y, AM.x, AM.y);
    let pushAnchored = false;
    if (AM.moveResist * MOVE_FORCE_CRUSH_RATIO <= force) {
      if (this.moveCrush(AM, this.moveForce, t)) pushAnchored = true;
    }
    // Crushing and forceful pushing happen whether or not it could be pushed normally
    if (AM.moveResist * MOVE_FORCE_FORCEPUSH_RATIO <= force) {
      if (this.forcePush(AM, this.moveForce, t, pushAnchored)) pushAnchored = true;
    }
    if ((AM.anchored && !pushAnchored) || force < AM.moveResist * MOVE_FORCE_PUSH_RATIO) {
      this.nowPushing = false;
      return false;
    }
    // A full-tile window won't be pushed into another window
    if (AM.isType("/obj/structure/window") && (AM as Window).fulltile) {
      const next = AM.getTurf()?.getStep(t);
      if (next?.contents.some((c) => c.isType("/obj/structure/window"))) {
        this.nowPushing = false;
        return false;
      }
    }
    if (this.pulling === AM) this.stopPulling();
    const currentDir = AM instanceof Living ? AM.dir : 0;
    if (AM.step(t)) this.step(t);
    if (currentDir) AM.dir = currentDir;
    this.nowPushing = false;
    return false;
  }

  /** spreadFire(): two touching mobs share their burning */
  spreadFire(L: Living) {
    if (this.onFire) {
      if (L.onFire) {
        const firesplit = (this.fireStacks + L.fireStacks) / 2;
        this.fireStacks = firesplit;
        L.fireStacks = firesplit;
      } else {
        this.fireStacks /= 2;
        L.fireStacks += this.fireStacks;
        if (L.igniteMob()) log(LogCategory.Game, `${this.userkey}/${this.name} bumped into ${L.userkey}/${L.name} and set them on fire`);
      }
    } else if (L.onFire) {
      L.fireStacks /= 2;
      this.fireStacks += L.fireStacks;
      this.igniteMob();
    }
  }

  /** can_be_pulled(): not while buckled to something that holds on */
  override canBePulled(user: Atom, grabState: number, force: number): boolean {
    return super.canBePulled(user, grabState, force) && !this.buckledTo?.bucklePreventsPull;
  }

  /** ConveyorMove(): fliers stay put while conscious */
  override conveyorMove(movedir: number) {
    if (this.movementType & MovementType.Flying && !this.stat) return;
    super.conveyorMove(movedir);
  }

  // ---- grabbing ----
  /** pointed(): not while incapacitated or feigning death, and everyone sees it */
  override pointed(A: Atom): boolean {
    if (this.incapacitated()) return false;
    if (this.hasTrait(Trait.DeathComa)) return false;
    if (!super.pointed(A)) return false;
    this.visibleMessage(`<b>${escapeHtml(this.name)}</b> points at ${escapeHtml(A.name)}.`, `<span class='notice'>You point at ${escapeHtml(A.name)}.</span>`);
    return true;
  }

  /** DirectAccess(): everything we carry, however deep, is in reach */
  override directAccess(): Atom[] {
    return [...super.directAccess(), ...this.getAllContents()];
  }

  /** Whether it has the Pull verb (/mob/living/verb/pulled); the leaper's is taken away */
  hasPullVerb = true;
  /** pulled(): the Pull verb and ctrl-click; pull it if it's next to us, otherwise let go of what we're pulling */
  pulled(AM: Atom) {
    if (AM instanceof Movable && this.adjacent(AM)) this.startPulling(AM);
    else this.stopPulling();
  }

  /** start_pulling(): pull it, taking it from whoever had it, with a passive grab on a mob. A strong grabber's grip on
   *  a carbon goes straight to aggressive */
  startPulling(AM: Movable, supressMessage = false, state = GRAB_PASSIVE, force = this.pullForce): boolean {
    if (!AM.canBePulled(this, state, force)) return false;
    if (this.throwing || this.incapacitated() || this.lying) return false;
    world.events.emit("touched", AM, this, null);
    // If we're pulling something then drop what we're currently pulling and pull this instead
    if (this.pulling) {
      // Are we trying to pull something we are already pulling? Then just stop here, no need to continue
      if (AM === this.pulling) return false;
      this.stopPulling();
    }
    this.changeNextMove(CLICK_CD_GRABBING);
    if (AM.pulledBy) {
      if (!supressMessage) this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} has pulled ${escapeHtml(AM.name)} from ${escapeHtml(AM.pulledBy.name)}'s grip.</span>`);
      log(LogCategory.Attack, `${AM.name} pulled from ${AM.pulledBy.name} by ${this.userkey ?? "npc"}/${this.name}`);
      // an object can't be pulled by two mobs at once
      AM.pulledBy.stopPulling();
    }
    this.pulling = AM;
    AM.pulledBy = this;
    if (!supressMessage) {
      let sound: string | null = "sound/weapons/thudswoosh.ogg";
      if (this.isType("/mob/living/carbon/human")) {
        const grabSound = (this as Living & { species?: { grabSound?: string } }).species?.grabSound;
        if (grabSound) sound = grabSound;
        if (this.hasTrait(Trait.StrongGrabber)) sound = null;
      }
      if (sound) this.getTurf()?.playSound(sound, 50, true, -1);
    }
    this.updateHud();
    if (AM instanceof Mob) {
      log(LogCategory.Attack, `${this.userkey ?? "npc"}/${this.name} grabbed ${AM.userkey ?? "npc"}/${AM.name} (passive grab)`);
      const carbon = AM.isType("/mob/living/carbon");
      if (!supressMessage && !(carbon && this.hasTrait(Trait.StrongGrabber))) AM.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} grabs ${escapeHtml(AM.name)} passively!</span>`, `<span class='warning'>${escapeHtml(this.name)} grabs you passively!</span>`);
      AM.lAssailant = this.isType("/mob/living/carbon") ? this : null;
      if (AM instanceof Living) {
        // Share diseases that are spread by touch
        world.events.emit("livingSkinContact", this, AM);
        if (carbon && this.hasTrait(Trait.StrongGrabber)) void AM.grippedBy(this);
      }
      if (AM instanceof Living) this.setPullOffsets(AM, state);
    }
    return true;
  }

  /** grabbedby(): a grab on us starts a pull, or tightens the one already there */
  grabbedBy(user: Living, supressMessage = false): boolean | Promise<boolean> {
    if (user === this || this.anchored || !user.loc?.isTurf()) return false;
    if (!user.pulling || user.pulling !== this) {
      user.startPulling(this, supressMessage);
      return false;
    }
    if (!(this.statusFlags & StatusFlag.CanPush) || this.hasTrait(Trait.PushImmune)) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} can't be grabbed more aggressively!</span>`);
      return false;
    }
    if (user.grabState >= GRAB_AGGRESSIVE && user.hasTrait(Trait.Pacifism)) {
      user.toChat(`<span class='warning'>You don't want to risk hurting ${escapeHtml(this.name)}!</span>`);
      return false;
    }
    return this.grippedBy(user);
  }

  /** grippedby(): upgrade a pull into a more aggressive grab. Only the first upgrade is instant; the rest take three
   *  seconds of holding on, on grab intent */
  async grippedBy(user: Living, instant = false): Promise<boolean> {
    if (user.grabState >= GRAB_KILL) return false;
    user.changeNextMove(CLICK_CD_GRABBING);
    let sound = "sound/weapons/thudswoosh.ogg";
    const grabSound = user.isType("/mob/living/carbon/human") ? (user as Living & { species?: { grabSound?: string } }).species?.grabSound : undefined;
    if (grabSound) sound = grabSound;
    this.getTurf()?.playSound(sound, 50, true, -1);
    if (user.grabState) {
      const oldGrabState = user.grabState;
      this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} starts to tighten ${pTheir(user)} grip on ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} starts to tighten ${pTheir(user)} grip on you!</span>`);
      log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} attempted to ${oldGrabState === GRAB_AGGRESSIVE ? "neck grab" : "strangle"} ${this.userkey ?? "npc"}/${this.name}`);
      if (!(await user.doMob(this, instant ? 0 : 30))) return false;
      if (!user.pulling || user.pulling !== this || user.grabState !== oldGrabState) return false;
      if (user.intent !== Intent.Grab) {
        user.toChat("<span class='warning'>You must be on grab intent to upgrade your grab further!<span>");
        return false;
      }
    }
    user.grabState++;
    switch (user.grabState) {
      case GRAB_AGGRESSIVE:
        if (user.hasTrait(Trait.Pacifism)) this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} firmly grips ${escapeHtml(this.name)}!</span>`, `<span class='danger'>${escapeHtml(user.name)} firmly grips you!</span>`);
        else {
          this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} grabs ${escapeHtml(this.name)} aggressively!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} grabs you aggressively!</span>`);
          this.dropAllHeld();
        }
        this.stopPulling();
        log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} grabbed ${this.userkey ?? "npc"}/${this.name} (aggressive grab${user.hasTrait(Trait.Pacifism) ? " (pacifist)" : ""})`);
        break;
      case GRAB_NECK:
        log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} grabbed ${this.userkey ?? "npc"}/${this.name} (neck grab)`);
        this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} grabs ${escapeHtml(this.name)} by the neck!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} grabs you by the neck!</span>`);
        // we fall down
        this.updateMobility();
        if (!this.buckledTo && !this.density && user.loc) this.step(dirTo(this.x, this.y, user.x, user.y));
        break;
      case GRAB_KILL:
        log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} strangled ${this.userkey ?? "npc"}/${this.name} (kill grab)`);
        this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} is strangling ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} is strangling you!</span>`);
        this.updateMobility();
        if (!this.buckledTo && !this.density && user.loc) this.step(dirTo(this.x, this.y, user.x, user.y));
        break;
    }
    user.setPullOffsets(this, user.grabState);
    return true;
  }

  /** set_pull_offsets(): the pulled mob turns to face us and shifts towards us, further the tighter the grip */
  /** The way we faced before the step under way, for the trail Move() leaves */
  private preMoveDir = 0;
  override step(dir: number, ignoreAnchored = false): boolean {
    this.preMoveDir = this.dir;
    return super.step(dir, ignoreAnchored);
  }

  /** Move(): dragged along the floor while hurt, a chance in proportion to the brute damage of leaving a trail */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.lying && !this.buckledTo && prob((this.getBruteLoss() * 200) / this.maxHealth)) this.makeTrail(this.getTurf(), oldLoc, this.preMoveDir);
  }

  /** makeTrail(): blood smeared from `start` toward where we went (objects/cleanables.ts) */
  makeTrail(targetTurf: Turf | null, start: Atom | null, direction: number) {
    world.events.emit("makeTrail", this, targetTurf, start, direction);
  }

  /** get_standard_pixel_x_offset() and get_standard_pixel_y_offset(): where we are drawn on our tile */
  getStandardPixelXOffset(_lying = 0): number {
    return Number(initial(this.type, "pixelX") ?? 0);
  }
  getStandardPixelYOffset(_lying = 0): number {
    return Number(initial(this.type, "pixelY") ?? 0);
  }

  /** getTrail(): light trails, heavy ones past three hundred brute */
  getTrail(): string {
    return this.getBruteLoss() < 300 ? pick(["ltrails_1", "ltrails_2"]) : pick(["trails_1", "trails_2"]);
  }

  override setPullOffsets(M: Living, grabState = GRAB_PASSIVE) {
    // don't make them change direction or offset them if they're buckled into something
    if (M.buckledTo) return;
    const offset = grabState === GRAB_PASSIVE ? GRAB_PIXEL_SHIFT_PASSIVE : grabState === GRAB_AGGRESSIVE ? GRAB_PIXEL_SHIFT_AGGRESSIVE : GRAB_PIXEL_SHIFT_NECK;
    M.dir = dirTo(M.x, M.y, this.x, this.y);
    if (M.dir === 1) [M.pixelX, M.pixelY] = [0, offset];
    else if (M.dir === 2) [M.pixelX, M.pixelY] = [0, -offset];
    else if (M.dir === 4) {
      M.turnLying(270, 90);
      [M.pixelX, M.pixelY] = [offset, 0];
    } else if (M.dir === 8) {
      M.turnLying(90, 270);
      [M.pixelX, M.pixelY] = [-offset, 0];
    }
  }
  /** Dragged the other way, it lies the other way */
  private turnLying(from: number, to: number) {
    if (this.lying !== from) return;
    this.lying = to;
    this.updateTransform();
    this.lyingPrev = to;
  }

  /** reset_pull_offsets() */
  override resetPullOffsets(M: Living, override = false) {
    if (!override && M.buckledTo) return;
    M.pixelX = 0;
    M.pixelY = 0;
  }

  override stopPulling() {
    if (this.pulling instanceof Living) this.resetPullOffsets(this.pulling);
    this.grabState = GRAB_PASSIVE;
    super.stopPulling();
    this.updateHud();
  }

  /** client/Move(): the checks that can stop a step, confusion that turns it, and the walking cadence */
  override relayMove(direct: number): void {
    const now = Date.now();
    const oldMoveDelay = this.nextStep;
    // Move() can be called several times a tick
    this.nextStep = now + 50;
    if (!this.loc || !direct) return;
    if (this.notransform) return;
    if (this.stat === Stat.Dead) {
      this.ghostize();
      return;
    }
    if (this.incorporealMove) {
      this.processIncorpmove(direct);
      return;
    }
    // remote_control: camera consoles and the like move their eye instead
    const remote = this.remoteControl ?? (this.eye as (Atom & { remoteMove?(user: Mob, dir: number): void }) | null);
    if (remote?.remoteMove) return void remote.remoteMove(this, direct);
    // Watching a camera? Walking snaps your view back to yourself
    if (this.eye && this.eye.isType("/obj/machinery/camera")) {
      this.eye = null;
      return;
    }
    if (this.processGrab()) return;
    if (this.buckledTo) {
      const ride = this.buckledTo as Atom & { drive?(m: Mob, dir: number): boolean };
      ride.drive?.(this, direct);
      return;
    }
    if (!this.canMove()) return;
    if (!this.loc.isTurf()) {
      // In a locker, a mech, a vent: it decides, and can say how long until the next move
      const delay = (this.loc as Atom & { relaymove?(user: Mob, dir: number): unknown }).relaymove?.(this, direct);
      this.nextStep = now + (typeof delay === "number" ? delay : 500);
      return;
    }
    // Process_Spacemove() and anything else with a say (notransform cinematics, holocalls, paralysed legs)
    const pre = { blocked: false };
    world.events.emit("preMove", this, direct, pre);
    if (pre.blocked) return;
    // We are now going to move; a key held through the delay keeps the cadence
    const addDelay = this.movementDelay();
    this.nextStep = oldMoveDelay + (addDelay * MOVEMENT_DELAY_BUFFER_DELTA + MOVEMENT_DELAY_BUFFER) * 100 > now ? oldMoveDelay : now;
    const oldloc = this.loc;
    if (this.confused) {
      let newdir = 0;
      if (this.confused > 40) newdir = pick([...ALL_DIRS]);
      else if (prob(this.confused * 1.5)) newdir = turnDir(direct, pick([90, -90]));
      else if (prob(this.confused * 3)) newdir = turnDir(direct, pick([45, -45]));
      if (newdir) direct = newdir;
    }
    const n = (oldloc as Turf).getStep(direct);
    const moved = this.step(direct);
    // Diagonal steps take twice as long
    const delay = direct & (direct - 1) && this.loc === n ? addDelay * 2 : addDelay;
    this.nextStep += delay * 100;
    this.glideMs = Math.max(50, this.nextStep - now);
    if (moved && this.throwing) this.throwing.finalize(false);
    for (const O of this.userMovementHooks) O.interceptUserMove(direct, this, n, oldloc);
    // Walking backwards while dragging something heavy
    const P = this.pulling;
    if (P && !(P instanceof Mob) && P.density) this.dir = turnDir(this.dir, 180);
  }

  /** Process_Grab(): someone's grip stops the step, or the step is a struggle against it */
  processGrab(): boolean {
    const puller = this.pulledBy as Living | null;
    if (!puller) return false;
    // Don't autoresist passive grabs if we're grabbing them too
    if (puller === this.pulling && puller.grabState === GRAB_PASSIVE) return false;
    if (this.incapacitated(true)) {
      this.nextStep = Date.now() + 1000;
      return true;
    }
    if (this.restrained(true)) {
      this.nextStep = Date.now() + 1000;
      this.toChat("<span class='warning'>You're restrained! You can't move!</span>");
      return true;
    }
    return this.resistGrab(true);
  }

  /** resist_grab(): false when we broke free. Resting or TRAIT_GRABWEAKNESS counts as one grab state higher */
  resistGrab(movingResist = false): boolean {
    const puller = this.pulledBy as Living;
    const weak = this.resting || this.hasTrait(Trait.GrabWeakness);
    if (!puller.grabState && !weak) {
      puller.stopPulling();
      return false;
    }
    let altered = puller.grabState;
    if (weak && puller.grabState < GRAB_KILL) altered++;
    const chance = Math.max(BASE_GRAB_RESIST_CHANCE / altered - Math.sqrt((this.getStaminaLoss() + this.getBruteLoss() / 2) * (3 - altered)), 0);
    if (prob(chance)) {
      this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} has broken free of ${escapeHtml(puller.name)}'s grip!</span>`);
      log(LogCategory.Attack, `${puller.userkey ?? "npc"}/${puller.name} had their grab broken by ${this.userkey ?? "npc"}/${this.name}`);
      puller.stopPulling();
      return false;
    }
    this.adjustStaminaLoss(rand(8, 15));
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} struggles as they fail to break free of ${escapeHtml(puller.name)}'s grip!</span>`);
    if (movingResist && this.client) this.nextStep = Date.now() + 2000;
    return true;
  }

  /** Process_Incorpmove(): through walls, by the mode's rules */
  processIncorpmove(direct: number) {
    const mobloc = this.getTurf();
    if (!mobloc) return;
    switch (this.incorporealMove) {
      case IncorporealMove.Basic: {
        const T = mobloc.getStep(direct);
        if (T) this.forceMove(T);
        this.dir = direct;
        break;
      }
      case IncorporealMove.Shadow: {
        if (prob(50)) {
          if (![NORTH, SOUTH, EAST, WEST].includes(direct)) return;
          const [dx, dy] = dirOffset(direct);
          // Two tiles at once, unless that's off the map
          const target = world.turfAt(mobloc.x + dx * 2, mobloc.y + dy * 2, mobloc.z);
          if (!target) return;
          this.forceMove(target);
          // Only two trailing shadows
          for (const T of getLine(mobloc, target).slice(0, 2)) world.spawn("/obj/effect/temp_visual/dir_setting/ninja/shadow", T, { dir: this.dir });
        } else {
          world.spawn("/obj/effect/temp_visual/dir_setting/ninja/shadow", mobloc, { dir: this.dir });
          const T = mobloc.getStep(direct);
          if (T) this.forceMove(T);
        }
        this.dir = direct;
        break;
      }
      case IncorporealMove.Jaunt: {
        // Blocked by salt piles, holy water and NOJAUNT turfs
        const stepTurf = mobloc.getStep(direct);
        if (stepTurf) {
          const salt = stepTurf.contents.find((c) => c.isType("/obj/effect/decal/cleanable/food/salt"));
          if (salt) {
            this.toChat(`<span class='warning'>${escapeHtml(salt.name)} bars your passage!</span>`);
            if (this.isType("/mob/living/simple_animal/revenant")) {
              const R = this as unknown as { reveal(time: number): void; revenantStun(time: number): void };
              R.reveal(20);
              R.revenantStun(20);
            }
            return;
          }
          if (stepTurf.flags1 & NOJAUNT_1) return void this.toChat("<span class='warning'>Some strange aura is blocking the way.</span>");
          if (stepTurf.contents.some((c) => c.isType("/obj/effect/blessing"))) return void this.toChat("<span class='warning'>Holy energies block your path!</span>");
          this.forceMove(stepTurf);
        }
        this.dir = direct;
        break;
      }
    }
    this.glideMs = 100;
    this.nextStep = Date.now() + 100;
  }

  /** can_be_held: whether this can be picked up and held */
  canBeHeld = false;

  /**
   * mobility_flags & (MOBILITY_USE | MOBILITY_PICKUP | MOBILITY_STORAGE), update_mobility()'s canitem: awake (soft crit
   * counts), not stunned, paralyzed, choked or restrained, and with an arm
   */
  get mobilityItem(): boolean {
    const now = Date.now();
    const conscious = this.unconsciousUntil <= now && this.sleepingUntil <= now && (this.stat === Stat.Conscious || this.stat === Stat.SoftCrit) && !this.hasTrait(Trait.DeathComa);
    const chokehold = !!this.pulledBy && (this.pulledBy as Living).grabState >= GRAB_NECK;
    return this.paralyzedUntil <= now && this.stunnedUntil <= now && conscious && !chokehold && !this.restrained() && this.getNumArms() > 0;
  }

  /**
   * mobility_flags & MOBILITY_MOVE, update_mobility()'s canmove: awake (soft crit counts unless pulled), not stunned,
   * paralyzed, immobilized, buckled, choked, frozen or in stasis, and with an arm or a leg
   */
  get mobilityMove(): boolean {
    if (this.mobilityMoveCleared) return false;
    const now = Date.now();
    const softcrit = this.stat === Stat.SoftCrit;
    const conscious = this.unconsciousUntil <= now && this.sleepingUntil <= now && (this.stat === Stat.Conscious || softcrit) && !this.hasTrait(Trait.DeathComa);
    const chokehold = !!this.pulledBy && (this.pulledBy as Living).grabState >= GRAB_NECK;
    return this.immobilizedUntil <= now && this.stunnedUntil <= now && conscious && this.paralyzedUntil <= now && !this.buckledTo && (!softcrit || !this.pulledBy) && !chokehold && !this.hasTrait("frozen" as Trait) && !this.stasisFrom && (this.getNumArms() > 0 || this.getLegIgnore() || this.getNumLegs() > 0);
  }

  /** singularity_act(): gibbed, and worth twenty */
  override singularityAct(): number {
    // Oh that's where the clown ended up!
    investigateLog(this, `(${keyName(this)}) has been consumed by the singularity.`, InvestigateSubject.Singulo);
    this.gib();
    return 20;
  }

  /** check_limb_hit(): the zone a projectile's hit message names, if this has limbs */
  checkLimbHit(hitZone: string): string | null {
    return this.hasLimbs ? hitZone : null;
  }

  /** on_hit(): a projectile hit this (/mob/living/carbon/human hands it to the species) */
  onHit(_P: import("../combat/weapons").Projectile) {}

  /** mobility_flags & MOBILITY_UI: not lying, restrained or incapacitated */
  get mobilityUi(): boolean {
    return !this.lying && !this.restrained() && !this.incapacitated();
  }

  /** canUseTopic(): not incapacitated, near enough when it must be, and dextrous unless it needn't be */
  canUseTopic(M: Atom, beClose = false, noDextery = false, _noTk = false): boolean {
    if (this.incapacitated()) {
      this.toChat("<span class='warning'>You can't do that right now!</span>");
      return false;
    }
    if (beClose && !inRange(M, this, 1)) {
      this.toChat("<span class='warning'>You are too far away!</span>");
      return false;
    }
    if (!noDextery) {
      this.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return false;
    }
    return true;
  }

  /** stripPanelUnequip(): over the item's strip delay, unless it's stuck on; the window refreshes either way */
  override async stripPanelUnequip(what: Item, who: Mob, slot: string, hand: number | null): Promise<void> {
    if (!what.canStrip(this, who)) {
      this.toChat(`<span class='warning'>You can't remove ${theName(what.name)}, it appears to be stuck!</span>`);
      return;
    }
    who.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} tries to remove ${escapeHtml(who.name)}'s ${escapeHtml(what.name)}.</span>`, `<span class='userdanger'>${escapeHtml(this.name)} tries to remove your ${escapeHtml(what.name)}.</span>`);
    world.events.emit("touched", what, this, null);
    if ((await this.doMob(who, what.stripDelay)) && !what.destroyed && this.adjacent(who)) {
      if (hand !== null) {
        if (what === who.held[hand] && what.doStrip(this, who)) logStrip(this, who, `stripped ${what.name} off`);
      } else if (what === who.getSlot(slot) && what.doStrip(this, who)) logStrip(this, who, `stripped ${what.name} off`);
    }
    // update inventory window
    if (this.adjacent(who)) who.showInv(this);
    else closeUIFor(this, who);
  }

  /** stripPanelEquip(): what we hold goes on them over its equip delay, if it fits there */
  override async stripPanelEquip(who: Mob, slot: string, hand: number | null): Promise<void> {
    const what = this.getActiveHeld();
    if (what && what.itemFlags & NODROP) {
      this.toChat(`<span class='warning'>You can't put ${theName(what.name)} on ${escapeHtml(who.name)}, it's stuck to your hand!</span>`);
      return;
    }
    if (!what) return;
    const finalWhere = hand !== null ? "hands" : slot;
    if (!who.canEquip(what, finalWhere, true) || !what.mobCanEquip(who, finalWhere)) {
      this.toChat(`<span class='warning'>${capitalize(theName(what.name))} doesn't fit in that place!</span>`);
      return;
    }
    who.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} tries to put ${escapeHtml(what.name)} on ${escapeHtml(who.name)}.</span>`, `<span class='notice'>${escapeHtml(this.name)} tries to put ${escapeHtml(what.name)} on you.</span>`);
    if ((await this.doMob(who, what.equipDelayOther)) && !what.destroyed && this.adjacent(who) && who.canEquip(what, finalWhere, true) && what.mobCanEquip(who, finalWhere)) {
      // temporarilyRemoveItemFromInventory()
      if (this.unequip(what) !== null) {
        if (hand !== null) {
          // put_in_hand() takes it from the floor beneath them, where it stays if the hand won't
          what.forceMove(who.getTurf());
          who.putInHand(what, hand);
        } else who.equipToSlot(what, slot, true);
      }
    }
    // update inventory window
    if (this.adjacent(who)) who.showInv(this);
    else closeUIFor(this, who);
  }

  /** MouseDrop(): something that can be held drags itself onto someone next to it to be picked up */
  mouseDragTo(over: Atom, user: Mob): boolean {
    if (!(over instanceof Living) || !(user instanceof Living)) return false;
    if (!over.adjacent(this) || user !== this || !this.canUseTopic(over)) return false;
    if (!this.canBeHeld) return false;
    void this.mobTryPickup(over);
    return true;
  }

  /** mob_pickup(): how this goes into someone's hands; nothing for most */
  mobPickup(_L: Living): void {}

  /** mob_try_pickup(): a human with a free hand scoops it up over two seconds, if it isn't buckled */
  async mobTryPickup(user: Living): Promise<boolean> {
    if (!user.isType("/mob/living/carbon/human")) return false;
    if (user.getActiveHeld()) {
      user.toChat("<span class='warning'>Your hands are full!</span>");
      return false;
    }
    if (this.buckledTo) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is buckled to something!</span>`);
      return false;
    }
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts trying to scoop up ${escapeHtml(this.name)}!</span>`);
    if (!(await user.doAfter(20, this))) return false;
    this.mobPickup(user);
    return true;
  }

  /** world.time before which a buckle or restraint can't be resisted again (last_special) */
  lastSpecial = 0;

  /** can_resist(): off cooldown and not incapacitated by anything but restraints */
  canResist(): boolean {
    return !(this.nextMove > Date.now() || this.incapacitated(true));
  }

  /** The resist verb: break a grab, get unbuckled, out of a container, stop, drop and roll, or out of restraints */
  resist() {
    if (!this.canResist()) return;
    this.changeNextMove(CLICK_CD_RESIST);
    // COMSIG_LIVING_RESIST: things that hold you in their own way (the brass skewer) get first say
    const held = { handled: false };
    world.events.emit("resist", this, held);
    if (held.handled) return;
    // resisting grabs (as if it helps anyone...)
    if (!this.restrained(true) && this.pulledBy) {
      log(LogCategory.Attack, `${this.userkey ?? "npc"}/${this.name} resisted the grab of ${this.pulledBy.name}`);
      this.resistGrab();
      return;
    }
    const now = Date.now();
    // unbuckling yourself
    if (this.buckledTo && this.lastSpecial <= now) this.resistBuckle();
    // Breaking out of a container (Locker, sleeper, cryo...)
    else if (this.loc instanceof Obj) (this.loc as Obj & { containerResist?(m: Living): void }).containerResist?.(this);
    else if (this.canMove()) {
      // stop, drop, and roll
      if (this.onFire) void this.resistFire();
      // trying to remove cuffs
      else if (this.lastSpecial <= now) this.resistRestraints();
    }
  }

  /** resist_buckle() */
  resistBuckle() {
    this.buckledTo?.userUnbuckleMob(this, this);
  }
  /** resist_fire(): only carbons can roll it out */
  async resistFire(): Promise<void> {}
  /** resist_restraints() */
  resistRestraints() {}

  // ---- hud ----
  override hudData(): HudPacket {
    return {
      kind: "simple",
      intent: this.intent,
      health: this.healthHud(),
      pulling: !!this.pulling,
      resting: this.resting,
      zone: this.zoneSelected,
      moveIntent: this.moveIntent,
      actions: this.actionButtons(),
      screenObjs: this.providedScreenObjs(),
    };
  }

  /** Screen objects other modules put on the hud (the changeling's chemical and sting displays) */
  static readonly screenObjProviders: ScreenObjProvider[] = [];
  providedScreenObjs(): ScreenObj[] {
    return Living.screenObjProviders.flatMap((provider) => provider.objects(this));
  }
  override useAction(id: string) {
    if (this.canClick() && Living.screenObjProviders.some((provider) => provider.click?.(this, id))) return;
    super.useAction(id);
  }

  /** set by game/status_effects.ts: carbon/hypnosis_vulnerable() */
  static hypnosisVulnerable: ((m: Living) => boolean) | null = null;
  /** hal_screwyhud: what a lying health HUD says (hallucinations, the hypochondriac trauma, painkillers) */
  screwyHud: Screwyhud = "";
  healthHud(shownHealthAmount = 0): { state: string; value: number } {
    if (!shownHealthAmount) shownHealthAmount = this.health;
    if (this.screwyHud === "crit" && this.stat !== Stat.Dead) return { state: "health6", value: 0 };
    if (this.screwyHud === "dead") return { state: "health7", value: 0 };
    if (this.screwyHud === "healthy" && this.stat !== Stat.Dead) return { state: "health0", value: 100 };
    if (this.stat === Stat.Dead) return { state: "health7", value: 0 };
    const pct = (shownHealthAmount / this.maxHealth) * 100;
    const n = pct >= 100 ? 0 : pct > 80 ? 1 : pct > 60 ? 2 : pct > 40 ? 3 : pct > 20 ? 4 : pct > 0 ? 5 : 6;
    return { state: `health${n}`, value: Math.round(pct) };
  }

  override statTabs() {
    const tabs = super.statTabs();
    return tabs;
  }

  override examine(user: Mob) {
    const lines = super.examine(user);
    if (this.stat !== Stat.Dead) {
      if (this.getBruteLoss() >= 25) lines.push(`<span class='warning'>${this.theyAre()} ${this.getBruteLoss() >= 50 ? "<b>severely</b> " : ""}bruised.</span>`);
      if (this.getFireLoss() >= 25) lines.push(`<span class='warning'>${this.theyAre()} ${this.getFireLoss() >= 50 ? "<b>severely</b> " : ""}burned.</span>`);
      if (this.onFire) lines.push(`<span class='warning'>${this.theyAre()} on fire!</span>`);
      if (this.stat === Stat.Unconscious || this.stat === Stat.SoftCrit) lines.push(`${this.theyAre()} isn't responding to anything around them and seems to be asleep.`);
    }
    return lines;
  }

  theyAre() {
    return "It is";
  }

  /** The forensics component's blood_DNA on the mob itself, as bloody hands leave it (game/forensics.ts) */
  static bloodDnaOnBody: (L: Living) => boolean = () => false;

  /** movespeed_modification: what speeds this mob up or slows it down, by id */
  movespeedModifiers = new Map<string, MovespeedModifier>();
  /** drag_slowdown: dragging someone who's down is slow going */
  dragSlowdown = true;

  /** playsound_local(): a sound only this mob hears */
  playSoundLocal(file: string, volume = 100) {
    this.client?.sendSound({ file, volume });
  }

  /** add_movespeed_modifier(): how much is added to the movement delay, and which ways of moving it counts for */
  addMovespeedModifier(id: string, slowdown: number, when: Omit<MovespeedModifier, "slowdown"> = {}) {
    this.movespeedModifiers.set(id, { slowdown, ...when });
  }
  /** remove_movespeed_modifier() */
  removeMovespeedModifier(id: string) {
    this.movespeedModifiers.delete(id);
  }
  /** ignore_slowdown() */
  ignoreSlowdown(source: string) {
    this.traits.add(Trait.IgnoreSlowdown, source);
  }
  /** unignore_slowdown() */
  unignoreSlowdown(source: string) {
    this.traits.delete(Trait.IgnoreSlowdown, source);
  }

  /** update_movespeed(): walking or running, the config's say about this type, the floor, whoever is being dragged and
   *  the modifiers. Of the modifiers in conflict with each other only the strongest counts */
  override movementDelay() {
    let d = this.moveIntent === "walk" ? gameOptions.walkDelay : gameOptions.runDelay;
    const config = gameOptions.multiplicativeMovespeed.findLast(([type]) => this.isType(type));
    if (config) d += config[1];
    // update_turf_movespeed()
    if (this.loc?.isType("/turf/open") && !(this.movementType & MovementType.Flying)) d += (this.loc as Turf).slowdown;
    // update_pull_movespeed()
    const L = this.pulling;
    if (L instanceof Living && this.dragSlowdown && L.lying && !L.buckledTo && this.grabState < GRAB_AGGRESSIVE) d += PULL_PRONE_SLOWDOWN;
    const conflicts = new Map<string, number>();
    for (const { slowdown, movetypes = ~0, blacklistedMovetypes = 0, conflict } of this.movespeedModifiers.values()) {
      if (!(movetypes & this.movementType) || blacklistedMovetypes & this.movementType) continue;
      if (!conflict) d += slowdown;
      else if (Math.abs(conflicts.get(conflict) ?? 0) < Math.abs(slowdown)) conflicts.set(conflict, slowdown);
    }
    for (const slowdown of conflicts.values()) d += slowdown;
    return d;
  }
}

function zoneText(zone: string) {
  const names: Record<string, string> = {
    head: "in the head ", chest: "in the chest ", groin: "in the groin ", eyes: "in the eyes ", mouth: "in the mouth ",
    l_arm: "in the left arm ", r_arm: "in the right arm ", l_leg: "in the left leg ", r_leg: "in the right leg ",
  };
  return names[zone] ?? "";
}

registerType("/mob/living", Living);
void rand;

/** log_combat() for the strip panel */
function logStrip(user: Mob, target: Mob, what: string) {
  log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} ${what} ${target.userkey ?? "npc"}/${target.name}`);
}
