// /obj - things that aren't mobs or turfs. Tables, items, machines, effects, the lot
import { Movable, MOVE_FORCE_CRUSH_RATIO, type ThrownThing } from "./movable";
import type { Mob } from "./mob";
import type { Item } from "./item";
import { escapeHtml } from "./atom";
import { COMBAT_MESSAGE_RANGE, type Atom, type BulletAct } from "./atom";
import type { Projectile } from "../game/combat/weapons";
import { turnAround } from "@vmstation/shared";
import type { Mecha } from "../game/mecha/mecha";
import { dirTo, type Overlay } from "@vmstation/shared";
import { initial } from "./typetree";
import type { Trait } from "./traits";
import { STAGE_FIVE } from "./singularity_stage";
import { world } from "./world";
import { CLICK_CD_MELEE, Intent } from "./mob";

/** What obj/attack_animal() reads off a simple animal */
export interface AnimalAttacker extends Mob {
  meleeDamageLower: number;
  meleeDamageUpper: number;
  meleeDamageType: string;
  objDamage: number;
  environmentSmash: number;
  friendlyVerb: string;
  /** armour_penetration */
  armourPenetration: number;
}

export type ArmorType = "melee" | "bullet" | "laser" | "energy" | "bomb" | "bio" | "rad" | "fire" | "acid" | "magic";

// Resistance flags from tg's __DEFINES/obj_flags.dm
export const LAVA_PROOF = 1;
export const FIRE_PROOF = 2;
export const FLAMMABLE = 4;
export const ON_FIRE = 8;
export const UNACIDABLE = 16;
export const ACID_PROOF = 32;
export const INDESTRUCTIBLE = 64;
export const FREEZE_PROOF = 128;

/** The armour datum's ratings */
export const ARMOR_RATINGS: readonly ArmorType[] = ["melee", "bullet", "laser", "energy", "bomb", "bio", "rad", "fire", "acid"];
/** GLOB.fire_overlay */
export const FIRE_OVERLAY: Overlay = { icon: "icons/effects/fire", state: "fire" };
/** GLOB.acid_overlay */
export const ACID_OVERLAY: Overlay = { icon: "icons/effects/effects", state: "acid" };

// obj_flags
export const EMAGGED = 1;
export const IN_USE = 2;
export const CAN_BE_HIT = 4;
export const BEING_SHOCKED = 8;
export const DANGEROUS_POSSESSION = 16;
export const ON_BLUEPRINTS = 32;
export const UNIQUE_RENAME = 64;
export const USES_TGUI = 128;
export const FROZEN = 256;
/** IMMUTABLE_SLOW: players can't change its slowdown (speed potions) */
export const IMMUTABLE_SLOW = 1 << 10;
/** GLOB.bitfields["obj_flags"]: their names on the maps */
const OBJ_FLAG_NAMES: Readonly<Record<string, number>> = {
  EMAGGED, IN_USE, CAN_BE_HIT, BEING_SHOCKED, DANGEROUS_POSSESSION, ON_BLUEPRINTS, UNIQUE_RENAME, USES_TGUI, FROZEN,
};

/** tesla_flags (__DEFINES/flags.dm) */
export const TESLA_MACHINE_EXPLOSIVE = 1 << 0;
export const TESLA_ALLOW_DUPLICATES = 1 << 1;
export const TESLA_OBJ_DAMAGE = 1 << 2;
export const TESLA_MOB_DAMAGE = 1 << 3;
export const TESLA_MOB_STUN = 1 << 4;
/** TESLA_DEFAULT_FLAGS: ALL */
export const TESLA_DEFAULT_FLAGS = 0xffffff;
export const TESLA_FUSION_FLAGS = TESLA_OBJ_DAMAGE | TESLA_MOB_DAMAGE | TESLA_MOB_STUN;

/** NODECONSTRUCT_1: can't be taken apart */
export const NODECONSTRUCT_1 = 1 << 7;
/** flags_1 CHECK_RICOCHET_1: projectiles check for a ricochet when they hit it */
export const CHECK_RICOCHET_1 = 1 << 4;
/** default_unfasten_wrench() results */
export const CANT_UNFASTEN = 0;
export const FAILED_UNFASTEN = 1;
export const SUCCESSFUL_UNFASTEN = 2;

/** What a hulk shouts as it smashes something solid */
export const HULK_SHOUTS = [";RAAAAAAAARGH!", ";HNNNNNNNNNGGGGGGH!", ";GWAAAAAAAARRRHHH!", "NNNNNNNNGGGGGGGGHH!", ";AAAAAAARRRGH!"];

/** The objs whose singularity_pull() just returns: effects that aren't really there, the singularity's own
 *  particles, the emitter beam (don't want the emitters to miss), and the immovable gates and arches */
