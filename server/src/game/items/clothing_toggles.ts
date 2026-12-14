// Clothing with moving parts. Ported from modules/clothing/suits/toggles.dm, spacesuits/hardsuit.dm (the helmet
// toggling, helmet lights and the syndicate suit's EVA/combat modes), shoes/magboots.dm, masks/_masks.dm
// (adjustmask) and masks/hailer.dm.
//
// Hooded suits pull their hood up from an action button, toggle suits (labcoats, jackets) open and close with an
// alt-click, hardsuits deploy their helmet, whose lamp switches on in hand, magboots clamp you to the floor, masks
// push out of the way, and the security Compli-o-Nator shouts at people
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Clothing } from "./items";
import { Mask } from "./clothing_speech";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { rand } from "../util";
import { SSobj } from "../../controllers/subsystems";
import { GeigerSound } from "../looping_sound";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const NODROP = 2;
const STOPSPRESSUREDAMAGE = 2;
const initialOf = <T>(i: Item, key: string) => (resolvedVars(i.type) as Record<string, unknown>)[key] as T | undefined;

/** Put a part (hood, helmet) on the wearer's head, or say why not */
function raiseOntoHead(h: Human, part: Item, suit: Item, what: string): boolean {
  if (h.slots.wear_suit !== suit) return h.toChat(`<span class='warning'>You must be wearing ${e(suit.name)} to ${what}!</span>`), false;
  if (h.slots.head) return h.toChat("<span class='warning'>You're already wearing something on your head!</span>"), false;
  return h.equipToSlot(part, "head", true) && (h.slots.head as Item | null) === part;
}
/** Back into its suit, off whoever has it on */
function stowPart(part: Item, suit: Item) {
  const holder = part.loc;
  if (holder instanceof Human) holder.unequip(part, true);
  part.forceMove(suit);
}

// ---- hooded suits ----
export class HoodedSuit extends Clothing {
  override type = "/obj/item/clothing/suit/hooded";
  hood: Hood | null = null;
  suittoggled = false;
  override initialize() {
    super.initialize();
    const path = pathOf(resolvedVars(this.type).hoodtype) ?? "/obj/item/clothing/head/hooded/winterhood";
    this.hood = world.spawn<Hood>(path, this);
    this.hood.suit = this;
  }
  baseState() {
    return String(initialOf<string>(this, "iconState") ?? this.iconState);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "wear_suit") this.removeHood();
    else user.addAction({ id: `hood_${this.id}`, name: "Toggle Hood", icon: this.icon, state: this.iconState, use: () => this.toggleHood() });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`hood_${this.id}`);
    this.removeHood();
  }
  removeHood() {
    this.iconState = this.baseState();
    this.suittoggled = false;
    if (this.hood && !this.hood.destroyed && this.hood.loc !== this) stowPart(this.hood, this);
  }
  toggleHood() {
    if (this.suittoggled) return this.removeHood();
    const h = this.loc;
    if (!(h instanceof Human) || !this.hood) return;
    if (!raiseOntoHead(h, this.hood, this, "put up the hood")) return;
    this.suittoggled = true;
    this.iconState = `${this.baseState()}_t`;
    h.updateIcon();
  }
  override qdel() {
    this.hood?.qdel();
    super.qdel();
  }
}
export class Hood extends Clothing {
  override type = "/obj/item/clothing/head/hooded";
  suit: HoodedSuit | null = null;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "head") this.suit?.removeHood();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.suit && this.loc !== this.suit) this.addTimer(() => this.suit?.removeHood(), 0);
  }
}

// ---- toggle suits (labcoats, jackets, hoodies) ----
export class ToggleSuit extends Clothing {
  override type = "/obj/item/clothing/suit/toggle";
  suittoggled = false;
  togglename = "buttons";
  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    this.suitToggle(user);
    return true;
  }
  suitToggle(user: Mob) {
    user.toChat(`<span class='notice'>You toggle ${e(this.name)}'s ${e(this.togglename)}.</span>`);
    const base = String(initialOf<string>(this, "iconState") ?? this.iconState);
    this.suittoggled = !this.suittoggled;
    this.iconState = this.suittoggled ? `${base}_t` : base;
    (this.loc as Human | null)?.updateIcon?.();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`Alt-click on ${e(this.name)} to toggle the ${e(this.togglename)}.`);
    return out;
  }
}

