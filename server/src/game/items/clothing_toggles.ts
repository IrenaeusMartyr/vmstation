// Clothing with moving parts. Ported from modules/clothing/suits/toggles.dm (hoods and toggle suits; hardsuits are in
// hardsuits.ts), shoes/magboots.dm, masks/_masks.dm (adjustmask) and masks/hailer.dm.
//
// Hooded suits pull their hood up from an action button, toggle suits (labcoats, jackets) open and close with an
// alt-click, magboots clamp you to the floor, masks push out of the way, and the security Compli-o-Nator shouts at
// people
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars } from "../../engine/typetree";
import { raiseOntoHead, stowPart } from "./suit_parts";
import { Shoes, Clothing } from "./items";
import { Mask } from "./clothing_speech";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { rand } from "../util";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const STOPSPRESSUREDAMAGE = 2;
const initialOf = <T>(i: Item, key: string) => (resolvedVars(i.type) as Record<string, unknown>)[key] as T | undefined;

// ---- hooded suits ----
/** /obj/item/clothing/suit/hooded: winter coats and chaplain hoodies, with the Toggle Hood button */
export class HoodedSuit extends Clothing {
  override type = "/obj/item/clothing/suit/hooded";
  hood: Hood | null = null;
  suittoggled = false;
  override initialize() {
    super.initialize();
    this.makeHood();
  }
  override destroy() {
    super.destroy();
    this.hood?.qdel();
    this.hood = null;
  }
  /** MakeHood() */
  makeHood() {
    if (this.hood) return;
    const path = pathOf(resolvedVars(this.type).hoodtype);
    if (!path) return;
    this.hood = world.spawn<Hood>(path, this);
    this.hood.suit = this;
  }
  uiActionClick() {
    this.toggleHood();
  }
  override equipped(user: Mob, slot: string) {
    if (slot !== "wear_suit") this.removeHood();
    super.equipped(user, slot);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.removeHood();
  }
  /** RemoveHood() */
  removeHood() {
    this.iconState = String(initial(this.type, "iconState"));
    this.suittoggled = false;
    const hood = this.hood;
    if (!hood || hood.destroyed || hood.loc === this) return;
    const H = hood.loc;
    stowPart(hood, this);
    if (H instanceof Human) H.updateIcon();
  }
  /** ToggleHood() */
  toggleHood() {
    if (this.suittoggled) return this.removeHood();
    const H = this.loc;
    if (!(H instanceof Human) || !this.hood || !raiseOntoHead(H, this.hood, this, "put up the hood")) return;
    this.suittoggled = true;
    this.iconState = `${String(initial(this.type, "iconState"))}_t`;
    H.updateIcon();
  }
}
/** /obj/item/clothing/head/hooded */
export class Hood extends Clothing {
  override type = "/obj/item/clothing/head/hooded";
  suit: HoodedSuit | null = null;
  override destroy() {
    this.suit = null;
    super.destroy();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    // Once it has left the head it goes back into the suit
    if (this.suit && this.loc !== this.suit) this.addTimer(() => this.suit?.removeHood(), 0);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "head") return;
    if (this.suit) this.suit.removeHood();
    else this.qdel();
  }
}
/** The carp hood: space carp take its wearer for one of their own */
export class CarpHood extends Hood {
  override type = "/obj/item/clothing/head/hooded/carp_hood";
  private onHead = false;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.onHead = slot === "head";
    if (this.onHead && !user.faction.includes("carp")) user.faction = [...user.faction, "carp"];
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.onHead) user.faction = user.faction.filter((f) => f !== "carp");
    this.onHead = false;
  }
}

// ---- toggle suits (labcoats, jackets, hoodies) ----
/** /obj/item/clothing/suit/toggle: exosuits with two looks, switched with an alt-click or their button */
export class ToggleSuit extends Clothing {
  override type = "/obj/item/clothing/suit/toggle";
  suittoggled = false;
  togglename = "buttons";
  override altClick(user: Mob) {
    super.altClick(user);
    if (!user.adjacent(this) || user.incapacitated()) return false;
    this.suitToggle(user);
    return true;
  }
  uiActionClick(user: Mob) {
    this.suitToggle(user);
  }
  /** suit_toggle() */
  suitToggle(user: Mob) {
    if (user.incapacitated()) return;
    user.toChat(`<span class='notice'>You toggle ${e(this.name)}'s ${e(this.togglename)}.</span>`);
    this.suittoggled = !this.suittoggled;
    this.iconState = `${String(initial(this.type, "iconState"))}${this.suittoggled ? "_t" : ""}`;
    user.updateIcon();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`Alt-click on ${e(this.name)} to toggle the ${e(this.togglename)}.`);
    return out;
  }
}

