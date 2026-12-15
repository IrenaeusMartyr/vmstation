// The anti-magic component (datums/components/anti_magic.dm) and mob/anti_magic_check(). Worn or held in an allowed
// slot, an item with the component protects its wearer from magic, holy power, or psychic influence (tinfoil), each
// block costing charges until it runs out. Mobs are protected by the antimagic and holy traits too. The tinfoil hat
// (clothing/head/misc_special.dm) is here: its six charges protect the mind, and it fills its wearer with conspiracy
// theories until it warps.
import { Clothing } from "../items/items";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Carbon, Human } from "../mobs/human";
import { gainTrauma, newTrauma, TRAUMA_RESILIENCE_MAGIC, type BrainTrauma } from "../medical/traumas";
import { pick } from "../util";

/** ITEM_SLOT_* bits */
export const ITEM_SLOT = {
  OCLOTHING: 1 << 0, ICLOTHING: 1 << 1, GLOVES: 1 << 2, EYES: 1 << 3, EARS: 1 << 4, MASK: 1 << 5, HEAD: 1 << 6, FEET: 1 << 7,
  ID: 1 << 8, BELT: 1 << 9, BACK: 1 << 10, POCKET: 1 << 11, DENYPOCKET: 1 << 12, NECK: 1 << 13, HANDS: 1 << 14, BACKPACK: 1 << 15, SUITSTORE: 1 << 16,
};

/** slotdefine2slotbit() */
export function slotBit(slot: string): number {
  switch (slot) {
    case "back": return ITEM_SLOT.BACK;
    case "wear_mask": return ITEM_SLOT.MASK;
    case "neck": return ITEM_SLOT.NECK;
    case "belt": return ITEM_SLOT.BELT;
    case "wear_id": return ITEM_SLOT.ID;
    case "ears": return ITEM_SLOT.EARS;
    case "glasses": return ITEM_SLOT.EYES;
    case "gloves": return ITEM_SLOT.GLOVES;
    case "head": return ITEM_SLOT.HEAD;
    case "shoes": return ITEM_SLOT.FEET;
    case "wear_suit": return ITEM_SLOT.OCLOTHING;
    case "w_uniform": return ITEM_SLOT.ICLOTHING;
    case "l_store": case "r_store": return ITEM_SLOT.POCKET;
    case "l_hand": case "r_hand": case "hands": return ITEM_SLOT.HANDS;
    case "s_store": return ITEM_SLOT.SUITSTORE;
  }
  return 0;
}

export interface AntiMagic {
  magic: boolean;
  holy: boolean;
  psychic: boolean;
  allowedSlots: number;
  charges: number;
  blocksSelf: boolean;
  reaction?(user: Mob, chargecost: number): void;
  expire?(user: Mob): void;
}
const components = new WeakMap<Atom, AntiMagic>();

/** AddComponent(/datum/component/anti_magic, ...): a new one replaces the old */
export function addAntiMagic(parent: Atom, magic = false, holy = false, psychic = false, allowedSlots?: number | null, charges?: number | null, blocksSelf = true, reaction?: AntiMagic["reaction"], expire?: AntiMagic["expire"]) {
  components.set(parent, { magic, holy, psychic, allowedSlots: allowedSlots || ~ITEM_SLOT.BACKPACK, charges: charges ?? Infinity, blocksSelf, reaction, expire });
}
export function removeAntiMagic(parent: Atom) {
  components.delete(parent);
}

/** The items a mob has equipped, with the slot each is in */
function equippedItems(m: Mob): [Item, string][] {
  const out: [Item, string][] = [];
  m.held.forEach((I, i) => {
    if (I) out.push([I, i === 0 ? "l_hand" : "r_hand"]);
  });
  const slots = (m as Mob & { slots?: Record<string, Item | null | undefined> }).slots;
  if (slots) for (const [slot, I] of Object.entries(slots)) if (I) out.push([I, slot]);
  return out;
}

/**
 * anti_magic_check(): what protects the mob from this kind of influence, if anything. Every matching item pays its
 * charges, as each answers COMSIG_MOB_RECEIVE_MAGIC; one of them is returned.
 */