// ---- hardsuits ----
export class HardsuitHelmet extends Clothing {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit";
  basestate = "hardsuit";
  brightnessOn = 4;
  on = false;
  override itemColor: string | null = "engineering";
  suit: Hardsuit | null = null;
  /** The radiation counted this tick, the smoothed record of it, and the quiet ticks since */
  radCount = 0;
  radRecord = 0;
  graceCount = 0;
  /** The built-in geiger counter, clicking straight into the wearer's ears */
  private soundloop: GeigerSound | null = null;
  override initialize() {
    super.initialize();
    this.soundloop = new GeigerSound([], false, true);
    this.soundloop.volume = 5;
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  override radAct(severity: number) {
    super.radAct(severity);
    this.radCount += severity;
  }
  /** process(): the geiger follows the radiation smoothed over five ticks, going quiet after two without any */
  process() {
    const loop = this.soundloop;
    if (!loop) return;
    if (!this.radCount) {
      this.graceCount++;
      if (this.graceCount === 2) loop.lastRadiation = 0;
      return;
    }
    this.graceCount = 0;
    this.radRecord -= this.radRecord / 5;
    this.radRecord += this.radCount / 5;
    this.radCount = 0;
    loop.lastRadiation = this.radRecord;
  }
  override attackSelf(user: Mob) {
    this.on = !this.on;
    this.iconState = `${this.basestate}${this.on ? 1 : 0}-${this.itemColor}`;
    this.lightRange = this.on ? this.brightnessOn : 0;
    (user as Human).updateIcon?.();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "head") {
      this.suit?.removeHelmet();
      this.soundloop?.stop(user);
    } else {
      this.soundloop?.start(user);
      user.addAction({ id: `helmetlight_${this.id}`, name: "Toggle Helmet Light", icon: this.icon, state: this.iconState, use: (m) => this.attackSelf(m) });
    }
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`helmetlight_${this.id}`);
    if (this.suit) this.soundloop?.stop(user);
    if (this.suit && this.loc !== this.suit) this.addTimer(() => this.suit?.removeHelmet(), 0);
  }
  displayVisorMessage(msg: string) {
    const w = this.loc;
    if (w instanceof Human) w.toChat(`<b><span class='robot'>${e(msg)}</span></b>`);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.displayVisorMessage(`${severity > 1 ? "Light" : "Strong"} electromagnetic pulse detected!`);
  }
}
export class Hardsuit extends Clothing {
  override type = "/obj/item/clothing/suit/space/hardsuit";
  helmet: HardsuitHelmet | null = null;
  suittoggled = false;
  /** A built-in jetpack (the jetpack var), fed from the tank in suit storage. Not called jetpack: the typetree owns that name */
  suitJetpack: (Item & { on: boolean; toggle(user: Mob): void; turnOff(): void }) | null = null;
  override initialize() {
    super.initialize();
    const jp = pathOf(resolvedVars(this.type).jetpack);
    if (jp) this.suitJetpack = world.spawn(jp, this) as Hardsuit["suitJetpack"];
    const path = pathOf(resolvedVars(this.type).helmettype);
    if (!path) return;
    this.helmet = world.spawn<HardsuitHelmet>(path, this);
    this.helmet.suit = this;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/tank/jetpack/suit")) {
      if (this.suitJetpack) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} already has a jetpack installed.</span>`), true;
      if (this.loc === user && user instanceof Human && user.slots.wear_suit === this) return user.toChat("<span class='warning'>You cannot install the upgrade to this while wearing it.</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.suitJetpack = item as Hardsuit["suitJetpack"];
      user.toChat(`<span class='notice'>You successfully install the jetpack into ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    if (item.toolBehaviour === "screwdriver") {
      if (!this.suitJetpack) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} has no jetpack installed.</span>`), true;
      if (user instanceof Human && user.slots.wear_suit === this) return user.toChat(`<span class='warning'>You cannot remove the jetpack from ${escapeHtml(this.name)} while wearing it.</span>`), true;
      this.suitJetpack.turnOff();
      this.suitJetpack.forceMove(this.getTurf());
      this.suitJetpack = null;
      user.toChat(`<span class='notice'>You successfully remove the jetpack from ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    const jp = this.suitJetpack;
    if (jp && slot === "wear_suit") user.addAction({ id: `suitjet_${this.id}`, name: "Toggle Jetpack", icon: "icons/mob/actions/actions_items", state: "jetboot", use: () => jp.toggle(user) });
    if (!this.helmet) return;
    if (slot !== "wear_suit") return this.removeHelmet();
    // Powersuit chassis bring their own helmet
    if (this.itemFlags & NODROP) return;
    user.addAction({ id: `helmet_${this.id}`, name: "Toggle Helmet", icon: this.icon, state: this.iconState, use: () => this.toggleHelmet() });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`helmet_${this.id}`);
    user.removeAction(`suitjet_${this.id}`);
    this.suitJetpack?.turnOff();
    this.removeHelmet();
  }
  removeHelmet() {
    const h = this.helmet;
    if (!h || h.destroyed) return;
    this.suittoggled = false;
    if (h.loc === this) return;
    const wearer = h.loc;
    if (h.on && wearer instanceof Living) h.attackSelf(wearer);
    stowPart(h, this);
    if (wearer instanceof Human) {
      wearer.toChat("<span class='notice'>The helmet on the hardsuit disengages.</span>");
      this.playSound("sound/mecha/mechmove03.ogg", 50, true);
    }
  }
  toggleHelmet() {
    const h = this.loc;
    if (!this.helmet) return;
    if (this.suittoggled) return this.removeHelmet();
    if (!(h instanceof Human)) return;
    if (!raiseOntoHead(h, this.helmet, this, "engage the helmet")) return;
    h.toChat("<span class='notice'>You engage the helmet on the hardsuit.</span>");
    this.suittoggled = true;
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
  }
  override qdel() {
    if (this.helmet) {
      this.helmet.suit = null;
      this.helmet.qdel();
    }
    super.qdel();
  }
}
/** The blood-red (and elite) syndicate helmet: switching modes trades space protection for speed */
export class SyndiHardsuitHelmet extends HardsuitHelmet {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit/syndi";
  override on = true;
  override attackSelf(user: Mob) {
    if (user.loc !== user.getTurf()) return user.toChat(`<span class='warning'>You cannot toggle your helmet while in this ${e(user.loc?.name ?? "place")}!</span>`);
    this.on = !this.on;
    const v = resolvedVars(this.type) as { name?: string; desc?: string; altDesc?: string };
    if (this.on) {
      user.toChat("<span class='notice'>You switch your hardsuit to EVA mode, sacrificing speed for space protection.</span>");
      this.name = v.name ?? this.name;
      this.desc = v.desc ?? this.desc;
      this.lightRange = this.brightnessOn;
      this.clothingFlags |= STOPSPRESSUREDAMAGE;
    } else {
      user.toChat("<span class='notice'>You switch your hardsuit to combat mode and can now run at full speed.</span>");
      this.name = `${v.name ?? this.name} (combat)`;
      this.desc = v.altDesc ?? this.desc;
      this.lightRange = 0;
      this.clothingFlags &= ~STOPSPRESSUREDAMAGE;
    }
    this.iconState = `${this.basestate}${this.on ? 1 : 0}-${this.itemColor}`;
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
    this.toggleHardsuitMode(user);
    (user as Human).updateIcon?.();
  }
  /** The suit follows the helmet */
  toggleHardsuitMode(_user: Mob) {
    const s = this.suit ?? ((this.loc as Human | null)?.slots?.wear_suit as Hardsuit | null);
    if (!(s instanceof Hardsuit)) return;
    const v = resolvedVars(s.type) as { name?: string; desc?: string; altDesc?: string };
    if (this.on) {
      s.name = v.name ?? s.name;
      s.desc = v.desc ?? s.desc;
      s.slowdown = 1;
      s.clothingFlags |= STOPSPRESSUREDAMAGE;
    } else {
      s.name = `${v.name ?? s.name} (combat)`;
      s.desc = v.altDesc ?? s.desc;
      s.slowdown = 0;
      s.clothingFlags &= ~STOPSPRESSUREDAMAGE;
    }
    s.iconState = `hardsuit${this.on ? 1 : 0}-${this.itemColor}`;
  }
}

