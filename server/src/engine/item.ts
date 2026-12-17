// /obj/item - stuff you can pick up. Toolboxes, ids, crayons, the clown's dignity
import { maskedIcon, type Overlay } from "@vmstation/shared";
import { Obj, CAN_BE_HIT, ON_FIRE, INDESTRUCTIBLE, LAVA_PROOF, ACID_PROOF, UNACIDABLE, FREEZE_PROOF, FIRE_PROOF, type AnimalAttacker } from "./obj";
import { dmiPath } from "./iconpaths";
import type { Mob } from "./mob";
import type { Mecha } from "../game/mecha/mecha";
import { Atom, escapeHtml } from "./atom";
import type { Movable, ThrownThing } from "./movable";
import { NODROP, NOBLUDGEON, CLICK_CD_MELEE, ABOVE_HUD_LAYER } from "./mob";
import { Trait } from "./traits";
import { world } from "./world";
import { initial, parentOf } from "./typetree";
import { STAGE_FOUR } from "./singularity_stage";

/** A decal's ABOVE_OBJ_LAYER, relative to the item it's drawn on */
const ABOVE_OBJ_LAYER_OFFSET = 0.2;

/** What check_shields() and hit_reaction() are told hit: MELEE_ATTACK, UNARMED_ATTACK, PROJECTILE_ATTACK,
 *  THROWN_PROJECTILE_ATTACK and LEAP_ATTACK */
export type AttackType = "melee" | "unarmed" | "projectile" | "thrown" | "leap";

/**
 * Behaviour given to an item from outside its class, the way the original attached components (the hidden uplink
 * in a PDA, a radio or a pen). Attachments are asked before the item's own handlers.
 */
export interface ItemAttachment {
  /** COMSIG_ITEM_ATTACK_SELF: true stops the item's own attack_self() */
  attackSelf?(user: Mob): boolean;
  /** COMSIG_PARENT_ATTACKBY: true stops the item's own attackby() */
  attackBy?(tool: Item, user: Mob): boolean;
}

// Weight classes. Bigger = can't fit in your pocket
/** What talk_into() and mob radio() tell say() about the rest of the message (__DEFINES/say.dm) */
export const ITALICS = 1;
export const REDUCE_RANGE = 2;
export const NOPASS = 4;

export const WEIGHT_CLASS_TINY = 1;
export const WEIGHT_CLASS_SMALL = 2;
export const WEIGHT_CLASS_NORMAL = 3;
export const WEIGHT_CLASS_BULKY = 4;
export const WEIGHT_CLASS_HUGE = 5;
export const WEIGHT_CLASS_GIGANTIC = 6;
/** STANDARD_GRAVITY: anything above this is high gravity */
const STANDARD_GRAVITY = 1;

// slot flags, same bits as tg's ITEM_SLOT_*
export const SLOT_OCLOTHING = 1 << 0;
export const SLOT_ICLOTHING = 1 << 1;
export const SLOT_GLOVES = 1 << 2;
export const SLOT_EYES = 1 << 3;
export const SLOT_EARS = 1 << 4;
export const SLOT_MASK = 1 << 5;
export const SLOT_HEAD = 1 << 6;

/** item_flags DROPDEL: deleted the moment it's dropped */
export const DROPDEL = 1 << 6;
/** item_flags ABSTRACT: technically an item, but used for other things (hand auras, grabs) */
export const ABSTRACT = 1 << 9;
/** item_flags NO_MAT_REDEMPTION: lathes and the ORM won't take it for its materials */
export const NO_MAT_REDEMPTION = 1 << 5;
export const SLOT_FEET = 1 << 7;
export const SLOT_ID = 1 << 8;
export const SLOT_BELT = 1 << 9;
export const SLOT_BACK = 1 << 10;
export const SLOT_POCKET = 1 << 11;
export const SLOT_DENYPOCKET = 1 << 12;
export const SLOT_NECK = 1 << 13;

/** flags_inv: what a worn item hides */
export const enum FlagsInv {
  HideGloves = 1 << 0,
  HideSuitStorage = 1 << 1,
  /** these first four are only used in exterior suits */
  HideJumpsuit = 1 << 2,
  HideShoes = 1 << 3,
  /** these last six are only used in masks and headgear */
  HideMask = 1 << 4,
  /** ears means headsets and such */
  HideEars = 1 << 5,
  /** Whether eyes and glasses are hidden */
  HideEyes = 1 << 6,
  /** Whether we appear as unknown */
  HideFace = 1 << 7,
  HideHair = 1 << 8,
  HideFacialHair = 1 << 9,
  HideNeck = 1 << 10,
}