// ---- magboots ----
export class Magboots extends Shoes {
  override type = "/obj/item/clothing/shoes/magboots";
  magbootState = "magboots";
  magpulse = 0;
  slowdownActive = 200;
  /** actions_types: /datum/action/item_action/toggle, "Toggle [name]" */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "in_backpack" && slot !== "legcuffed") user.addAction({ id: `magboots_${this.id}`, name: `Toggle ${this.name}`, icon: this.icon, state: this.iconState, use: (m) => this.attackSelf(m) });
    this.applyTraits(user, slot === "shoes");
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`magboots_${this.id}`);
    this.applyTraits(user, false);
  }
  /** mob_negates_gravity() reads the worn shoes' negates_gravity() */
  applyTraits(user: Mob, worn: boolean) {
    if (!(user instanceof Living)) return;
    if (worn && this.negatesGravity()) user.traits.add(Trait.NegatesGravity);
    else user.traits.delete(Trait.NegatesGravity);
  }
  /** toggle(): the "Toggle Magboots" verb, for whoever has them on them */
  override contextVerbs(user: Mob) {
    const verbs = super.contextVerbs(user);
    return user.holds(this) ? [...verbs, { name: "toggleMagboots", label: "Toggle Magboots" }] : verbs;
  }
  override runContextVerb(user: Mob, name: string) {
    if (name !== "toggleMagboots") return super.runContextVerb(user, name);
    if (user.holds(this) && user instanceof Living && !user.incapacitated()) this.attackSelf(user);
  }
  /** negates_gravity() */
  negatesGravity(): boolean {
    return (this.clothingFlags & NOSLIP) !== 0;
  }
  override attackSelf(user: Mob) {
    if (this.magpulse) {
      this.clothingFlags &= ~NOSLIP;
      this.slowdown = SHOES_SLOWDOWN;
    } else {
      this.clothingFlags |= NOSLIP;
      this.slowdown = this.slowdownActive;
    }
    this.magpulse = this.magpulse ? 0 : 1;
    this.iconState = `${this.magbootState}${this.magpulse}`;
    user.toChat(`<span class='notice'>You ${this.magpulse ? "enable" : "disable"} the mag-pulse traction system.</span>`);
    this.updateIcon();
    this.applyTraits(user, (user as Human).slots?.shoes === this);
    (user as Human).updateIcon?.();
    user.updateHud();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`Its mag-pulse traction system appears to be ${this.magpulse ? "enabled" : "disabled"}.`);
    return out;
  }
}
/** NOSLIP in clothing_flags */
const NOSLIP = 1 << 4;
/** SHOES_SLOWDOWN */
const SHOES_SLOWDOWN = 0;