const SINGULARITY_PULL_IGNORED = [
  "/obj/docking_port", "/obj/effect/abstract", "/obj/effect/accelerated_particle", "/obj/effect/beam", "/obj/effect/bump_teleporter",
  "/obj/effect/chronos_cam", "/obj/effect/clockwork/city_of_cogs_rift", "/obj/effect/clockwork/general_marker", "/obj/effect/clockwork/judicial_marker",
  "/obj/effect/clockwork/overlay", "/obj/effect/clockwork/servant_blocker", "/obj/effect/clockwork/spatial_gateway", "/obj/effect/countdown",
  "/obj/effect/cross_action", "/obj/effect/dummy", "/obj/effect/ebeam", "/obj/effect/extraction_holder", "/obj/effect/forcefield", "/obj/effect/gateway",
  "/obj/effect/hallucination", "/obj/effect/hotspot", "/obj/effect/immortality_talisman", "/obj/effect/immovablerod", "/obj/effect/landmark",
  "/obj/effect/light_emitter", "/obj/effect/nettingportal", "/obj/effect/overlay", "/obj/effect/portal", "/obj/effect/proc_holder", "/obj/effect/projectile",
  "/obj/effect/rend", "/obj/effect/snare", "/obj/effect/sound_emitter", "/obj/effect/step_trigger", "/obj/effect/temp_visual",
  "/obj/item/projectile/beam/emitter", "/obj/structure/chrono_field", "/obj/structure/destructible/clockwork/massive", "/obj/structure/necropolis_arch",
  "/obj/structure/necropolis_gate", "/obj/structure/opacity_blocker", "/obj/structure/stone_tile",
];

/**
 * text2access(): splittext on ";" and text2num each piece. text2num reads the leading number, so a mapper's
 * "200,201" gives 200 as in DM.
 */
function text2access(text: string): number[] {
  return String(text).split(";").map((p) => parseFloat(p)).filter((n) => n > 0);
}

export class Obj extends Movable {
  /** setAnchored() */
  setAnchored(v: boolean) {
    this.anchored = v;
  }
  /** obj/buckle_mob(): whoever is buckled to something burning catches fire */
  override buckleMob(M: Mob, force = false, checkLoc = true, user: Mob | null = null): boolean {
    if (!super.buckleMob(M, force, checkLoc, user)) return false;
    if (this.resistanceFlags & ON_FIRE) {
      const L = M as Mob & { adjustFireStacks(n: number): void; igniteMob(): void };
      L.adjustFireStacks(1);
      L.igniteMob();
    }
    return true;
  }
  /** ADD_TRAIT()/REMOVE_TRAIT() on an object: each trait with the sources that gave it */
  private objTraits: Map<Trait, Set<string>> | null = null;
  /** ADD_TRAIT(src, trait, source) */
  addTrait(trait: Trait, source: string) {
    this.objTraits ??= new Map();
    let sources = this.objTraits.get(trait);
    if (!sources) this.objTraits.set(trait, (sources = new Set()));
    sources.add(source);
  }
  /** REMOVE_TRAIT(src, trait, source) */
  removeTrait(trait: Trait, source: string) {
    const sources = this.objTraits?.get(trait);
    if (!sources) return;
    sources.delete(source);
    if (!sources.size) this.objTraits!.delete(trait);
  }
  /** HAS_TRAIT(src, trait) */
  hasTrait(trait: Trait): boolean {
    return !!this.objTraits?.has(trait);
  }
  override type = "/obj";

  /** singularity_pull(): loose objs slide toward it, and from STAGE_FIVE anchored ones too */
  override singularityPull(S: Atom, currentSize: number) {
    if (SINGULARITY_PULL_IGNORED.some((p) => this.isType(p))) return;
    super.singularityPull(S, currentSize);
    if (!this.anchored || currentSize >= STAGE_FIVE) this.stepTowards(S);
  }

  objFlags = CAN_BE_HIT;
  /** set_obj_flags: flags to set or clear ("EMAGGED;!CAN_BE_HIT"), for the maps */
  setObjFlags: string | null = null;
  /** renamedByPlayer: a pen gave it its name */
  renamedByPlayer = false;
  /** current_skin: has it been reskinned? */
  currentSkin: string | null = null;
  /** unique_reskin: the skins it can be given, by name, as icon states */
  uniqueReskin: Record<string, string> | null = null;
  /** input() for reskin_obj(): set by game/input.ts */
  static chooseSkin: (M: Mob, title: string, options: string[]) => Promise<string | null> = async () => null;

  override examine(user: Mob): string[] {
    const l = super.examine(user);
    if (this.objFlags & UNIQUE_RENAME) l.push("<span class='notice'>Use a pen on it to rename it or change its description.</span>");
    if (this.uniqueReskin && !this.currentSkin) l.push("<span class='notice'>Alt-click it to reskin it.</span>");
    return l;
  }

  override altClick(user: Mob) {
    super.altClick(user);
    if (this.uniqueReskin && !this.currentSkin && (user as Mob & { canUseTopic?(A: Atom, beClose?: boolean, noDextery?: boolean): boolean }).canUseTopic?.(this, true, true)) void this.reskinObj(user);
  }

