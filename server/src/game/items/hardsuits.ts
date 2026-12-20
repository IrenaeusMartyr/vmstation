// Hardsuits: spacesuits/hardsuit.dm, the hardsuit half of suits/toggles.dm and the hardsuits of
// spacesuits/miscellaneous.dm. The suit carries its helmet, raised from the Toggle Helmet button, and may have a
// jetpack fitted. (The shielded suits are in antag/wizard_gear.ts and the flight suit in flightsuit.ts.)
import { Helmet } from "./uniforms";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars } from "../../engine/typetree";
import { Clothing } from "./items";
import { Jetpack } from "./tanks";
import { raiseOntoHead, stowPart } from "./suit_parts";
import { Human } from "../mobs/human";
import { SSobj } from "../../controllers/subsystems";
import { GeigerSound } from "../looping_sound";
import { HudType } from "../huds";
import type { IntegratedDopplerArray } from "../machinery/doppler_array";
import { mindOf } from "../mind";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null));
/** item_flags */
const NODROP = 2;
/** clothing_flags */
const STOPSPRESSUREDAMAGE = 2;
/** flags_cover */
const HEADCOVERSEYES = 1 << 2;
const HEADCOVERSMOUTH = 1 << 4;
/** body_parts_covered */
const HEAD = 1 << 0;
/** CHEST | GROIN | LEGS | FEET | ARMS | HANDS */
const BELOW_THE_NECK = (1 << 1) | (1 << 2) | (3 << 3) | (3 << 5) | (3 << 7) | (3 << 9);

/** /obj/item/clothing/head/helmet/space/hardsuit */
export class HardsuitHelmet extends Helmet {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit";
  basestate = "hardsuit";
  /** luminosity when on */
  brightnessOn = 4;
  on = false;
  /** Determines used sprites: hardsuit[on]-[color] and hardsuit[on]-[color]2 (lying down sprite) */
  override itemColor: string | null = "engineering";
  suit: Hardsuit | null = null;
  /** The radiation counted this tick, the smoothed record of it, and the quiet ticks since */
  radCount = 0;
  radRecord = 0;
  graceCount = 0;
  /** The built-in geiger counter, clicking straight into the wearer's ears */
  private soundloop!: GeigerSound;
  override initialize() {
    super.initialize();
    this.soundloop = new GeigerSound([], false, true);
    this.soundloop.volume = 5;
    SSobj.processing.add(this);
  }
  override destroy() {
    if (this.suit) this.suit.helmet = null;
    super.destroy();
    SSobj.processing.delete(this);
  }
  override attackSelf(user: Mob): void {
    this.on = !this.on;
    this.iconState = `${this.basestate}${this.on ? 1 : 0}-${this.itemColor}`;
    user.updateIcon();
    this.lightRange = this.on ? this.brightnessOn : 0;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (!this.suit) return;
    this.soundloop.stop(user);
    // Once it has left the slot, or the hand, it goes back into the suit
    if (this.loc !== this.suit) this.addTimer(() => this.suit?.removeHelmet(), 0);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "head") this.soundloop.start(user);
    else if (this.suit) {
      this.suit.removeHelmet();
      this.soundloop.stop(user);
    } else this.qdel();
  }
  /** display_visor_message() */
  displayVisorMessage(msg: string) {
    const wearer = this.loc;
    if (msg && wearer instanceof Human) wearer.toChat(`<b><span class='robot'>${e(msg)}</span></b>`);
  }
  override radAct(severity: number) {
    super.radAct(severity);
    this.radCount += severity;
  }
  /** process(): the geiger follows the radiation smoothed over five ticks, going quiet after two without any */
  process() {
    if (!this.radCount) {
      this.graceCount++;
      if (this.graceCount === 2) this.soundloop.lastRadiation = 0;
      return;
    }
    this.graceCount = 0;
    this.radRecord -= this.radRecord / 5;
    this.radRecord += this.radCount / 5;
    this.radCount = 0;
    this.soundloop.lastRadiation = this.radRecord;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.displayVisorMessage(`${severity > 1 ? "Light" : "Strong"} electromagnetic pulse detected!`);
  }
}