/** body_parts_covered (and the limbs' body_part): the bits for clothing coverage */
export const enum BodyCover {
  Head = 1 << 0,
  Chest = 1 << 1,
  Groin = 1 << 2,
  LegLeft = 1 << 3,
  LegRight = 1 << 4,
  Legs = LegLeft | LegRight,
  FootLeft = 1 << 5,
  FootRight = 1 << 6,
  Feet = FootLeft | FootRight,
  ArmLeft = 1 << 7,
  ArmRight = 1 << 8,
  Arms = ArmLeft | ArmRight,
  HandLeft = 1 << 9,
  HandRight = 1 << 10,
  Hands = HandLeft | HandRight,
  Neck = 1 << 11,
}

export type DamageType = "brute" | "fire" | "tox" | "oxy" | "clone" | "stamina" | "brain";

/** What suicide_act() returns (BRUTELOSS to MANUAL_SUICIDE_NONLETHAL): the damage the suicide deals, or how it's handled */
export enum SuicideDamage {
  None = 0,
  Brute = 1 << 0,
  Fire = 1 << 1,
  Tox = 1 << 2,
  Oxy = 1 << 3,
  /** The suicide fails and the user is ashamed */
  Shame = 1 << 4,
  /** The suicide_act does the killing itself */
  Manual = 1 << 5,
  /** The suicide_act may or may not kill, later */
  ManualNonlethal = 1 << 6,
}

/** trigger_guard: who can work a gun's trigger */
export const TRIGGER_GUARD_ALLOW_ALL = -1;
export const TRIGGER_GUARD_NONE = 0;
export const TRIGGER_GUARD_NORMAL = 1;

/** A type's suicide_act() */
export type SuicideAct = (item: Item, user: Mob) => SuicideDamage | Promise<SuicideDamage>;
const suicideActs = new Map<string, SuicideAct>();
/** Gives a type (and its subtypes without their own) a suicide_act() */
export function registerSuicideAct(path: string, act: SuicideAct) {
  suicideActs.set(path, act);
}

/** Components an item may take on at Initialize (the butchering every sharp thing gets), added by game code */
const itemInitializers: ((item: Item) => void)[] = [];
export function onItemInitialize(fn: (item: Item) => void) {
  itemInitializers.push(fn);
}
/** COMSIG_ITEM_ATTACK handlers. One returning true is COMPONENT_ITEM_NO_ATTACK: it took the attack over */
const itemAttackHandlers: ((item: Item, target: Mob, user: Mob) => boolean)[] = [];
export function onItemAttack(fn: (item: Item, target: Mob, user: Mob) => boolean) {
  itemAttackHandlers.push(fn);
}

/** The next step of an attack chain, unless the last one (which may have had to wait on a do_after) handled the click */
function unlessHandled(step: boolean | Promise<boolean>, next: () => void | Promise<void>): void | Promise<void> {
  return step instanceof Promise ? step.then((handled) => (handled ? undefined : next())) : step ? undefined : next();
}

/** center_image(): moves a sprite bigger or smaller than a tile so that its middle is the tile's */
function centerImage(o: Overlay, width: number, height: number): Overlay {
  if (!width || !height || (width === 32 && height === 32)) return o;
  return { ...o, px: -Math.abs(width / 32 - 1) * 16, py: -Math.abs(height / 32 - 1) * 16 };
}

export class Item extends Obj {
  override type = "/obj/item";

  /** Whoever has it in their hands or on them sees it change at once, and so does anyone looking into the bag it's in */
  override changed() {
    super.changed();
    const loc = this.loc as (Atom & { updateHud?(): void; refreshViewers?(): void }) | null;
    loc?.updateHud?.();
    loc?.refreshViewers?.();
  }