  /** reskin_obj(): pick one of the skins, once */
  async reskinObj(M: Mob) {
    if (!this.uniqueReskin || !Object.keys(this.uniqueReskin).length) return;
    M.toChat(`<b>Reskin options for ${escapeHtml(this.name)}:</b>`);
    for (const V of Object.keys(this.uniqueReskin)) M.toChat(`${escapeHtml(V)}: <span class='reallybig'><span data-icon='${escapeHtml(this.icon ?? "")}' data-state='${escapeHtml(this.uniqueReskin[V])}'></span></span>`);
    const choice = await Obj.chooseSkin(M, `Warning, you can only reskin ${this.name} once!`, Object.keys(this.uniqueReskin));
    if (!this.destroyed && choice && !this.currentSkin && !M.incapacitated() && M.adjacent(this)) {
      if (!this.uniqueReskin[choice]) return;
      this.currentSkin = choice;
      this.iconState = this.uniqueReskin[choice];
      this.updateIcon();
      M.toChat(`${escapeHtml(this.name)} is now skinned as '${escapeHtml(choice)}.'`);
    }
  }
  /** make_frozen_visual(): freon frosts things over. The original tints with a colour matrix; the client takes one colour */
  makeFrozenVisual() {
    if (this.resistanceFlags & FREEZE_PROOF) return;
    if (this.objFlags & FROZEN) return;
    this.name = `frozen ${this.name}`;
    this.color = "#60A2A8";
    this.alpha -= 25;
    this.objFlags |= FROZEN;
  }
  /** make_unfrozen() */
  makeUnfrozen() {
    if (!(this.objFlags & FROZEN)) return;
    this.name = this.name.replace("frozen ", "");
    this.color = null;
    this.alpha += 25;
    this.objFlags &= ~FROZEN;
  }
  maxIntegrity = 500;
  objIntegrity = -1;
  integrityFailure = 0;
  armor: Partial<Record<ArmorType, number>> | null = null;
  /** level: 1 for things laid under the floor, which fire can't reach while it's intact */
  level = 2;
  /** hide(): called by the turf's levelupdate() when its floor is put down or taken up */
  hide(_intact: boolean) {}
  /** acid_level: how much acid is on it */
  acidLevel = 0;
  /** SSfire_burning.processing: what's on fire */
  static readonly burning = new Set<Obj>();
  /** SSacid.processing: what has acid on it */
  static readonly acidProcessing = new Set<Obj>();
  /** At what brute force do hits even register */
  damageDeflection = 0;
  /** What this is made of, path -> amount. Used by recycling and autolathes */
  materials: Record<string, number> | null = null;
  /** custom_materials from the typetree, until atom/Initialize() applies them (game/materials.ts) */
  customMaterials: Record<string, number> | null = null;
  /** material_flags: MATERIAL_NO_COLOR */
  materialFlags = 0;
  /** game/materials.ts: atom/Initialize()'s set_custom_materials() */
  static initCustomMaterials: ((o: Obj) => void) | null = null;
  /** access lists. Strings like "45" from map data or ACCESS_ defines */
  reqAccess: number[] | null = null;
  reqOneAccess: number[] | null = null;
  reqAccessTxt = "0";
  reqOneAccessTxt = "0";
  /** Stuff like "can be used while buckled" */
  interactionFlagsAtom = 0;
  hitSound: string | null = null;
  /** How this thing talks when it talks. "beeps", "states" etc */
  verbSay = "beeps";

  override initialize() {
    super.initialize();
    if (this.customMaterials && Object.keys(this.customMaterials).length) Obj.initCustomMaterials?.(this);
    if (this.objIntegrity < 0) this.objIntegrity = this.maxIntegrity;
    for (const flag of this.setObjFlags?.split(";") ?? []) {
      if (flag.startsWith("!")) this.objFlags &= ~(OBJ_FLAG_NAMES[flag.slice(1)] ?? 0);
      else this.objFlags |= OBJ_FLAG_NAMES[flag] ?? 0;
    }
    // The map gives us req_access_txt = "1;2;3", turn it into real numbers
    if (!this.reqAccess && this.reqAccessTxt && this.reqAccessTxt !== "0") this.reqAccess = text2access(this.reqAccessTxt);
    if (!this.reqOneAccess && this.reqOneAccessTxt && this.reqOneAccessTxt !== "0") this.reqOneAccess = text2access(this.reqOneAccessTxt);
  }

  /** atom/movable/say(): objects that talk (machines, defibs, vending machines), heard as speech: over their heads with
   *  runechat, in the chat as their own line, and by radios in range */
  say(message: string) {
    if (!message) return;
    if (!world.speech) {
      this.audibleMessage(`<span class='game say'><span class='name'>${escapeHtml(this.name)}</span> ${this.verbSay}, "${escapeHtml(message)}"</span>`);
      return;
    }
    world.speech.thingSay(this, message, this.speechSpan ? [this.speechSpan] : [], this.defaultLanguage());
  }

  get emagged() {
    return (this.objFlags & EMAGGED) !== 0;
  }
  set emagged(v: boolean) {
    this.objFlags = v ? this.objFlags | EMAGGED : this.objFlags & ~EMAGGED;
  }

  /** Does this access list let you in? */
  checkAccessList(access: number[]): boolean {
    if (this.emagged) return true;
    const req = this.reqAccess ?? [];
    const one = this.reqOneAccess ?? [];
    if (!req.length && !one.length) return true;
    if (req.some((a) => !access.includes(a))) return false;
    if (one.length && !one.some((a) => access.includes(a))) return false;
    return true;
  }

