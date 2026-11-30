// /obj/item - stuff you can pick up. Toolboxes, ids, crayons, the clown's dignity
import type { Overlay } from "@vmstation/shared";
import { Obj } from "./obj";
import { dmiPath } from "./iconpaths";
import type { Mob } from "./mob";
import type { Atom } from "./atom";
import { world } from "./world";

// Weight classes. Bigger = can't fit in your pocket
export const WEIGHT_CLASS_TINY = 1;
export const WEIGHT_CLASS_SMALL = 2;
export const WEIGHT_CLASS_NORMAL = 3;
export const WEIGHT_CLASS_BULKY = 4;
export const WEIGHT_CLASS_HUGE = 5;
export const WEIGHT_CLASS_GIGANTIC = 6;

// slot flags, same bits as tg's ITEM_SLOT_*
export const SLOT_OCLOTHING = 1 << 0;
export const SLOT_ICLOTHING = 1 << 1;
export const SLOT_GLOVES = 1 << 2;
export const SLOT_EYES = 1 << 3;
export const SLOT_EARS = 1 << 4;
export const SLOT_MASK = 1 << 5;
export const SLOT_HEAD = 1 << 6;
export const SLOT_FEET = 1 << 7;
export const SLOT_ID = 1 << 8;
export const SLOT_BELT = 1 << 9;
export const SLOT_BACK = 1 << 10;
export const SLOT_POCKET = 1 << 11;
export const SLOT_DENYPOCKET = 1 << 12;
export const SLOT_NECK = 1 << 13;

export type DamageType = "brute" | "fire" | "tox" | "oxy" | "clone" | "stamina" | "brain";

export class Item extends Obj {
  override type = "/obj/item";

  wClass = WEIGHT_CLASS_NORMAL;
  force = 0;
  throwforce = 0;
  damtype: DamageType = "brute";
  attackVerb: string[] | null = null;
  hitsound: string | null = null;
  usesound: string | null = null;
  pickupSound: string | null = null;
  dropSound: string | null = null;
  slotFlags = 0;
  /** Inhand sprite state. Falls back to iconState */
  itemState: string | null = null;
  lefthandFile = "icons/mob/inhands/items_lefthand";
  righthandFile = "icons/mob/inhands/items_righthand";
  /** Worn sprite icon file, if different from the default for the slot */
  mobOverlayIcon: string | null = null;
  /** Worn sprite state, if different from iconState */
  wornIconState: string | null = null;
  /** What tool this counts as: "crowbar", "screwdriver", "wirecutter", "wrench", "welder", "multitool", "analyzer" */
  toolBehaviour: string | null = null;
  toolspeed = 1;
  sharpness = 0;
  armourPenetration = 0;
  /** % chance to block an attack when held */
  blockChance = 0;
  slowdown = 0;
  /** Body zones this covers when worn, bitflags */
  bodyPartsCovered = 0;
  /** heat protection, cold protection etc for clothes */
  heatProtection = 0;
  coldProtection = 0;
  /** Gets heat > 0 when its a lighter or welder or whatever */
  heat = 0;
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

  /** Who's holding/wearing us */
  get holder(): Mob | null {
    const l = this.loc as Atom | null;
    return l && (l as Mob).isMob?.() ? (l as Mob) : null;
  }

  /** Using it in your hand (Z key / clicking it while holding it) */
  attackSelf(user: Mob): void {}

  /** About to hit something. return true to cancel the normal attack */
  preAttack(target: Atom, user: Mob, params?: Record<string, unknown>): boolean {
    return false;
  }

  /** Hitting a mob with us */
  attack(target: Mob, user: Mob) {
    target.attackedBy(this, user);
  }

  /** After attacking (or clicking at range). proximity = was it adjacent */
  afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>): void {}

  /** Picked up */
  pickup(user: Mob) {
    if (this.pickupSound) this.playSound(this.pickupSound, 30, true);
  }
  /** dropped or unequipped */
  dropped(user: Mob) {
    if (this.dropSound) this.playSound(this.dropSound, 30, true);
  }
  /** Put in a slot (hands count as slots: "l_hand"/"r_hand") */
  equipped(user: Mob, slot: string) {}

  /** override if this item can go in a specific slot only under conditions */
  mobCanEquip(user: Mob, slot: string): boolean {
    return true;
  }

  /** What to draw on the mob when held */
  inhandOverlay(hand: "l" | "r"): Overlay | null {
    const state = this.itemState ?? this.iconState;
    if (!state) return null;
    return { icon: dmiPath(hand === "l" ? this.lefthandFile : this.righthandFile), state, layer: 20 };
  }

  /** What to draw on the mob when worn in a slot. game/mobs sets the default icon per slot */
  wornOverlay(defaultIcon: string, layer: number): Overlay {
    return {
      icon: dmiPath(this.mobOverlayIcon ?? defaultIcon),
      state: this.wornIconState ?? this.itemState ?? this.iconState,
      layer,
      color: this.color ?? undefined,
    };
  }

  /** EMPs hit whatever's inside too (cells in guns, stuff in bags) */
  override empAct(severity: number) {
    world.events.emit("empAct", this, severity);
    for (const c of this.contents) c.empAct(severity);
  }

  /** A short tool check: is this a screwdriver etc */
  isTool(behaviour: string) {
    return this.toolBehaviour === behaviour;
  }

  /** Use a tool with a delay and a sound. Resolves true if it finished without being interrupted */
  async useTool(target: Atom, user: Mob, delayDs: number, volume = 50): Promise<boolean> {
    // Some tools have a list of sounds (screwdrivers). Pick one, like the original pick(usesound)
    const sound = (): string | null => {
      const s = this.usesound as unknown;
      if (Array.isArray(s)) return s.length ? String(s[Math.floor(Math.random() * s.length)]) : null;
      return typeof s === "string" && s ? s : null;
    };
    const first = sound();
    if (first) this.playSound(first, volume, true);
    if (delayDs <= 0) return true;
    const ok = await user.doAfter(delayDs * this.toolspeed, target);
    const second = sound();
    if (ok && second && delayDs > 0) this.playSound(second, volume, true);
    return ok;
  }

  /** A weight class name for examine text */
  weightName(): string {
    return ["", "tiny", "small", "normal-sized", "bulky", "huge", "gigantic"][this.wClass] ?? "weird";
  }

  override examine(user: Mob): string[] {
    const lines = super.examine(user);
    lines[0] = lines[0].replace(/\.$/, `. It is a ${this.weightName()} item.`);
    return lines;
  }

  override attackHand(user: Mob): boolean {
    // Picking things up. The original put this in attack_hand too so we're faithful
    if (this.anchored) return false;
    return user.putInActiveHand(this, true);
  }
}