  wClass = WEIGHT_CLASS_NORMAL;
  force = 0;
  /** force_string: the tooltip's word for how hard it hits, set by the type to override set_force_string() */
  forceString = "";
  damtype: DamageType = "brute";
  attackVerb: string[] | null = null;
  hitsound: string | null = null;
  /** throwhitsound: what a throw that lands sounds like, before the hitsound */
  throwhitsound: string | null = null;
  usesound: string | null = null;
  /** trigger_guard */
  triggerGuard = TRIGGER_GUARD_NONE;
  pickupSound: string | null = null;
  dropSound: string | null = null;
  slotFlags = 0;
  /** custom_price: what a vending machine sells this for */
  customPrice = 0;
  /** Inhand sprite state. Falls back to iconState */
  itemState: string | null = null;
  lefthandFile = "icons/mob/inhands/items_lefthand";
  righthandFile = "icons/mob/inhands/items_righthand";
  /** Worn sprite icon file, if different from the default for the slot */
  mobOverlayIcon: string | null = null;
  /** Worn sprite state, if different from iconState */
  wornIconState: string | null = null;
  /** alternate_worn_layer: if set, its worn state (not in hands) goes on this mob layer instead of its slot's */
  alternateWornLayer: number | null = null;
  /** What tool this counts as: "crowbar", "screwdriver", "wirecutter", "wrench", "welder", "multitool", "analyzer" */
  toolBehaviour: string | null = null;
  /** obj_flags: items start with none, so they can't be hit (CAN_BE_HIT) */
  override objFlags = 0;
  toolspeed = 1;
  sharpness = 0;
  /** species_exception: species types that may wear it in a slot their species can't use */
  speciesException: string[] | null = null;
  armourPenetration = 0;
  /** reach: how many tiles away it can be used from (the extendo-hand's 2) */
  reach = 1;
  /** breakouttime: how long it takes to struggle free of it (restraints, the straitjacket) */
  breakouttime = 0;
  /** % chance to block an attack when held */
  /** hit_reaction_chance: the chance of reacting to a hit in some way other than blocking it */
  hitReactionChance = 0;
  blockChance = 0;
  slowdown = 0;
  /** Body zones this covers when worn, bitflags */
  bodyPartsCovered = 0;
  /** heat protection, cold protection etc for clothes */
  heatProtection = 0;
  coldProtection = 0;
  /** you can see someone's mask through their transparent visor, but you can't reach it */
  transparentProtection = 0;
  /** Set this variable to determine up to which temperature (IN KELVIN) the item protects against heat damage */
  maxHeatProtectionTemperature = 0;
  /** Set this variable to determine down to which temperature (IN KELVIN) the item protects against cold damage */
  minColdProtectionTemperature = 0;
  /** Gets heat > 0 when its a lighter or welder or whatever */
  heat = 0;

  override initialize() {
    super.initialize();
    for (const init of itemInitializers) init(this);
    if (!this.hitsound) {
      if (this.damtype === "fire") this.hitsound = "sound/items/welder.ogg";
      if (this.damtype === "brute") this.hitsound = "swing_hit";
    }
  }

  /** is_hot() */
  isHot(): number {
    return this.heat;
  }