// ---- masks you can push out of the way ----
/** adjustmask(): pulled down it seals nothing and works no internals */
export function adjustMask(mask: Clothing & { maskAdjusted?: boolean; savedFlags?: number }, user: Mob | null) {
  if (user && user.incapacitated()) return;
  mask.maskAdjusted = !mask.maskAdjusted;
  const base = String(initialOf<string>(mask, "iconState") ?? mask.iconState.replace(/_up$/, ""));
  const visorFlags = Number(initialOf<number>(mask, "visorFlags") ?? 8); // MASKINTERNALS
  const coveredInv = Number(initialOf<number>(mask, "visorFlagsInv") ?? 0);
  const coveredParts = Number(initialOf<number>(mask, "visorFlagsCover") ?? 0);
  if (!mask.maskAdjusted) {
    mask.iconState = base;
    mask.permeabilityCoefficient = Number(initialOf<number>(mask, "permeabilityCoefficient") ?? 1);
    mask.clothingFlags |= visorFlags;
    mask.flagsInv |= coveredInv;
    mask.flagsCover |= coveredParts;
    mask.slotFlags = Number(initialOf<number>(mask, "slotFlags") ?? mask.slotFlags);
    user?.toChat(`<span class='notice'>You push ${e(mask.name)} back into place.</span>`);
  } else {
    mask.iconState = `${base}_up`;
    mask.permeabilityCoefficient = 0;
    mask.clothingFlags &= ~visorFlags;
    mask.flagsInv &= ~coveredInv;
    mask.flagsCover &= ~coveredParts;
    const adjusted = initialOf<number>(mask, "adjustedFlags");
    if (adjusted) mask.slotFlags = adjusted;
    user?.toChat(`<span class='notice'>You push ${e(mask.name)} out of the way.</span>`);
    // Your internals stop with it
    if (user instanceof Human && (user.slots.wear_mask as Item | null) === mask && user.internal && !((user.slots.head as Clothing | null)?.clothingFlags! & STOPSPRESSUREDAMAGE)) user.toggleInternals();
  }
  (user as Human | null)?.updateIcon?.();
}
const ADJUSTABLE = ["/obj/item/clothing/mask/breath", "/obj/item/clothing/mask/gas/sechailer", "/obj/item/clothing/mask/surgical", "/obj/item/clothing/mask/bandana"];
world.events.on("itemEquipped", (item: Item, user: Mob, slot: string) => {
  if (slot !== "wear_mask" || !ADJUSTABLE.some((p) => item.isType(p)) || item.isType("/obj/item/clothing/mask/gas/sechailer/swat")) return;
  user.addAction({ id: `adjustmask_${item.id}`, name: "Adjust Mask", icon: item.icon, state: item.iconState, sourceItem: item, use: (m) => adjustMask(item as Clothing, m) });
});
world.events.on("itemUnequipped", (item: Item, user: Mob) => user.removeAction(`adjustmask_${item.id}`));

/** /obj/item/clothing/mask/gas/welding: attack_self() flips the visor */
export class WeldingMask extends Mask {
  override type = "/obj/item/clothing/mask/gas/welding";
  override attackSelf(user: Mob) {
    this.weldingVisorToggle(user);
  }
}

/** /obj/item/clothing/mask/balaclava: attack_self() adjusts it */
export class Balaclava extends Mask {
  override type = "/obj/item/clothing/mask/balaclava";
  override attackSelf(user: Mob) {
    adjustMask(this, user);
  }
}

/** The breath mask adjusts in hand too */
export class BreathMask extends Mask {
  override type = "/obj/item/clothing/mask/breath";
  override attackSelf(user: Mob) {
    adjustMask(this, user);
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) && this.loc !== user) return false;
    adjustMask(this, user);
    return true;
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), `<span class='notice'>Alt-click ${e(this.name)} to adjust it.</span>`];
  }
}