// ---- magboots ----
export class Magboots extends Clothing {
  override type = "/obj/item/clothing/shoes/magboots";
  magbootState = "magboots";
  magpulse = 0;
  slowdownActive = 2;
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
  if (!mask.maskAdjusted) {
    mask.iconState = base;
    mask.clothingFlags |= visorFlags;
    user?.toChat(`<span class='notice'>You push ${e(mask.name)} back into place.</span>`);
  } else {
    mask.iconState = `${base}_up`;
    mask.clothingFlags &= ~visorFlags;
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
export class BreathMask extends Clothing {
  override type = "/obj/item/clothing/mask/breath";
  override attackSelf(user: Mob) {
    adjustMask(this, user);
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) && this.loc !== user) return false;
    adjustMask(this, user);
    return true;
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
export class SecHailer extends Clothing {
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
    if (this.cooldown >= world.time - 30) return; // Stops people being jerks
    this.recentUses++;
    if (this.cooldownSpecial < world.time - 180) this.recentUses = 0; // A better cooldown that burns jerks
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
registerType("/obj/item/clothing/suit/toggle", ToggleSuit);
registerType("/obj/item/clothing/head/helmet/space/hardsuit", HardsuitHelmet);
registerType("/obj/item/clothing/head/helmet/space/hardsuit/syndi", SyndiHardsuitHelmet);
registerType("/obj/item/clothing/suit/space/hardsuit", Hardsuit);
registerType("/obj/item/clothing/shoes/magboots", Magboots);
/** The ancient prototype hardsuit's servos clank on every third step while it's worn */
export class AncientHardsuit extends Hardsuit {
  override type = "/obj/item/clothing/suit/space/hardsuit/ancient";
  footstep = 1;
  /** The mob whose moves we hear; dropped() stops listening but keeps the reference, so wearing it again on the same mob stays silent */
  private listeningTo: Mob | null = null;
  private listening = false;
  /** on_mob_move() */
  onMobMove() {
    const H = this.loc;
    if (!(H instanceof Human) || H.getSlot("wear_suit") !== this) return;
    if (this.footstep > 1) {
      this.playSound("sound/effects/servostep.ogg", 100, true);
      this.footstep = 0;
    } else this.footstep++;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "wear_suit") {
      if (this.listeningTo) this.listening = false;
      return;
    }
    if (this.listeningTo === user) return;
    this.listeningTo = user;
    this.listening = true;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.listeningTo) this.listening = false;
  }
  override destroy() {
    this.listeningTo = null;
    this.listening = false;
    super.destroy();
  }
  /** Whether the suit is registered on this mob's COMSIG_MOVABLE_MOVED */
  hears(M: Mob): boolean {
    return this.listening && this.listeningTo === M;
  }
}
world.events.on("movableMoved", (M: unknown) => {
  if (!(M instanceof Human)) return;
  const suit = M.getSlot("wear_suit");
  if (suit instanceof AncientHardsuit && suit.hears(M)) suit.onMobMove();
});
registerType("/obj/item/clothing/suit/space/hardsuit/ancient", AncientHardsuit);
registerType("/obj/item/clothing/mask/breath", BreathMask);
registerType("/obj/item/clothing/mask/gas/sechailer", SecHailer);
registerType("/obj/item/clothing/mask/gas/welding", WeldingMask);
registerType("/obj/item/clothing/mask/balaclava", Balaclava);