/** /obj/item/clothing/suit/space/hardsuit */
export class Hardsuit extends Clothing {
  override type = "/obj/item/clothing/suit/space/hardsuit";
  helmet: HardsuitHelmet | null = null;
  suittoggled = false;
  /** The jetpack var: an upgrade running on the tank in suit storage. Not called jetpack, which the typetree fills with a path */
  suitJetpack: Jetpack | null = null;
  override initialize() {
    const jetpack = pathOf(resolvedVars(this.type).jetpack);
    if (jetpack) this.suitJetpack = world.spawn<Jetpack>(jetpack, this);
    this.makeHelmet();
    super.initialize();
  }
  override destroy() {
    if (this.helmet) {
      const helmet = this.helmet;
      helmet.suit = null;
      helmet.qdel();
    }
    this.suitJetpack?.qdel();
    super.destroy();
  }
  private get helmettype(): string | null {
    return pathOf(resolvedVars(this.type).helmettype);
  }
  /** MakeHelmet() */
  makeHelmet() {
    const path = this.helmettype;
    if (!path || this.helmet) return;
    this.helmet = world.spawn<HardsuitHelmet>(path, this);
    this.helmet.suit = this;
  }
  override attackSelf(user: Mob): void {
    user.changeNextMove(800); // CLICK_CD_MELEE
    super.attackSelf(user);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    const worn = user instanceof Human && user.slots.wear_suit === this;
    if (item instanceof Jetpack && item.isType("/obj/item/tank/jetpack/suit")) {
      if (this.suitJetpack) {
        user.toChat(`<span class='warning'>${e(this.name)} already has a jetpack installed.</span>`);
        return true;
      }
      // Make sure the player is not wearing the suit before applying the upgrade.
      if (worn) {
        user.toChat(`<span class='warning'>You cannot install the upgrade to ${e(this.name)} while wearing it.</span>`);
        return true;
      }
      if (user.transferItemTo(item, this)) {
        this.suitJetpack = item;
        user.toChat(`<span class='notice'>You successfully install the jetpack into ${e(this.name)}.</span>`);
        return true;
      }
    } else if (item.isTool("screwdriver")) {
      if (!this.suitJetpack) {
        user.toChat(`<span class='warning'>${e(this.name)} has no jetpack installed.</span>`);
        return true;
      }
      if (worn) {
        user.toChat(`<span class='warning'>You cannot remove the jetpack from ${e(this.name)} while wearing it.</span>`);
        return true;
      }
      this.suitJetpack.turnOff(user);
      this.suitJetpack.forceMove(this.getTurf());
      this.suitJetpack = null;
      user.toChat(`<span class='notice'>You successfully remove the jetpack from ${e(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override equipped(user: Mob, slot: string) {
    if (slot !== "wear_suit") this.removeHelmet();
    super.equipped(user, slot);
    if (slot === "wear_suit") for (const A of this.suitJetpack?.actions ?? []) A.grant(user);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    for (const A of this.suitJetpack?.actions ?? []) A.remove(user);
    this.removeHelmet();
  }
  uiActionClick() {
    this.toggleHelmet();
  }
  /** RemoveHelmet() */
  removeHelmet(): void {
    const helmet = this.helmet;
    if (!helmet || helmet.destroyed || helmet.loc === this) return;
    this.suittoggled = false;
    const H = helmet.loc;
    if (!(H instanceof Human)) return void helmet.forceMove(this);
    if (helmet.on) helmet.attackSelf(H);
    stowPart(helmet, this);
    H.updateIcon();
    H.toChat("<span class='notice'>The helmet on the hardsuit disengages.</span>");
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
  }
  /** ToggleHelmet() */
  toggleHelmet(): void {
    const H = this.loc;
    if (!this.helmettype || !this.helmet) return;
    if (this.suittoggled) return this.removeHelmet();
    if (!(H instanceof Human) || !raiseOntoHead(H, this.helmet, this, "engage the helmet")) return;
    H.toChat("<span class='notice'>You engage the helmet on the hardsuit.</span>");
    this.suittoggled = true;
    H.updateIcon();
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
  }
}

/** The blood-red, elite and owl helmets: switching modes trades space protection for speed, and takes the suit along */
export class SyndiHardsuitHelmet extends HardsuitHelmet {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit/syndi";
  override on = true;
  linkedsuit: Hardsuit | null = null;
  override initialize() {
    super.initialize();
    if (this.loc instanceof Hardsuit && this.loc.isType("/obj/item/clothing/suit/space/hardsuit/syndi")) this.linkedsuit = this.loc;
  }
  override updateIconState() {
    this.iconState = `hardsuit${this.on ? 1 : 0}-${this.itemColor}`;
  }
  /** Toggle Helmet */
  override attackSelf(user: Mob): void {
    if (user.loc !== user.getTurf()) {
      user.toChat(`<span class='warning'>You cannot toggle your helmet while in this ${e(user.loc?.name ?? "")}!</span>`);
      }
    this.on = !this.on;
    const visorFlags = Number(initial(this.type, "visorFlags") ?? 0);
    const visorFlagsInv = Number(initial(this.type, "visorFlagsInv") ?? 0);
    if (this.on || this.force) {
      user.toChat("<span class='notice'>You switch your hardsuit to EVA mode, sacrificing speed for space protection.</span>");
      this.name = String(initial(this.type, "name"));
      this.desc = String(initial(this.type, "desc"));
      this.lightRange = this.brightnessOn;
      this.clothingFlags |= visorFlags;
      this.flagsCover |= HEADCOVERSEYES | HEADCOVERSMOUTH;
      this.flagsInv |= visorFlagsInv;
      this.coldProtection |= HEAD;
    } else {
      user.toChat("<span class='notice'>You switch your hardsuit to combat mode and can now run at full speed.</span>");
      this.name += " (combat)";
      this.desc = String(initial(this.type, "altDesc") ?? "");
      this.lightRange = 0;
      this.clothingFlags &= ~visorFlags;
      this.flagsCover &= ~(HEADCOVERSEYES | HEADCOVERSMOUTH);
      this.flagsInv &= ~visorFlagsInv;
      this.coldProtection &= ~HEAD;
    }
    this.updateIcon();
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
    this.toggleHardsuitMode();
    user.updateIcon();
    (user as Mob & { headUpdate?(I: Item, forced: boolean): void }).headUpdate?.(this, true);
  }
  /** toggle_hardsuit_mode(): the helmet toggles the suit's mode */
  private toggleHardsuitMode() {
    const suit = this.linkedsuit;
    if (!suit) return;
    if (this.on) {
      suit.name = String(initial(suit.type, "name"));
      suit.desc = String(initial(suit.type, "desc"));
      suit.slowdown = 100;
      suit.clothingFlags |= STOPSPRESSUREDAMAGE;
      suit.coldProtection |= BELOW_THE_NECK;
    } else {
      suit.name += " (combat)";
      suit.desc = String(initial(suit.type, "altDesc") ?? "");
      suit.slowdown = 0;
      suit.clothingFlags &= ~STOPSPRESSUREDAMAGE;
      suit.coldProtection &= ~BELOW_THE_NECK;
    }
    suit.iconState = `hardsuit${this.on ? 1 : 0}-${this.itemColor}`;
    suit.updateIcon();
  }
}

/** Helmets without a lamp: the MK.II SWAT (and captain's) and the death commandos' */
export class LamplessHardsuitHelmet extends HardsuitHelmet {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit/swat";
  override attackSelf() {}
}

/** The research director's helmet: a doppler array in the visor, and the diagnostic HUD */
export class ResearchHardsuitHelmet extends HardsuitHelmet {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit/rd";
  bombRadar: IntegratedDopplerArray | null = null;
  /** Read by huds.ts while it's on someone's head */
  datahuds = [HudType.DiagnosticBasic];
  override initialize() {
    super.initialize();
    this.bombRadar = world.spawn<IntegratedDopplerArray>("/obj/machinery/doppler_array/integrated", this);
  }
}

/** Locked to its suit: it only comes off with the Toggle Helmet button */
export class LockedHardsuitHelmet extends HardsuitHelmet {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit/ert";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
}

/** The carp helmet: space carp take its wearer for one of their own */
export class CarpHelmet extends LockedHardsuitHelmet {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit/carp";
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

/** The cosmohonk suit fits nobody but the clown */
export class ClownHardsuit extends Hardsuit {
  override type = "/obj/item/clothing/suit/space/hardsuit/clown";
  override mobCanEquip(M: Mob, slot: string): boolean {
    if (!super.mobCanEquip(M, slot) || !(M instanceof Human)) return false;
    return mindOf(M)?.assignedRole === "Clown";
  }
}

/** The ancient prototype: its servos clank on every third step while it's worn */
export class AncientHardsuit extends Hardsuit {
  override type = "/obj/item/clothing/suit/space/hardsuit/ancient";
  footstep = 1;
  /** The mob whose moves we hear; dropped() stops listening but keeps the reference, so wearing it again on the same mob stays silent */
  private listeningTo: Mob | null = null;
  private listening = false;
  /** on_mob_move() */
  onMobMove() {
    const H = this.loc;
    if (!(H instanceof Human) || H.slots.wear_suit !== this) return;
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
  const suit = M.slots.wear_suit;
  if (suit instanceof AncientHardsuit && suit.hears(M)) suit.onMobMove();
});

registerType("/obj/item/clothing/head/helmet/space/hardsuit", HardsuitHelmet);
registerType("/obj/item/clothing/head/helmet/space/hardsuit/syndi", SyndiHardsuitHelmet);
registerType("/obj/item/clothing/head/helmet/space/hardsuit/swat", LamplessHardsuitHelmet);
registerType("/obj/item/clothing/head/helmet/space/hardsuit/deathsquad", LamplessHardsuitHelmet);
registerType("/obj/item/clothing/head/helmet/space/hardsuit/rd", ResearchHardsuitHelmet);
registerType("/obj/item/clothing/head/helmet/space/hardsuit/ert", LockedHardsuitHelmet);
registerType("/obj/item/clothing/head/helmet/space/hardsuit/carp", CarpHelmet);
registerType("/obj/item/clothing/suit/space/hardsuit", Hardsuit);
registerType("/obj/item/clothing/suit/space/hardsuit/clown", ClownHardsuit);
registerType("/obj/item/clothing/suit/space/hardsuit/ancient", AncientHardsuit);