  /** Does `user` have access? Checks their id card. Silicons always do */
  allowed(user: Mob | null): boolean {
    if (!user) return false;
    // COMSIG_MOB_ALLOWED: something in the mob grants access (an access gland, subdermal ID nanites)
    const out = { granted: false, refused: false };
    world.events.emit("mobAllowed", user, this, out);
    if (out.granted) return true;
    if (out.refused) return false;
    if (user.hasUnlimitedAccess()) return true;
    return this.checkAccessList(user.getAccess());
  }

  /** explosion(), set by game/explosion (engine code can't import it) */
  static explosion: (epicenter: Atom | null, dev: number, heavy: number, light: number, flash?: number | null, adminlog?: boolean, ignorecap?: boolean, flame?: number | null, silent?: boolean, smoke?: boolean) => void = () => {};
  /** tesla_zap(), set by power/singularity.ts */
  static teslaZap: (source: Atom, range: number, power: number, flags: number, shocked: Set<Atom>) => number = () => 0;

  /** tesla_act(): hit by a tesla bolt, it bounces on at half the power */
  teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    this.objFlags |= BEING_SHOCKED;
    const powerBounced = power / 2;
    Obj.teslaZap(this, 3, powerBounced, teslaFlags, shockedTargets);
    this.addTimer(() => this.resetShocked(), 10);
  }

  /** tesla_buckle_check(): whoever is buckled to it takes the shock (only coils and rods call it) */
  teslaBuckleCheck(strength: number) {
    for (const m of [...this.buckledMobs]) {
      const L = m as Movable & { electrocuteAct?(dmg: number, source: Atom, siemens?: number, safety?: boolean, override?: boolean, teslaShock?: boolean): unknown };
      L.electrocuteAct?.(Math.min(Math.max(Math.floor(strength / 400), 10), 90) + Math.floor(Math.random() * 11) - 5, this, 1, false, false, true);
    }
  }

  /** reset_shocked() */
  resetShocked() {
    this.objFlags &= ~BEING_SHOCKED;
  }

  /** singularity_act(): blown apart, then gone */
  override singularityAct(_currentSize = 0, _S: Atom | null = null): number {
    this.exAct(1);
    if (!this.destroyed) this.qdel();
    return 2;
  }

  /** bullet_act(): the hit sound, the message, and the projectile's damage unless its on_hit() already destroyed us */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    this.playSound(P.hitsound, 50, true);
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} is hit by ${P.aName()}!</span>`, undefined, undefined, null, COMBAT_MESSAGE_RANGE);
    // Bullet on_hit effect might have already destroyed this object; run_obj_armor() only lets brute and burn through
    if (!this.destroyed && (P.damageType === "brute" || P.damageType === "fire")) this.takeDamage(P.damage, P.damageType === "fire" ? "burn" : "brute", P.flag as ArmorType, false, turnAround(P.dir), P.armourPenetration);
    return r;
  }

  /** plunger_act(): true when the plunging takes the place of the blow */
  plungerAct(_plunger: Item, _user: Mob, _reinforced: boolean): boolean | Promise<boolean> {
    return false;
  }

  /** attacked_by(): hit with an item. Only witnesses close by and the attacker see a hit message */
  attackedBy(I: Item, user: Mob) {
    if (I.force)
      user.visibleMessage(
        `<span class='danger'>${escapeHtml(user.name)} hits ${escapeHtml(this.name)} with ${escapeHtml(I.name)}!</span>`,
        `<span class='danger'>You hit ${escapeHtml(this.name)} with ${escapeHtml(I.name)}!</span>`,
        undefined,
        user,
        COMBAT_MESSAGE_RANGE,
      );
    if (I.damtype === "brute" || I.damtype === "fire") this.takeDamage(I.force, I.damtype === "fire" ? "burn" : "brute", "melee");
  }

  /** Take damage. Returns how much was actually taken */

  takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true, _attackDir = 0, armourPenetration = 0): number {
    // taking damage after deletion
    if (this.destroyed) return 0;
    // Explosions, fire and acid wear things down silently (they pass sound_effect = 0 in the original)
    if (sound && flag !== "bomb" && flag !== "fire" && flag !== "acid") this.playAttackSound(amount, damageType);
    // Already at nothing: it's being destroyed, and isn't destroyed twice
    if (this.resistanceFlags & INDESTRUCTIBLE || this.objIntegrity <= 0) return 0;
    const dealt = this.runObjArmor(amount, damageType, flag, _attackDir, armourPenetration);
    if (!(dealt > 0)) return 0;
    this.objIntegrity = Math.max(0, this.objIntegrity - dealt);
    if (this.integrityFailure && this.objIntegrity <= this.integrityFailure) this.objBreak();
    if (this.objIntegrity <= 0) this.objDestruction(flag);
    return dealt;
  }

  /** run_obj_armor(): the damage left after deflection and armour; armour penetration takes off the rating, never
   * below a negative rating, and no damage flag means no armour */
  runObjArmor(amount: number, damageType: "brute" | "burn", flag: ArmorType | null, _attackDir = 0, armourPenetration = 0): number {
    if (amount < this.damageDeflection && damageType === "brute") return 0;
    let armor = flag ? (this.armor?.[flag] ?? 0) : 0;
    if (armor) armor = Math.max(Math.min(armor, 0), Math.min(100, armor - armourPenetration));
    // Full armour against an infinite blow is no damage, not NaN
    return armor >= 100 ? 0 : Math.max(0, amount * (1 - armor / 100));
  }

  /** obj_defense.dm mech_melee_attack(): the mech's punch, or its selected equipment's damage, three times over */
  override mechMeleeAttack(M: Mecha): unknown {
    M.doAttackAnimation(this);
    let playSoundeffect = false;
    let mechDamtype: string = M.damtype;
    if (M.selected) {
      mechDamtype = M.selected.damtype;
      playSoundeffect = true;
    } else {
      switch (M.damtype) {
        case "brute":
          this.playSound("sound/weapons/punch4.ogg", 50, true);
          break;
        case "fire":
          this.playSound("sound/items/welder.ogg", 50, true);
          break;
        case "tox":
          this.playSound("sound/effects/spray2.ogg", 50, true);
          return 0;
        default:
          return 0;
      }
    }
    M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} hits ${escapeHtml(this.name)}!</span>`, `<span class='danger'>You hit ${escapeHtml(this.name)}!</span>`);
    // multiplied by 3 so we can hit objs hard but not be overpowered against mobs
    const damageType = mechDamtype === "fire" || mechDamtype === "burn" ? "burn" : "brute";
    return this.takeDamage(M.force * 3, damageType, "melee", playSoundeffect, dirTo(this.x, this.y, M.x, M.y));
  }

  /** hitby(): what's thrown at it does its throwforce in damage */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    super.hitby(AM, skipcatch, hitpush, blocked, TT);
    this.takeDamage(AM.throwforce, "brute", "melee", true);
    return false;
  }

  /** throw_at(): something frozen shatters as it goes */
  override throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force?: number): boolean {
    const thrown = super.throwAt(target, range, speed, thrower, spin, diagonalsFirst, callback, force);
    if (this.objFlags & FROZEN) {
      this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} shatters into a million pieces!</span>`);
      this.qdel();
    }
    return thrown;
  }

  /** force_pushed(): a forceful push always gets past an obj */
  override forcePushed(_pusher: Movable, _force: number, _direction: number): boolean {
    return true;
  }

  /** move_crushed(): crushing past it batters it */
  override moveCrushed(pusher: Movable, force: number, direction: number): boolean {
    this.collisionDamage(pusher, force, direction);
    return true;
  }

  /** collision_damage(): ten points for every multiple of the crushing force beyond what it takes to crush it */
  collisionDamage(_pusher: Movable, force: number, _direction: number) {
    const crush = this.moveResist * MOVE_FORCE_CRUSH_RATIO;
    this.takeDamage(Math.max(0, ((force - crush) / crush) * 10), "brute", null);
  }

  /** hulk_damage(): the damage a hulk's punch does to it, reduced by melee armour */
  hulkDamage() {
    return 150;
  }
  /** attack_hulk(): on harm intent, the hulk smashes it */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    super.attackHulk(user, true);
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} smashes ${escapeHtml(this.name)}!</span>`, `<span class='danger'>You smash ${escapeHtml(this.name)}!</span>`);
    if (this.density) {
      this.playSound("sound/effects/meteorimpact.ogg", 100, true);
      user.say(HULK_SHOUTS[Math.floor(Math.random() * HULK_SHOUTS.length)]);
    } else this.playSound("sound/effects/bang.ogg", 50, true);
    this.takeDamage(this.hulkDamage(), "brute", "melee", false);
    return true;
  }
  /** attack_tk(): anchored things get the unarmed attack, loose ones a telekinetic grab */
  override attackTk(user: Mob) {
    if (user.stat) return;
    if (this.anchored) return super.attackTk(user);
    world.events.emit("attackTkGrab", this, user);
  }

  /** play_attack_sound(): the clang (or glass knock, or squelch) of something getting hit */
  playAttackSound(amount: number, damageType: "brute" | "burn") {
    const f = attackSoundFor(this, amount, damageType);
    if (f) this.playSound(f[0], f[1], true);
  }

  /** modify_max_integrity(): the same share of a new maximum (never destroyed by it), and broken if that's too low */
  modifyMaxIntegrity(newMax: number, canBreak = true, newFailureIntegrity: number | null = null): boolean {
    let currentIntegrity = this.objIntegrity;
    const currentMax = this.maxIntegrity;
    if (currentIntegrity !== 0 && currentMax !== 0) {
      currentIntegrity = Math.max(1, Math.floor((currentIntegrity / currentMax) * newMax));
      this.objIntegrity = currentIntegrity;
    }
    this.maxIntegrity = newMax;
    if (newFailureIntegrity !== null) this.integrityFailure = newFailureIntegrity;
    if (canBreak && this.integrityFailure && currentIntegrity <= this.integrityFailure) {
      this.objBreak();
      return true;
    }
    return false;
  }

  repairDamage(amount: number) {
    this.objIntegrity = Math.min(this.maxIntegrity, this.objIntegrity + amount);
  }

  /** Integrity hit integrityFailure. override for "broken but not gone" states */
  objBreak() {}

  /** obj_destruction(): integrity hit 0; acid melts it, fire burns it, anything else breaks it apart */
  objDestruction(damageFlag: ArmorType | null) {
    world.events.emit("objDestroyed", this, damageFlag);
    if (damageFlag === "acid") this.acidMelt();
    else if (damageFlag === "fire") this.burn();
    else this.deconstruct(false);
  }

  /** acid_act(): acid builds up on it, to three hundred times its strength */
  override acidAct(acidpwr: number, acidVolume: number): boolean {
    if (this.resistanceFlags & UNACIDABLE || !acidVolume) return false;
    if (!this.acidLevel) {
      Obj.acidProcessing.add(this);
      this.addOverlay(ACID_OVERLAY);
    }
    // so we cannot use huge amounts of weak acids to do as well as strong acids.
    const acidCap = acidpwr * 300;
    if (this.acidLevel < acidCap) this.acidLevel = Math.min(this.acidLevel + acidpwr * acidVolume, acidCap);
    return true;
  }

  /**
   * acid_processing(): the acid eats the armour and the thing, then some of it is used up. The original loops over
   * the armour's ratings other than acid and fire, lowering all of them each time
   */
  acidProcessing(): boolean {
    if (!(this.resistanceFlags & ACID_PROOF)) {
      const loss = Math.floor(Math.sqrt(this.acidLevel) * 0.1);
      const armor: Partial<Record<ArmorType, number>> = { ...this.armor };
      for (const armourValue of ARMOR_RATINGS) {
        if (armourValue === "acid" || armourValue === "fire") continue;
        for (const rating of ARMOR_RATINGS) armor[rating] = (armor[rating] ?? 0) - loss;
      }
      this.armor = armor;
      if (Math.random() < 0.33) this.playSound("sound/items/welder.ogg", 150, true);
      this.takeDamage(Math.min(1 + Math.floor(Math.sqrt(this.acidLevel) * 0.3), 300), "burn", "acid", false);
    }
    this.acidLevel = Math.max(this.acidLevel - (5 + 3 * Math.floor(Math.sqrt(this.acidLevel))), 0);
    return this.acidLevel > 0;
  }

  /** acid_melt(): destroyed by acid */
  acidMelt() {
    Obj.acidProcessing.delete(this);
    this.deconstruct(false);
  }

  /** fire_act(): burnt a little (not under an intact floor), and set alight if it's flammable */
  override fireAct(exposedTemperature: number, exposedVolume: number): boolean | void {
    super.fireAct(exposedTemperature, exposedVolume);
    const T = this.loc;
    // fire can't damage things hidden below the floor.
    if (T?.isTurf() && (T as Atom & { intact?: boolean }).intact && this.level === 1) return;
    if (exposedTemperature && !(this.resistanceFlags & FIRE_PROOF)) this.takeDamage(Math.max(0, Math.min(0.02 * exposedTemperature, 20)), "burn", "fire", false);
    if (!(this.resistanceFlags & ON_FIRE) && this.resistanceFlags & FLAMMABLE && !(this.resistanceFlags & FIRE_PROOF)) {
      this.resistanceFlags |= ON_FIRE;
      Obj.burning.add(this);
      this.addOverlay(FIRE_OVERLAY);
      return true;
    }
  }

  /** burn(): destroyed by fire */
  burn() {
    if (this.resistanceFlags & ON_FIRE) Obj.burning.delete(this);
    this.deconstruct(false);
  }

  /** extinguish(): no longer on fire */
  extinguish() {
    if (!(this.resistanceFlags & ON_FIRE)) return;
    this.resistanceFlags &= ~ON_FIRE;
    this.cutOverlay(FIRE_OVERLAY);
    Obj.burning.delete(this);
  }

  /**
   * can_be_unfasten_wrench(): whether it can be (un)secured. Only something on a floor can be secured. Returns
   * SUCCESSFUL_UNFASTEN, FAILED_UNFASTEN or CANT_UNFASTEN.
   */
  canBeUnfastenWrench(user: Mob, silent = false): number {
    const L = this.loc;
    if (!(L?.isType("/turf/open/floor") || L?.isType("/turf/open/indestructible")) && !this.anchored) {
      if (!silent) user.toChat(`<span class='warning'>${escapeHtml(this.name)} needs to be on the floor to be secured!</span>`);
      return FAILED_UNFASTEN;
    }
    return SUCCESSFUL_UNFASTEN;
  }

  /** default_unfasten_wrench(): (un)secure it with a wrench over `time` deciseconds */
  async defaultUnfastenWrench(user: Mob, I: Item, time = 20): Promise<number> {
    if (this.flags1 & NODECONSTRUCT_1 || !I.isTool("wrench")) return CANT_UNFASTEN;
    const can = this.canBeUnfastenWrench(user);
    if (!can || can === FAILED_UNFASTEN) return can;
    if (time) user.toChat(`<span class='notice'>You begin ${this.anchored ? "un" : ""}securing ${escapeHtml(this.name)}...</span>`);
    I.playToolSound(this, 50);
    const prevAnchored = this.anchored;
    // As long as it stays as anchored as it was and can still be secured
    if (await I.useTool(this, user, time, 0, 0, () => this.anchored === prevAnchored && this.canBeUnfastenWrench(user, true) === SUCCESSFUL_UNFASTEN)) {
      user.toChat(`<span class='notice'>You ${this.anchored ? "un" : ""}secure ${escapeHtml(this.name)}.</span>`);
      this.setAnchored(!this.anchored);
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      world.events.emit("objUnfastenWrench", this, this.anchored);
      return SUCCESSFUL_UNFASTEN;
    }
    return FAILED_UNFASTEN;
  }

  /** Take apart nicely (disassembled = true) or explode into bits (false). override to drop parts */
  deconstruct(disassembled = true) {
    this.qdel();
  }

  /** get_dumping_location(): the floor beneath */
  override getDumpingLocation(): Atom | null {
    return this.getTurf();
  }

  /** Whacked with an item. Default: take damage if it's got force */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.objFlags & CAN_BE_HIT) item.attackObj(this, user);
    return false;
  }

  /** attack_generic(): an alien's slash, an animal's bite or a slime's touch. Only brute and burn hurt an obj */
  attackGeneric(user: Mob, damageAmount: number, damageType: string = "brute", damageFlag: ArmorType | null = null, soundEffect = true): number {
    user.doAttackAnimation(this);
    user.changeNextMove(CLICK_CD_MELEE);
    if (damageType !== "brute" && damageType !== "burn") return 0;
    return this.takeDamage(damageAmount, damageType, damageFlag, soundEffect);
  }

  /** attack_slime(): only adults, and with "melee" for the damage type it never does any damage */
  override attackSlime(user: Mob & { isAdult?: boolean }): boolean {
    if (!user.isAdult) return false;
    this.attackGeneric(user, 10 + Math.floor(Math.random() * 6), "melee", null);
    return false;
  }

  /** attack_animal(): its obj_damage, or a bite between its melee damages; wall-smashers do it with a meteor's crunch */
  override attackAnimal(M: AnimalAttacker): boolean {
    if (!M.meleeDamageUpper && !M.objDamage) {
      M.visibleMessage(`<b>${escapeHtml(M.name)}</b> ${escapeHtml(M.friendlyVerb)} ${escapeHtml(this.name)}.`);
      return false;
    }
    const playSoundeffect = !M.environmentSmash;
    const damage = M.objDamage || M.meleeDamageLower + Math.floor(Math.random() * (M.meleeDamageUpper - M.meleeDamageLower + 1));
    const dealt = this.attackGeneric(M, damage, M.meleeDamageType, "melee", playSoundeffect);
    if (dealt && !playSoundeffect) this.playSound("sound/effects/meteorimpact.ogg", 100, true);
    return !!dealt;
  }

  /** blob_act(): heavy damage, unless it's hidden under an intact floor */
  override blobAct(B: Atom | null): unknown {
    const T = this.loc;
    if (T?.isTurf() && (T as Atom & { intact?: boolean }).intact) {
      const level = (this as Obj & { level?: number }).level ?? initial<number>(this.type, "level") ?? 2;
      if (level === 1) return undefined;
    }
    this.takeDamage(400, "brute", "melee", false);
    return undefined;
  }

  /** obj/ex_act(): contents first, then destroyed outright (or by the charge planted on it), badly hurt, or scratched */
  override exAct(severity: number, target?: Atom) {
    if (this.resistanceFlags & INDESTRUCTIBLE) return;
    super.exAct(severity, target);
    if (this.destroyed) return;
    if (target === this) {
      this.takeDamage(Infinity, "brute", "bomb", false);
      return;
    }
    switch (severity) {
      case 1:
        this.takeDamage(Infinity, "brute", "bomb", false);
        break;
      case 2:
        this.takeDamage(100 + Math.floor(Math.random() * 151), "brute", "bomb", false);
        break;
      case 3:
        this.takeDamage(10 + Math.floor(Math.random() * 81), "brute", "bomb", false);
        break;
    }
  }
  /** explosion_block: how much this slows an explosion passing through its tile */
  explosionBlock = 0;
  /** GetExplosionBlock(): the block of things that only block while closed (doors, reinforced full-tile windows) */
  getExplosionBlock(): number {
    return this.explosionBlock || (initial<number>(this.type, "explosionBlock") ?? 0);
  }
}