// ---- the Compli-o-Nator ----
const HAILS: [string, string][] = [
  ["HALT! HALT! HALT!", "halt"],
  ["Stop in the name of the Law.", "bobby"],
  ["Compliance is in your best interest.", "compliance"],
  ["Prepare for justice!", "justice"],
  ["Running will only increase your sentence.", "running"],
  ["Don't move, Creep!", "dontmove"],
  ["Down on the floor, Creep!", "floor"],
  ["Dead or alive you're coming with me.", "robocop"],
  ["God made today for the crooks we could not catch yesterday.", "god"],
  ["Freeze, Scum Bag!", "freeze"],
  ["Stop right there, criminal scum!", "imperial"],
  ["Stop or I'll bash you.", "bash"],
  ["Go ahead, make my day.", "harry"],
  ["Stop breaking the law, ass hole.", "asshole"],
  ["You have the right to shut the fuck up.", "stfu"],
  ["Shut up crime!", "shutup"],
  ["Face the wrath of the golden bolt.", "super"],
  ["I am, the LAW!", "dredd"],
];
const EMAGGED_HAIL = "FUCK YOUR CUNT YOU SHIT EATING COCKSTORM AND EAT A DONG FUCKING ASS RAMMING SHIT FUCK EAT PENISES IN YOUR FUCK FACE AND SHIT OUT ABORTIONS OF FUCK AND POO AND SHIT IN YOUR ASS YOU COCK FUCK SHIT MONKEY FUCK ASS WANKER FROM THE DEPTHS OF SHIT.";
export class SecHailer extends Mask {
  override type = "/obj/item/clothing/mask/gas/sechailer";
  /** 1 nice, 2 default, 3 everything, 4 broken restrictor */
  aggressiveness = 2;
  safety = true;
  brokenHailer = false;
  recentUses = 0;
  cooldown = -Infinity;
  cooldownSpecial = -Infinity;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_mask") user.addAction({ id: `halt_${this.id}`, name: "HALT!", icon: this.icon, state: this.iconState, use: (m) => this.halt(m) });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`halt_${this.id}`);
  }
  override attackSelf(user: Mob) {
    this.halt(user);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      const msgs: Record<number, [string, number]> = { 1: ["You set the restrictor to the middle position.", 2], 2: ["You set the restrictor to the last position.", 3], 3: ["You set the restrictor to the first position.", 1] };
      const m = msgs[this.aggressiveness];
      if (!m) return user.toChat("<span class='danger'>You adjust the restrictor but nothing happens, probably because it's broken.</span>"), true;
      user.toChat(`<span class='notice'>${m[0]}</span>`);
      this.aggressiveness = m[1];
      return true;
    }
    if (item.isTool("wirecutter")) {
      if (this.aggressiveness !== 4) {
        user.toChat("<span class='danger'>You broke the restrictor!</span>");
        this.aggressiveness = 4;
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (!this.safety) return false;
    this.safety = false;
    user?.toChat(`<span class='warning'>You silently fry ${e(this.name)}'s vocal circuit with the cryptographic sequencer.</span>`);
    return true;
  }
  halt(user: Mob) {
    if (!(user instanceof Living) || user.incapacitated()) return;
    if (this.brokenHailer) return user.toChat(`<span class='warning'>${e(this.name)}'s hailing system is broken.</span>`);
    if (this.cooldown >= world.time - 3000) return; // Stops people being jerks
    this.recentUses++;
    if (this.cooldownSpecial < world.time - 18000) this.recentUses = 0; // A better cooldown that burns jerks
    if (this.recentUses === 3) user.toChat(`<span class='warning'>${e(this.name)} is starting to heat up.</span>`);
    else if (this.recentUses === 4) user.toChat(`<span class='userdanger'>${e(this.name)} is heating up dangerously from overuse!</span>`);
    else if (this.recentUses >= 5) {
      this.brokenHailer = true;
      return user.toChat(`<span class='userdanger'>${e(this.name)}'s power modulator overloads and breaks.</span>`);
    }
    let text: string;
    let sound: string;
    if (!this.safety) {
      text = EMAGGED_HAIL;
      sound = "emag";
    } else {
      const [lo, hi] = ({ 1: [1, 5], 2: [1, 11], 3: [1, 18], 4: [12, 18] } as Record<number, [number, number]>)[this.aggressiveness] ?? [1, 11];
      [text, sound] = HAILS[rand(lo, hi) - 1];
    }
    user.audibleMessage(`${e(user.name)}'s Compli-o-Nator: <font color='red' size='4'><b>${e(text)}</b></font>`);
    this.playSound(`sound/voice/complionator/${sound}.ogg`, 100, false, 4);
    log(LogCategory.Say, `${user.userkey ?? user.name} (Compli-o-Nator): ${text}`);
    this.cooldown = world.time;
    this.cooldownSpecial = world.time;
  }
}

registerType("/obj/item/clothing/suit/hooded", HoodedSuit);
registerType("/obj/item/clothing/head/hooded", Hood);
registerType("/obj/item/clothing/head/hooded/carp_hood", CarpHood);
registerType("/obj/item/clothing/suit/toggle", ToggleSuit);
registerType("/obj/item/clothing/shoes/magboots", Magboots);
registerType("/obj/item/clothing/mask/breath", BreathMask);
registerType("/obj/item/clothing/mask/gas/sechailer", SecHailer);
registerType("/obj/item/clothing/mask/gas/welding", WeldingMask);
registerType("/obj/item/clothing/mask/balaclava", Balaclava);