  /** hit_reaction(): whether this, held or worn, stops an attack on its owner. The base rolls the final block chance
   *  check_shields() worked out (block_chance less the armour penetration it doesn't match, less a third of the damage) */
  hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, _damage: number, _attackType: AttackType): boolean {
    world.events.emit("itemHitReact", this, owner, hitby, attackText, finalBlockChance);
    if (Math.random() * 100 < finalBlockChance) {
      owner.visibleMessage(`<span class='danger'>${escapeHtml(owner.name)} blocks ${attackText} with ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    return false;
  }
  /** ignition_effect(): what everyone sees when `user` lights `A` with this, or "" when it can't light anything */
  ignitionEffect(A: Atom, user: Mob): string {
    return this.isHot() ? `<span class='notice'>${escapeHtml(user.name)} lights ${escapeHtml(A.name)} with ${escapeHtml(this.name)}.</span>` : "";
  }
  /** IsReflect(): whether this, held or worn, turns an energy projectile hitting `defZone` back */
  isReflect(_defZone: string | null): boolean {
    return false;
  }

  /** Adjacent(): storage not on your person; an item in an item counts as where that item is, one level deep */
  override adjacent(neighbor: Atom, recurse = 1): boolean {
    if (neighbor === this.loc) return true;
    if (this.loc instanceof Item) return recurse > 0 ? this.loc.adjacent(neighbor, recurse - 1) : false;
    return super.adjacent(neighbor);
  }

  /** get_volume_by_throwforce_and_or_w_class(): how loud it lands */
  getVolumeByThrowforceAndOrWClass(): number {
    if (this.throwforce && this.wClass) return Math.min(100, Math.max(30, (this.throwforce + this.wClass) * 5));
    if (this.wClass) return Math.min(100, Math.max(20, this.wClass * 8));
    return 0;
  }

  /** hitby(): items shrug off what's thrown at them */
  override hitby(_AM: Movable, _skipcatch = false, _hitpush = true, _blocked = false, _TT: ThrownThing | null = null): boolean {
    return false;
  }

  /** throw_impact(): a hot item sets the living alight, and only bulky things push what they hit */
  /** microwave_act(): cooked in a microwave (or on a grill, with none); a microwave gets a little dirtier.
   * Returns what it turned into, if it turned into something */
  microwaveAct(M: Atom | null): Item | null {
    const mw = M as (Atom & { dirty?: number }) | null;
    if (mw?.isType("/obj/machinery/microwave") && (mw.dirty ?? 0) < 100) mw.dirty = (mw.dirty ?? 0) + 1;
    return null;
  }

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    if (!hitAtom || hitAtom.destroyed) return false;
    world.events.emit("movableImpact", this, hitAtom, TT);
    if (this.isHot() && hitAtom.isType("/mob/living")) (hitAtom as Atom & { igniteMob(): unknown }).igniteMob();
    return hitAtom.hitby(this, false, this.wClass >= WEIGHT_CLASS_BULKY, false, TT);
  }

  /** throw_at(): not what's stuck to a hand; it remembers who threw it */
  override throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force?: number): boolean {
    if (this.itemFlags & NODROP) return false;
    this.thrownBy = thrower;
    return super.throwAt(target, range, speed, thrower, spin, diagonalsFirst, () => this.afterThrow(callback), force);
  }

  /** after_throw(): the original callback, then it lands a little off-centre */
  afterThrow(callback: (() => void) | null) {
    callback?.();
    if (!this.pixelY && !this.pixelX) {
      this.pixelX = Math.floor(Math.random() * 17) - 8;
      this.pixelY = Math.floor(Math.random() * 17) - 8;
    }
  }
  /** Stuff you can put in our suit storage slot (the original var was called `allowed`, renamed so it doesn't fight Obj.allowed()) */
  allowedItems: string[] | null = null;
  equipDelaySelf = 0;
  equipDelayOther = 20;
  stripDelay = 40;
  siemensCoefficient = 1;
  permeabilityCoefficient = 1;
  /** flags_inv: what this hides (masks hide face, helmets hide hair etc) */
  flagsInv = 0;
  flagsCover = 0;
  itemFlags = 0;
  /** if set, this can be put in a pocket/belt etc even if big */
  embedding: Record<string, number> | null = null;
  /** What the item becomes in the grinder */
  grindResults: Record<string, number> | null = null;
  juiceResults: Record<string, number> | null = null;
  /** on_grind(): called before the grind_results are taken; -1 stops the grinding */
  onGrind(): number | void {}
  /** on_juice(): called before the juice_results are taken; -1 stops the juicing */
  onJuice(): number | void {}
  /** grind_requirements(): extra requirements for grinding it, with the item's own error message */
  grindRequirements(_user: Mob | null): boolean {
    return true;
  }
  /** on_enter_storage(): put into a storage container (its real location) */
  onEnterStorage(_S: Atom) {}
  /** on_exit_storage(): taken out of a storage container (its real location) */
  onExitStorage(_S: Atom) {}
  /** slot_equipment_priority: the slots equip_to_best_slot() tries, in order; null for the mob's own */
  slotEquipmentPriority(): string[] | null {
    return null;
  }

  /** Who's holding/wearing us */
  get holder(): Mob | null {
    const l = this.loc as Atom | null;
    return l && (l as Mob).isMob?.() ? (l as Mob) : null;
  }

  /** attack_hand() on something the user is wearing, before it comes off: true when the item handled the click */
  attackHandWorn(_user: Mob): boolean {
    return false;
  }

  /** What other systems attached to this item (see ItemAttachment) */
  readonly attachments: ItemAttachment[] = [];

  /** Using it in your hand (Z key / clicking it while holding it) */
  attackSelf(user: Mob): void {}
  /** talk_into(): something spoken into this item; the radios send it, anything else just muffles it */
  talkInto(_M: Atom, _message: string, _channel: string | number | null = null, _spans: string[] | null = null, _language: string | null = null): number {
    return ITALICS | REDUCE_RANGE;
  }
  /** suicide_act(): what this does when its holder commits suicide with it; the closest registered act, if any */
  suicideAct(user: Mob): SuicideDamage | Promise<SuicideDamage> {
    for (let p: string | null = this.type; p; p = parentOf(p)) {
      const act = suicideActs.get(p);
      if (act) return act(this, user);
    }
    return SuicideDamage.None;
  }

  /** CanItemAutoclick(): the deciseconds between the clicks of a press held down with this in the active hand, 0 for none */
  canItemAutoclick(_object: Atom | null, _params: Record<string, number>): number {
    return 0;
  }
  /** canMouseDown: it takes MouseDown, MouseDrag and MouseUp while held in the active hand */
  canMouseDown = false;
  /** canItemMouseDown() */
  canItemMouseDown(_object: Atom | null, _params: Record<string, number>): Item | null {
    return this.canMouseDown ? this : null;
  }
  /** onMouseDown() */
  onMouseDown(_object: Atom | null, _params: Record<string, number>, _mob: Mob) {}
  /** onMouseUp() */
  onMouseUp(_object: Atom | null, _params: Record<string, number>, _mob: Mob) {}
  /** onMouseDrag() */
  onMouseDrag(_overObject: Atom | null, _params: Record<string, number>, _mob: Mob) {}

  /** attack_self() as the player triggers it: the attachments first, then the item */
  useInHand(user: Mob): void {
    for (const attachment of this.attachments) if (attachment.attackSelf?.(user)) return;
    this.attackSelf(user);
  }

  /** The attachments hear it first, being components on the item */
  override attackBySignal(I: Item, user: Mob): boolean {
    if (super.attackBySignal(I, user)) return true;
    return this.attachments.some((attachment) => attachment.attackBy?.(I, user));
  }

  /** attack_animal(): only items that can be hit get bitten */
  override attackAnimal(M: AnimalAttacker): boolean {
    if (this.objFlags & CAN_BE_HIT) return super.attackAnimal(M);
    return false;
  }

  /** pre_attack(): about to be used on something next to the user. Unlike the original's, true here stops the
   *  attack (COMSIG_ITEM_PRE_ATTACK's COMPONENT_NO_ATTACK) */
  /** check_allowed_items(): not something holding us (unless that's allowed), and not inside anything if notInside */
  checkAllowedItems(target: Atom, notInside = false, targetSelf = false): boolean {
    return !((this.loc === target && !targetSelf) || (!target.loc?.isTurf() && !target.isTurf() && notInside));
  }

  preAttack(target: Atom, user: Mob, params?: Record<string, unknown>): boolean {
    const out = { cancelled: false };
    world.events.emit("itemPreAttack", this, target, user, params, out);
    return out.cancelled;
  }

  /** melee_attack_chain(): the tool's act, or the item's pre-attack, attackby() and (if nothing took it) afterattack() */
  meleeAttackChain(user: Mob, target: Atom, params?: Record<string, unknown>): void | Promise<void> {
    return unlessHandled(this.toolAttackChain(user, target), () => {
      if (this.preAttack(target, user, params) || target.attackBySignal(this, user)) return;
      // Return true in attackby() to prevent afterattack() effects (when safely moving items for example)
      return unlessHandled(target.attackBy(this, user, params), () => {
        if (target.destroyed || this.destroyed) return;
        // COMSIG_ITEM_AFTERATTACK
        world.events.emit("itemAfterAttack", this, target, user, true);
        if (!target.destroyed && !this.destroyed) this.afterAttack(target, user, true, params);
      });
    });
  }

  /** tool_attack_chain(): a tool's behaviour gets the first go through the target's tool_act() */
  toolAttackChain(user: Mob, target: Atom): boolean | Promise<boolean> {
    return !!this.toolBehaviour && target.toolAct(user, this, this.toolBehaviour);
  }

  /** attack_obj(): hitting an obj that can be hit with us, whatever the intent. The click goes on to afterattack() */
  attackObj(O: Obj, user: Mob): void {
    // COMSIG_ITEM_ATTACK_OBJ
    world.events.emit("itemAttackObj", this, O, user);
    if (this.itemFlags & NOBLUDGEON) return;
    user.changeNextMove(CLICK_CD_MELEE);
    user.doAttackAnimation(O);
    O.attackedBy(this, user);
  }
  /** attack(): hitting a mob with us. COMSIG_ITEM_ATTACK, then nothing for NOBLUDGEON, the pacifist's refusal, the tap
   *  of a harmless item, and the mob's attacked_by() */
  attack(target: Mob, user: Mob): unknown {
    world.events.emit("itemAttack", this, target, user);
    let noAttack = false;
    for (const handler of itemAttackHandlers) if (handler(this, target, user)) noAttack = true;
    if (noAttack) return;
    if (this.itemFlags & NOBLUDGEON) return;
    if (this.force && (user as Mob & { hasTrait?(t: Trait): boolean }).hasTrait?.(Trait.Pacifism)) {
      user.toChat("<span class='warning'>You don't want to harm other living beings!</span>");
      return;
    }
    if (!this.force) this.playSound("sound/weapons/tap.ogg", this.getClampedVolume(), true, -1);
    else if (this.hitsound) this.playSound(this.hitsound, this.getClampedVolume(), true, -1);
    user.doAttackAnimation(target, this);
    target.attackedBy(this, user);
  }

  /** However it got there (dropped, tipped out of a bag, thrown), what lies on a tile is drawn at its own layer */
  override setLoc(dest: Atom | null, glide: boolean) {
    if (this.layer === ABOVE_HUD_LAYER && dest?.isTurf()) this.resetLayer();
    super.setLoc(dest, glide);
  }
  /** Out of the hands or the inventory, we're drawn at our own layer again */
  resetLayer() {
    this.layer = initial<number>(this.type, "layer") ?? 3;
  }

  /** get_clamped_volume(): how loud a hit with us is, by force and size */
  getClampedVolume(): number {
    if (!this.wClass) return 0;
    if (this.force) return Math.min(Math.max((this.force + this.wClass) * 4, 30), 100);
    return Math.min(Math.max(this.wClass * 6, 10), 100);
  }

  /** After attacking (or clicking at range). proximity = was it adjacent */
  afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>): void {}

  /** Picked up */
  pickup(user: Mob) {
    // COMSIG_ITEM_PICKUP
    world.events.emit("itemPickedUp", this, user);
    if (this.pickupSound) this.playSound(this.pickupSound, 30, true);
  }
  /** on_mob_death(): the mob carrying it died */
  onMobDeath(_L: Mob, _gibbed: boolean): void {}

  /** dropped or unequipped */
  dropped(user: Mob) {
    if (this.dropSound) this.playSound(this.dropSound, 30, true);
    if (this.itemFlags & DROPDEL) this.qdel();
  }
  /** Put in a slot (hands count as slots: "l_hand"/"r_hand") */
  equipped(user: Mob, slot: string) {}
  /** mech_melee_attack(): items aren't worth a mech's punch */
  override mechMeleeAttack(_M: Mecha): unknown {
    return 0;
  }

  /** singularity_pull(): from STAGE_FOUR items are thrown at it */
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FOUR) this.throwAt(S, 14, 3, null, false);
  }

  /** GetAccess(): an ordinary item opens nothing */
  getAccess(): number[] {
    return [];
  }

  /** get_item_credit_value(): what it's worth paid into an account; null for anything that isn't money */
  getItemCreditValue(): number | null {
    return null;
  }

  /** canStrip(): it comes off someone unless it's stuck on */
  canStrip(_stripper: Mob, _owner: Mob): boolean {
    return !(this.itemFlags & NODROP);
  }

  /** doStrip(): taken off someone onto the floor */
  doStrip(_stripper: Mob, owner: Mob): boolean {
    return owner.dropItemToGround(this);
  }

  /** override if this item can go in a specific slot only under conditions */
  mobCanEquip(user: Mob, slot: string): boolean {
    return true;
  }

  /** worn_x_dimension and the rest: the size of the sprites drawn on whoever wears or holds it */
  wornXDimension = 32;
  wornYDimension = 32;
  inhandXDimension = 32;
  inhandYDimension = 32;
  /** What to draw on the mob when held */
  inhandOverlay(hand: "l" | "r"): Overlay | null {
    const state = this.itemState ?? this.iconState;
    if (!state) return null;
    return centerImage({ icon: dmiPath(hand === "l" ? this.lefthandFile : this.righthandFile), state, layer: 20, color: this.color ?? undefined }, this.inhandXDimension, this.inhandYDimension);
  }

  /** Everything drawn on the mob for this item in a hand: worn_overlays(isinhands = TRUE) adds to the in-hand sprite */
  inhandOverlays(hand: "l" | "r"): Overlay[] {
    const o = this.inhandOverlay(hand);
    return o ? [o] : [];
  }

  /** get_belt_overlay(): how this looks in a belt that shows its contents */
  /** get_part_rating(): how the RPED ranks it as a machine part; nothing is, by default */
  getPartRating(): number {
    return 0;
  }

  getBeltOverlay(): Overlay[] {
    return [{ icon: "icons/obj/clothing/belt_overlays", state: this.iconState }];
  }

  /** build_worn_icon(): the worn sprite, in the state the slot asks for (most slots draw the icon_state) */
  wornOverlay(defaultIcon: string, layer: number, state: string = this.iconState): Overlay {
    const worn = { icon: dmiPath(this.mobOverlayIcon ?? defaultIcon), state: this.wornIconState ?? state, layer, color: this.color ?? undefined };
    return centerImage(worn, this.wornXDimension, this.wornYDimension);
  }

  /**
   * The blood decal component (datums/components/decals/blood.dm): blood on an item shows as itemblood, kept to the
   * item's initial sprite
   */
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (Atom.bloodStained(this)) o.push(this.itemDecalOverlay("icons/effects/blood", "itemblood"));
    return o;
  }
  /** A decal over the item's initial icon_state's sprite, or the current one for things that take on other looks */
  protected itemDecalOverlay(icon: string, state: string): Overlay {
    let maskIcon = initial<string>(this.type, "icon");
    let maskState = initial<string>(this.type, "iconState");
    if (!maskIcon || !maskState) {
      // It's something which takes on the look of other items, probably
      maskIcon = this.icon;
      maskState = this.iconState;
    }
    return { icon: maskedIcon(icon, state, dmiPath(maskIcon), maskState), state, layer: ABOVE_OBJ_LAYER_OFFSET };
  }
  /** update_slot_icon(): the mob wearing or holding it redraws it */
  updateSlotIcon() {
    if (this.loc?.isType("/mob")) (this.loc as Mob).updateIcon();
  }

  /** blob_act(): items under a blob are eaten */
  override blobAct(B: Atom | null): unknown {
    if (B && B.loc === this.loc) this.qdel();
    return undefined;
  }

  /** A short tool check: is this a screwdriver etc */
  isTool(behaviour: string) {
    return this.toolBehaviour === behaviour;
  }

  /**
   * use_tool(): use a tool with a delay and a sound. Resolves true if it finished without being interrupted.
   * `amount` is fuel, sheets or charges spent at the end (welders, stacks); with no delay the start check runs here.
   */
  async useTool(target: Atom, user: Mob, delayDs: number, volume = 50, amount = 0, extraChecks?: () => boolean): Promise<boolean> {
    if (!delayDs && !this.toolStartCheck(user, amount)) return false;
    const delay = delayDs * this.toolspeed;
    this.playToolSound(target, volume);
    if (delay) {
      const toolCheck = () => this.toolCheckCallback(user, amount, extraChecks);
      const ok = target.isType("/mob") ? await user.doMob(target, delay, { extraChecks: toolCheck }) : await user.doAfter(delay, target, { extraChecks: toolCheck });
      if (!ok) return false;
    } else if (extraChecks && !extraChecks()) return false;
    if (amount && !this.use(amount)) return false;
    // MIN_TOOL_SOUND_DELAY: only play the end sound if there was a real wait
    if (delay >= 20) this.playToolSound(target, volume);
    return true;
  }

  /** tool_start_check(): called before use_tool when there is a delay (welders and stacks print why they can't) */
  toolStartCheck(user: Mob, amount = 0): boolean {
    return this.toolUseCheck(user, amount);
  }

  /** cyborg_unequip(): a cyborg put this module away */
  cyborgUnequip(_user: Mob): void {}

  /** tool_check_callback(): checked on every tick of the delay */
  toolCheckCallback(user: Mob, amount: number, extraChecks?: () => boolean): boolean {
    return this.toolUseCheck(user, amount) && (!extraChecks || extraChecks());
  }

  /** tool_use_check(): checked at the start and on every tick of the delay */
  toolUseCheck(_user: Mob, amount = 0): boolean {
    return !amount;
  }

  /** use(): spend fuel, charges or sheets. True on success */
  /** put_in_hands()'s stack handling: true if it went into a held stack, false to go on into a hand as usual, null to
   * fail (an empty stack) */
  mergeIntoHands(_user: Mob, _merge: boolean): boolean | null {
    return false;
  }
  use(used = 0): boolean {
    return !used;
  }

  /** play_tool_sound(): the usesound (one of them, if it has several) */
  playToolSound(target: Atom | null, volume = 50) {
    if (!target || !this.usesound || !volume) return;
    const s = this.usesound as unknown;
    const played = Array.isArray(s) ? (s.length ? String(s[Math.floor(Math.random() * s.length)]) : null) : typeof s === "string" ? s : null;
    if (played) target.playSound(played, volume, true);
  }

  /** A weight class name for examine text */
  weightName(): string {
    return ["", "tiny", "small", "normal-sized", "bulky", "huge", "gigantic"][this.wClass] ?? "weird";
  }

  /** set_force_string(): how hard it hits, in words (twelve, a toolbox, is robust) */
  private forceWords(): string {
    const f = this.force;
    if (f >= 0 && f <= 4) return "very low";
    if (f >= 4 && f <= 7) return "low";
    if (f >= 7 && f <= 10) return "medium";
    if (f >= 10 && f <= 11) return "high";
    if (f >= 11 && f <= 20) return "robust";
    if (f >= 20 && f <= 25) return "very robust";
    return "exceptionally robust";
  }

  /** openTip(): the examine tooltip's text, the description and the force (or the type's own word for it) */
  tipContent(): string {
    if (this.forceString) return `${this.desc ?? ""}<br><b>Force:</b> ${this.forceString}`;
    return `${this.desc ?? ""}<br>${this.force ? `<b>Force:</b> ${this.forceWords()}` : ""}`;
  }

  /** The item as an inventory slot or storage box shows it, with its tooltip */
  hudItem() {
    return {
      id: this.id,
      name: this.name,
      icon: this.icon,
      state: this.iconState,
      overlays: this.overlays.length ? this.overlays : undefined,
      color: this.color ?? undefined,
      tip: this.tipContent(),
      maptext: this.maptext ?? undefined,
      maptextAt: this.maptextAt ?? undefined,
    };
  }

  override examine(user: Mob): string[] {
    const lines = super.examine(user);
    lines.push(`${this.examinePlural() ? "They are" : "It is"} a ${this.weightName()} item.`);
    const name = escapeHtml(this.name);
    if (this.resistanceFlags & INDESTRUCTIBLE) lines.push(`${name} seems extremely robust! It'll probably withstand anything that could happen to it!`);
    else {
      if (this.resistanceFlags & LAVA_PROOF) lines.push(`${name} is made of an extremely heat-resistant material, it'd probably be able to withstand lava!`);
      if (this.resistanceFlags & (ACID_PROOF | UNACIDABLE)) lines.push(`${name} looks pretty robust! It'd probably be able to withstand acid!`);
      if (this.resistanceFlags & FREEZE_PROOF) lines.push(`${name} is made of cold-resistant materials.`);
      if (this.resistanceFlags & FIRE_PROOF) lines.push(`${name} is made of fire-retardant materials.`);
    }
    if (user.researchScanner) lines.push(Item.researchProspects(this));
    return lines;
  }

  /** Set by game/research/techweb.ts: the research prospects line a research scanner shows on examine */
  static researchProspects: (I: Item) => string = () => "";
  /** Set by game/obj_defense.ts: whether this user (a carbon) can pick up something burning */
  static canHandleHot: (user: Mob) => boolean = () => true;
  /** Set by game/obj_defense.ts: whether acid on what this user (a carbon) touches gets past their gloves */
  static acidReachesHand: (user: Mob) => boolean = () => false;
  /** Set by game/obj_defense.ts: five burn to the arm of the hand in use */
  static burnActiveArm: (user: Mob) => void = () => {};

  /** attack_ai(): a tool on a cyborg's module is taken into a free slot, unless the cell is empty; nothing else */
  override attackAI(user: Mob): boolean {
    if (!this.loc?.isType("/obj/item/robot_module")) return false;
    if (!user.isType("/mob/living/silicon/robot")) return false;
    const R = user as Mob & { lowPowerMode: boolean; activateModule(O: Item): boolean; updateRobotModulesDisplay(): void };
    if (!R.lowPowerMode) {
      R.activateModule(this);
      R.updateRobotModulesDisplay();
    }
    return true;
  }

  override attackHand(user: Mob): boolean {
    // Picking things up. The original put this in attack_hand too so we're faithful
    if (this.anchored) return false;
    if (this.resistanceFlags & ON_FIRE) {
      if (Item.canHandleHot(user)) {
        this.extinguish();
        user.toChat(`<span class='notice'>You put out the fire on ${escapeHtml(this.name)}.</span>`);
      } else {
        user.toChat(`<span class='warning'>You burn your hand on ${escapeHtml(this.name)}!</span>`);
        Item.burnActiveArm(user);
        return false;
      }
    }
    // so we can still remove the clothes on us that have acid.
    if (this.acidLevel > 20 && !this.loc?.isType("/mob") && Item.acidReachesHand(user)) {
      user.toChat(`<span class='warning'>The acid on ${escapeHtml(this.name)} burns your hand!</span>`);
      Item.burnActiveArm(user);
    }
    // Heavy gravity makes picking up things very slow.
    const grav = Atom.gravityLevelOf(user);
    if (grav > STANDARD_GRAVITY) {
      const gravPower = Math.min(3, grav - STANDARD_GRAVITY);
      user.toChat(`<span class='notice'>You start picking up ${escapeHtml(this.name)}...</span>`);
      void user.doMob(this, 30 * gravPower).then((ok) => ok && user.putInActiveHand(this, true));
      return true;
    }
    if (this.loc === user && !this.allowAttackHandDrop(user)) return false;
    return user.putInActiveHand(this, true);
  }

  /** allow_attack_hand_drop(): whether a hand can take it off its wearer */
  allowAttackHandDrop(_user: Mob): boolean {
    return true;
  }

  /** MouseDrop() onto a hand: whether it lets itself be dragged off its wearer into one */
  allowMouseDropToHand(_user: Mob): boolean {
    return true;
  }

  /** "\an [name]": no article before a proper name */
  private anName() {
    return /^[A-Z]/.test(this.name) ? this.name : `${/^[aeiou]/i.test(this.name) ? "an" : "a"} ${this.name}`;
  }

  /** burn(): it leaves ash behind */
  override burn() {
    if (this.destroyed) return;
    const T = this.getTurf();
    const ashType = this.wClass === WEIGHT_CLASS_HUGE || this.wClass === WEIGHT_CLASS_GIGANTIC ? "/obj/effect/decal/cleanable/ash/large" : "/obj/effect/decal/cleanable/ash";
    const A = world.spawn(ashType, T);
    A.desc += `\nLooks like this used to be ${this.anName()} some time ago.`;
    super.burn();
  }

  /** acid_melt(): it leaves a molten lump behind */
  override acidMelt() {
    if (this.destroyed) return;
    const T = this.getTurf();
    const MO = world.spawn("/obj/effect/decal/cleanable/molten_object", T);
    MO.pixelX = Math.floor(Math.random() * 33) - 16;
    MO.pixelY = Math.floor(Math.random() * 33) - 16;
    MO.desc = `Looks like this was ${this.anName()} some time ago.`;
    super.acidMelt();
  }
  /** attack_hulk(): items aren't smashed */
  override attackHulk(_user: Mob, _doesAttackAnimation = false): boolean {
    return false;
  }
  /** attack_tk(): always a telekinetic grab */
  override attackTk(user: Mob) {
    if (user.stat) return;
    world.events.emit("attackTkGrab", this, user);
  }
  /** attack_self_tk(): the same as using it in hand */
  override attackSelfTk(user: Mob) {
    this.attackSelf(user);
  }
}