// ---- play_attack_sound() and its overrides, by type ----
type SoundPick = [string, number] | null;
const isBroken = (o: Obj) => !!((o as Obj & { stat?: number }).stat! & 1) || !!(o as Obj & { broken?: boolean }).broken;
const smashOrTap = (hit: string, vol: number) => (amount: number, burn: boolean, burnSound: SoundPick = ["sound/items/welder.ogg", 100]): SoundPick =>
  burn ? burnSound : amount ? [hit, vol] : ["sound/weapons/tap.ogg", 50];
const glassy = (vol: number, shatteredVol = vol) => (o: Obj, burn: boolean): SoundPick =>
  burn ? ["sound/items/welder.ogg", 100] : isBroken(o) ? ["sound/effects/hit_on_shattered_glass.ogg", shatteredVol] : ["sound/effects/glasshit.ogg", vol];
/** Most specific first */
const ATTACK_SOUNDS: [string, (o: Obj, amount: number, burn: boolean) => SoundPick][] = [
  ["/obj/structure/bed/nest", (_o, _a, burn) => (burn ? ["sound/items/welder.ogg", 100] : ["sound/effects/attackblob.ogg", 100])],
  ["/obj/structure/blob", (_o, a, burn) => smashOrTap("sound/effects/attackblob.ogg", 50)(a, burn)],
  ["/obj/structure/alien", (_o, a, burn) => (burn ? (a ? ["sound/items/welder.ogg", 100] : null) : smashOrTap("sound/effects/attackblob.ogg", 100)(a, burn))],
  // lifted from xeno eggs
  ["/obj/structure/ash_walker_eggshell", (_o, a, burn) => (burn ? (a ? ["sound/items/welder.ogg", 100] : null) : smashOrTap("sound/effects/attackblob.ogg", 100)(a, burn))],
  ["/obj/structure/swarmer", (_o, _a, burn) => (burn ? ["sound/items/welder.ogg", 100] : ["sound/weapons/egloves.ogg", 80])],
  ["/obj/structure/projected_forcefield", () => ["sound/weapons/egloves.ogg", 80]],
  ["/obj/structure/holosign", () => ["sound/weapons/egloves.ogg", 80]],
  ["/obj/machinery/power/floodlight", () => ["sound/effects/glasshit.ogg", 75]],
  ["/obj/machinery/power/solar_control", (o, _a, burn) => glassy(75, 70)(o, burn)],
  ["/obj/machinery/power/solar", (o, _a, burn) => glassy(90, 60)(o, burn)],
  ["/obj/machinery/computer", (o, _a, burn) => glassy(75, 70)(o, burn)],
  ["/obj/machinery/newscaster", (o, _a, burn) => glassy(90, 100)(o, burn)],
  ["/obj/structure/fireaxecabinet", (o, _a, burn) => glassy(90, 90)(o, burn)],
  ["/obj/machinery/light", (o, _a, burn) => {
    if (burn) return ["sound/items/welder.ogg", 100];
    const status = (o as Obj & { status?: number }).status;
    return status === 1 ? ["sound/weapons/smash.ogg", 50] : status === 2 ? ["sound/effects/hit_on_shattered_glass.ogg", 90] : ["sound/effects/glasshit.ogg", 90];
  }],
  ["/obj/structure/destructible/clockwork/taunting_trail", () => ["sound/items/welder.ogg", 50]],
  ["/obj/machinery/field/containment", () => ["sound/effects/empulse.ogg", 75]],
  ["/obj/structure/emergency_shield", () => ["sound/effects/empulse.ogg", 75]],
  ["/obj/machinery/shieldwall", () => ["sound/effects/empulse.ogg", 75]],
  ["/obj/structure/energy_net", () => ["sound/weapons/slash.ogg", 80]],
  ["/obj/durand_shield", () => ["sound/mecha/mech_shield_deflect.ogg", 100]],
  ["/obj/structure/spacevine", (_o, a, burn) => smashOrTap("sound/weapons/slash.ogg", 50)(a, burn)],
  ["/obj/structure/glowshroom", (_o, a, burn) => (burn && a ? ["sound/items/welder.ogg", 100] : null)],
  // the stickiness of the web mutes everything but fire
  ["/obj/structure/spider", (_o, _a, burn) => (burn ? ["sound/items/welder.ogg", 100] : null)],
  ["/obj/structure/foamedmetal", () => ["sound/weapons/tap.ogg", 100]],
  ["/obj/structure/displaycase", (_o, _a, burn) => (burn ? ["sound/items/welder.ogg", 100] : ["sound/effects/glasshit.ogg", 75])],
  ["/obj/structure/sign/barsign", (_o, _a, burn) => (burn ? ["sound/items/welder.ogg", 100] : ["sound/effects/glasshit.ogg", 75])],
  ["/obj/structure/rack", (_o, a, burn) => smashOrTap("sound/items/dodgeball.ogg", 80)(a, burn, ["sound/items/welder.ogg", 40])],
  ["/obj/structure/curtain", (_o, a, burn) => smashOrTap("sound/weapons/slash.ogg", 80)(a, burn, ["sound/items/welder.ogg", 80])],
  ["/obj/structure/window", (o, a, burn) => smashOrTap(String((o as Obj & { hitsound?: unknown }).hitsound || "sound/effects/glasshit.ogg"), 75)(a, burn)],
  ["/obj/machinery/door/window", (_o, _a, burn) => (burn ? ["sound/items/welder.ogg", 100] : ["sound/effects/glasshit.ogg", 90])],
  ["/obj/machinery/door", (o, a, burn) => (!burn && (o as Obj & { glass?: boolean }).glass ? ["sound/effects/glasshit.ogg", 90] : smashOrTap("sound/weapons/smash.ogg", 50)(a, burn))],
  ["/obj/structure/mirror", () => ["sound/effects/hit_on_shattered_glass.ogg", 70]],
  ["/obj/structure/grille", (_o, a, burn) => smashOrTap("sound/effects/grillehit.ogg", 80)(a, burn, ["sound/items/welder.ogg", 80])],
  ["/obj/structure/sign", (_o, a, burn) => smashOrTap("sound/weapons/slash.ogg", 80)(a, burn)],
];
function attackSoundFor(o: Obj, amount: number, damageType: "brute" | "burn"): SoundPick {
  const burn = damageType === "burn";
  for (const [path, f] of ATTACK_SOUNDS) if (o.isType(path)) return f(o, amount, burn);
  return smashOrTap("sound/weapons/smash.ogg", 50)(amount, burn);
}