export function antiMagicCheck(m: Mob, magic = true, holy = false, tinfoil = false, chargecost = 1, self = false): Atom | null {
  if (!magic && !holy && !tinfoil) return null;
  const sources: Atom[] = [];
  for (const [I, slot] of equippedItems(m)) {
    const C = components.get(I);
    if (!C || !(C.allowedSlots & slotBit(slot))) continue;
    if (!((magic && C.magic) || (holy && C.holy) || (tinfoil && C.psychic)) || (self && !C.blocksSelf)) continue;
    sources.push(I);
    C.reaction?.(m, chargecost);
    C.charges -= chargecost;
    if (C.charges <= 0) {
      components.delete(I);
      C.expire?.(m);
    }
  }
  if (sources.length) return pick(sources);
  const traits = (m as Mob & { traits?: Set<Trait> }).traits;
  if ((magic && traits?.has(Trait.AntiMagic)) || (holy && traits?.has(Trait.Holy))) return m;
  return null;
}

// The items that carry it
const SPAWN_COMPONENTS: [string, (a: Atom) => void][] = [
  ["/obj/item/clothing/suit/space/hardsuit/wizard", (a) => addAntiMagic(a, true, false, false, ITEM_SLOT.OCLOTHING, Infinity, false)],
  ["/obj/item/immortality_talisman", (a) => addAntiMagic(a, true, true, true)],
  // The paranormal hardsuit's two Initialize() procs both run; the second component replaces the first
  ["/obj/item/clothing/suit/space/hardsuit/ert/paranormal", (a) => addAntiMagic(a, true, true, true, ITEM_SLOT.OCLOTHING)],
  ["/obj/item/nullrod", (a) => addAntiMagic(a, true, true, false, null, null, false)],
  ["/obj/item/storage/book/bible", (a) => addAntiMagic(a, false, true)],
];
world.events.on("atomSpawned", (a: Atom) => {
  for (const [path, add] of SPAWN_COMPONENTS) if (a.isType(path)) return void add(a);
});

/** /obj/item/clothing/head/foilhat */
export class FoilHat extends Clothing {
  override type = "/obj/item/clothing/head/foilhat";
  /** microwave_act(): microwaving it warps it */
  override microwaveAct(M: Atom | null): Item | null {
    const r = super.microwaveAct(M);
    if (!this.warped) this.warpUp();
    return r;
  }
  warped = false;
  private paranoia: BrainTrauma | null = null;
  override initialize() {
    super.initialize();
    if (!this.warped) addAntiMagic(this, false, false, true, ITEM_SLOT.HEAD, 6, true, undefined, () => this.warpUp());
    else this.warpUp();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "head" || this.warped || !(user instanceof Carbon)) return;
    this.paranoia?.qdel();
    const paranoia = newTrauma("/datum/brain_trauma/mild/phobia/conspiracies");
    paranoia.clonable = false;
    this.paranoia = paranoia;
    gainTrauma(user, paranoia, TRAUMA_RESILIENCE_MAGIC);
    user.toChat("<span class='warning'>As you don the foiled hat, an entire world of conspiracy theories and seemingly insane ideas suddenly rush into your mind. What you once thought unbelievable suddenly seems.. undeniable. Everything is connected and nothing happens just by accident. You know too much and now they're out to get you. </span>");
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.paranoia?.qdel();
    this.paranoia = null;
  }
  /** Taking it off your own head: they would get into your mind */
  override attackHand(user: Mob) {
    if (!this.warped && user instanceof Human && user.slots.head === this) {
      user.toChat("<span class='userdanger'>Why would you want to take this off? Do you want them to get into your mind?!</span>");
      return true;
    }
    return super.attackHand(user);
  }
  /** MouseDrop(): God Im sorry */
  override allowMouseDropToHand(user: Mob) {
    if (!this.warped && user instanceof Carbon && (user as Human).slots.head === this) {
      user.toChat("<span class='userdanger'>Why would you want to take this off? Do you want them to get into your mind?!</span>");
      return false;
    }
    return super.allowMouseDropToHand(user);
  }
  warpUp() {
    this.name = "scorched tinfoil hat";
    this.desc = "A badly warped up hat. Quite unprobable this will still work against any of fictional and contemporary dangers it used to.";
    this.warped = true;
    const target = this.loc;
    if (!(target instanceof Human) || !this.paranoia || target.slots.head !== this) return;
    this.paranoia.qdel();
    this.paranoia = null;
    if (target.unconsciousUntil <= Date.now()) target.toChat("<span class='warning'>Your zealous conspirationism rapidly dissipates as the donned hat warps up into a ruined mess. All those theories starting to sound like nothing but a ridicolous fanfare.</span>");
  }
}
registerType("/obj/item/clothing/head/foilhat", FoilHat);

void e;
