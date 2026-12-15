// Religious sects, rites and the religious tool, from the newer /tg/station (code/modules/religion/religion_sects.dm,
// rites.dm, religion_structures.dm and datums/components/religious_tool.dm, at tgstation 09ab61ae0, April 2021).
// The chaplain picks a sect at the Altar of the Gods with their bible; the sect changes what a bible's blessing does,
// takes sacrifices for favor, and spends favor on rites performed at the altar.
import { world } from "../../engine/world";
import type { Trait } from "../../engine/traits";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { BODYPART_ORGANIC, BODYPART_ROBOTIC, getDamagedBodyparts } from "../mobs/bodyparts";
import { etherealStomach } from "../mobs/ethereal_charge";
import { addMoodEvent } from "../mood";
import { HolyRole, mindOf } from "../mind";
import { Structure } from "../objects/structures";
import { openUI, type UIHost } from "../ui";
import { FIRE_IMMUNITY_MAX_TEMP_PROTECT } from "../atmos/gas";
import { FIRE_PROOF } from "../../engine/obj";
import { Candle } from "../items/candle";
import type { Clothing } from "../items/items";
import { religion } from "./religion";

/** ALIGNMENT_*: the sect's theme colour in the religious tool */
export enum Alignment {
  Good = "good",
  Neutral = "neutral",
  Evil = "evil",
}

/** RELIGION_TOOL_*: what a religious tool can be used for */
export enum ReligionToolFlag {
  Invoke = 1 << 0,
  Sacrifice = 1 << 1,
  SectSelect = 1 << 2,
}
export const RELIGION_TOOL_ALL = ReligionToolFlag.Invoke | ReligionToolFlag.Sacrifice | ReligionToolFlag.SectSelect;

/** GLOB.religious_sect */
export const religiousSect: { current: ReligionSect | null } = { current: null };

world.events.on("roundStart", () => {
  religiousSect.current = null;
});

/** GLOB.deity, or the default the chaplain would have */
const deity = () => religion.deity ?? "";

type RiteClass = new () => ReligionRite;
type SectClass = new () => ReligionSect;

/**
 * /datum/religion_sect: a way to convert the fun of having an active 'god' (admin) to code-mechanics. Sects are not
 * meant to overwrite the fun of choosing a custom god or religion, but to enhance it.
 */
export abstract class ReligionSect {
  /** The sect's path, what the tool's window picks it by */
  abstract readonly path: string;
  /** Name of the religious sect */
  name = "Religious Sect Base Type";
  /** Flavorful quote given about the sect, used in the tool's window */
  quote = "Hail Coderbus! Coderbus #1! Fuck the playerbase!";
  /** Opening message when someone gets converted */
  desc = "Oh My! What Do We Have Here?!!?!?!?";
  /** The Font Awesome icon used by this sect */
  tguiIcon = "bug";
  alignment = Alignment.Good;
  /** Does this require something before being available as an option? */
  starter = true;
  /** A species trait that blocks you from picking it */
  invalidatingQualities: Trait | null = null;
  /** The sect's 'mana' */
  favor = 0;
  maxFavor = 1000;
  /** The default value for an item that can be sacrificed */
  defaultItemFavor = 5;
  /** desired_items: the types it takes as sacrifices, each with its sacrifice instructions */
  desiredItems: [string, string][] = [];
  /** The rites it offers */
  ritesList: RiteClass[] = [];
  /** Changes the Altar of Gods icon and icon_state */
  altarIcon: string | null = null;
  altarIconState: string | null = null;
  /** Currently active (non-deleted) rites */
  readonly activeRites = new Set<ReligionRite>();

  /** on_select(): once selected */
  onSelect(): void {}

  /** on_conversion(): once selected, and on newjoins; oriented around people who become holy */
  onConversion(chap: Living): void {
    chap.toChat(`<span class='bold notice'>"${e(this.quote)}"</span>`);
    chap.toChat(`<span class='notice'>${e(this.desc)}</span>`);
  }

  /** can_sacrifice(): TRUE stops the attack and goes on to on_sacrifice() */
  canSacrifice(I: Item, chap: Living): boolean {
    if (chap.mind && mindOf(chap).holyRole === HolyRole.Deacon) {
      chap.toChat(`<span class='warning'>You are merely a deacon of ${e(deity())}, and therefore cannot perform rites.`);
      // As written, this returns TRUE: the deacon is told off, and the offering goes ahead
      return true;
    }
    return this.desiredItems.some(([path]) => I.isType(path));
  }

  /** on_sacrifice(): no bearing on the attack chain of the item used */
  onSacrifice(_I: Item, chap: Living): boolean {
    return this.adjustFavor(this.defaultItemFavor, chap) !== 0;
  }

  /** tool_examine(): the line religious tools show */
  toolExamine(_holyCreature: Mob): string {
    return `You are currently at ${Math.round(this.favor)} favor with ${deity()}.`;
  }

  /** adjust_favor(): returns the amount actually added or removed */
  adjustFavor(amount = 0, _chap: Mob | null = null): number {
    let actual = amount;
    // if favor = 5 and we want to subtract 10, we'll only be able to subtract 5
    if (this.favor + amount < 0) actual = this.favor;
    // if favor = 5 and we want to add 10 with a max of 10, we'll only be able to add 5
    if (this.favor + amount > this.maxFavor) actual = this.maxFavor - this.favor;
    // clamp(0, max_favor, favor + amount): DM's clamp takes the value first, so this is clamp(favor + amount) to [0, max]
    this.favor = Math.min(this.maxFavor, Math.max(0, this.favor + amount));
    return actual;
  }

  /** set_favor() */
  setFavor(amount = 0, _chap: Mob | null = null): number {
    this.favor = Math.min(this.maxFavor, Math.max(0, amount));
    return this.favor;
  }

  /** on_riteuse(): when an individual uses a rite */
  onRiteuse(_user: Living, _religiousTool: Atom): void {}

  /** sect_bless(): replaces the bible's bless; TRUE skips the brain hit */
  sectBless(target: Living, chap: Living): boolean {
    if (!(target instanceof Human)) return false;
    if (target.bodyparts.some((BP) => BP.status === BODYPART_ROBOTIC)) {
      chap.toChat(`<span class='warning'>${e(deity())} refuses to heal this metallic taint!</span>`);
      return true;
    }
    const healAmt = 10;
    const hurtLimbs = getDamagedBodyparts(target, true, true, false, BODYPART_ORGANIC);
    if (hurtLimbs.length) {
      for (const affecting of hurtLimbs) if (affecting.healDamage(healAmt, healAmt, 0, BODYPART_ORGANIC)) target.updateIcon();
      target.visibleMessage(`<span class='notice'>${e(chap.name)} heals ${e(target.name)} with the power of ${e(deity())}!</span>`);
      target.toChat(`<span class='boldnotice'>May the power of ${e(deity())} compel you to be healed!</span>`);
      chap.playSound("punch", 25, true, -1);
      addMoodEvent(target, "blessing", "blessing");
    }
    return true;
  }
}

/** Nanotrasen Approved God */
class Puritanism extends ReligionSect {
  readonly path = "/datum/religion_sect/puritanism";
  override name = "Nanotrasen Approved God";
  override desc = "Your run-of-the-mill sect, there are no benefits or boons associated.";
  override quote = "Nanotrasen Recommends!";
  override tguiIcon = "bible";
}

/** Mechanical God */
class MechanicalSect extends ReligionSect {
  readonly path = "/datum/religion_sect/mechanical";
  override name = "Mechanical God";
  override quote = "May you find peace in a metal shell.";
  override desc = "Bibles now recharge cyborgs and heal robotic limbs if targeted, but they do not heal organic limbs. You can now sacrifice cells, with favor depending on their charge.";
  override tguiIcon = "robot";
  override alignment = Alignment.Neutral;
  override desiredItems: [string, string][] = [["/obj/item/stock_parts/cell", "with battery charge"]];
  override ritesList: RiteClass[] = [SynthConversion];
  override altarIconState = "convertaltar-blue";

  override sectBless(target: Living, chap: Living): boolean {
    if (target.isType("/mob/living/silicon/robot")) {
      const R = target as Living & { cell: { charge: number } | null };
      let chargeAmt = 50;
      if (target.mind && mindOf(target).holyRole === HolyRole.HighPriest) chargeAmt *= 2;
      if (R.cell) R.cell.charge += chargeAmt;
      R.visibleMessage(`<span class='notice'>${e(chap.name)} charges ${e(R.name)} with the power of ${e(deity())}!</span>`);
      R.toChat(`<span class='boldnotice'>You are charged by the power of ${e(deity())}!</span>`);
      addMoodEvent(R, "blessing", "blessing");
      chap.playSound("sound/effects/bang.ogg", 25, true, -1);
      return true;
    }
    if (!(target instanceof Human)) return false;
    // first we determine if we can charge them
    let didWeCharge = false;
    const ethStomach = etherealStomach(target);
    if (ethStomach) {
      // 60 on the newer charge scale (#53984 scaled ethereal charge up twentyfold): 3 on this version's
      ethStomach.adjustCharge(3);
      didWeCharge = true;
    }
    // if we're not targetting a robot part we stop early
    const bodypart = target.getBodypart(chap.zoneSelected);
    if (!bodypart || bodypart.status !== BODYPART_ROBOTIC) {
      if (!didWeCharge) chap.toChat(`<span class='warning'>${e(deity())} scoffs at the idea of healing such fleshy matter!</span>`);
      else {
        target.visibleMessage(`<span class='notice'>${e(chap.name)} charges ${e(target.name)} with the power of ${e(deity())}!</span>`);
        target.toChat(`<span class='boldnotice'>You feel charged by the power of ${e(deity())}!</span>`);
        addMoodEvent(target, "blessing", "blessing");
        chap.playSound("sound/machines/synth_yes.ogg", 25, true, -1);
      }
      return true;
    }
    // charge(?) and go
    if (bodypart.healDamage(5, 5, 0, BODYPART_ROBOTIC)) target.updateIcon();
    target.visibleMessage(`<span class='notice'>${e(chap.name)} ${didWeCharge ? "repairs" : "repairs and charges"} ${e(target.name)} with the power of ${e(deity())}!</span>`);
    target.toChat(`<span class='boldnotice'>The inner machinations of ${e(deity())} ${didWeCharge ? "repairs" : "repairs and charges"} you!</span>`);
    chap.playSound("sound/effects/bang.ogg", 25, true, -1);
    addMoodEvent(target, "blessing", "blessing");
    return true;
  }

  override onSacrifice(I: Item, chap: Living): boolean {
    const theCell = I as Item & { charge?: number };
    if (!I.isType("/obj/item/stock_parts/cell") || typeof theCell.charge !== "number") return false;
    if (theCell.charge < 300) {
      chap.toChat(`<span class='notice'>${e(deity())} does not accept pity amounts of power.</span>`);
      return false;
    }
    this.adjustFavor(Math.round(theCell.charge / 300), chap);
    chap.toChat(`<span class='notice'>You offer ${e(I.name)}'s power to ${e(deity())}, pleasing them.</span>`);
    I.qdel();
    return true;
  }
}

/** Pyre God: the Ever-Burning Candle */
class PyreSect extends ReligionSect {
  readonly path = "/datum/religion_sect/pyre";
  override name = "Pyre God";
  override desc = "Sacrificing burning corpses with a lot of burn damage and candles grants you favor.";
  override quote = "It must burn! The primal energy must be respected.";
  override tguiIcon = "fire-alt";
  override alignment = Alignment.Neutral;
  override maxFavor = 10000;
  override desiredItems: [string, string][] = [["/obj/item/candle", "already lit"]];
  override ritesList: RiteClass[] = [FireproofRite, BurningSacrifice, InfiniteCandle];
  override altarIconState = "convertaltar-red";

  /** candle sect bibles don't heal or do anything special apart from the standard holy water blessings */
  override sectBless(): boolean {
    return true;
  }

  override onSacrifice(offering: Item, user: Living): boolean {
    if (!(offering instanceof Candle)) return false;
    if (!offering.lit) {
      user.toChat("<span class='notice'>The candle needs to be lit to be offered!</span>");
      return false;
    }
    user.toChat(`<span class='notice'>${e(deity())} is pleased with your sacrifice.</span>`);
    // it's not a lot but hey there's a pacifist favor option at least
    this.adjustFavor(20, user);
    offering.qdel();
    return true;
  }
}

/** subtypesof(/datum/religion_sect), in the order they're written */
export const SECT_TYPES: SectClass[] = [Puritanism, MechanicalSect, PyreSect];

/** Adds sects written in other files (the greedy, honorbound, punished and maintenance gods) */
export function registerSect(cls: SectClass) {
  SECT_TYPES.push(cls);
}

// ---- rites ----

/** /datum/religion_rites */
export abstract class ReligionRite {
  abstract readonly path: string;
  /** name of the religious rite */
  name = "religious rite";
  /** Description of the religious rite */
  desc = "immm gonna rooon";
  /** length it takes to complete the ritual, in deciseconds */
  ritualLength = 100;
  /** strings that are by default said evenly throughout the rite */
  ritualInvocations: string[] | null = null;
  /** message when you invoke */
  invokeMsg: string | null = null;
  favorCost = 0;

  /** New(): an active rite of the sect */
  start(): this {
    religiousSect.current?.activeRites.add(this);
    return this;
  }

  /** Destroy() */
  end(): void {
    religiousSect.current?.activeRites.delete(this);
  }

  /** can_afford() */
  canAfford(user: Living): boolean {
    if ((religiousSect.current?.favor ?? 0) < this.favorCost) {
      user.toChat("<span class='warning'>This rite requires more favor!</span>");
      return false;
    }
    return true;
  }

  /** perform_rite(): the invocation, with the performer and the tool where it's being performed */
  async performRite(user: Living, _religiousTool: Atom): Promise<boolean> {
    if (!this.canAfford(user)) return false;
    user.toChat(`<span class='notice'>You begin to perform the rite of ${e(this.name)}...</span>`);
    const invocations = this.ritualInvocations;
    if (!invocations) return user.doAfter(this.ritualLength, user);
    let firstInvoke = true;
    for (const i of invocations) {
      // instant invoke
      if (firstInvoke) {
        user.say(i);
        firstInvoke = false;
        continue;
      }
      if (!(await user.doAfter(this.ritualLength / invocations.length, user))) return false;
      user.say(i);
    }
    // because we start at 0 and not the first fraction in invocations, we still have another fraction of ritual_length to complete
    if (!(await user.doAfter(this.ritualLength / invocations.length, user))) return false;
    if (this.invokeMsg) user.say(this.invokeMsg);
    return true;
  }

  /** invoke_effect(): the rite was performed; the return is whether its effect happened */
  invokeEffect(user: Living, religiousTool: Atom): boolean {
    religiousSect.current?.onRiteuse(user, religiousTool);
    return true;
  }
}

/** The mobs buckled to a religious tool, or null (with the warning given) when it can't have any */
function buckledTo(tool: Atom, user: Living, none: string): Living[] | null {
  if (!(tool instanceof Movable) || !(tool as Movable & { canBuckle?: boolean }).canBuckle) {
    user.toChat("<span class='warning'>This rite requires a religious device that individuals can be buckled to.</span>");
    return null;
  }
  const mobs = tool.buckledMobs.filter((m): m is Living => m instanceof Living);
  if (!mobs.length) {
    user.toChat(none);
    return null;
  }
  return mobs;
}

/** Mechanical God: Synthetic Conversion */
class SynthConversion extends ReligionRite {
  readonly path = "/datum/religion_rites/synthconversion";
  override name = "Synthetic Conversion";
  override desc = "Convert a human-esque individual into a (superior) Android.";
  override ritualLength = 300;
  override ritualInvocations = ["By the inner workings of our god ...", "... We call upon you, in the face of adversity ...", "... to complete us, removing that which is undesirable ..."];
  override invokeMsg = "... Arise, our champion! Become that which your soul craves, live in the world as your true form!!";
  override favorCost = 1000;

  override async performRite(user: Living, religiousTool: Atom): Promise<boolean> {
    if (!(religiousTool instanceof Movable)) {
      user.toChat("<span class='warning'>This rite requires a religious device that individuals can be buckled to.</span>");
      return false;
    }
    if (!religiousTool.buckledMobs.length) {
      // yes, if you have somehow managed to have someone buckled to something that now cannot buckle, we will still let you perform the rite!
      if (!(religiousTool as Movable & { canBuckle?: boolean }).canBuckle) {
        user.toChat("<span class='warning'>This rite requires a religious device that individuals can be buckled to.</span>");
        return false;
      }
      user.toChat(`<span class='warning'>This rite requires an individual to be buckled to ${e(religiousTool.name)}.</span>`);
      return false;
    }
    return super.performRite(user, religiousTool);
  }

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    super.invokeEffect(user, religiousTool);
    if (!(religiousTool instanceof Movable)) return false;
    const human2borg = religiousTool.buckledMobs.find((m): m is Human => m instanceof Human);
    if (!human2borg) return false;
    human2borg.setSpecies("/datum/species/android");
    human2borg.visibleMessage(`<span class='notice'>${e(human2borg.name)} has been converted by the rite of ${e(this.name)}!</span>`);
    return true;
  }
}

/** Pyre God: Unmelting Protection */
class FireproofRite extends ReligionRite {
  readonly path = "/datum/religion_rites/fireproof";
  override name = "Unmelting Protection";
  override desc = "Grants fire immunity to any piece of clothing.";
  override ritualLength = 150;
  override ritualInvocations = ["And so to support the holder of the Ever-Burning candle...", "... allow this unworthy apparel to serve you ...", "... make it strong enough to burn a thousand time and more ..."];
  override invokeMsg = "... Come forth in your new form, and join the unmelting wax of the one true flame!";
  override favorCost = 1000;
  /** the piece of clothing that will be fireproofed, only one per rite */
  private chosenClothing: Clothing | null = null;

  /** apply_fireproof(): the heat protection covers what the chosen clothing covers */
  private applyFireproof(fireproofed: Clothing) {
    fireproofed.name = `unmelting ${fireproofed.name}`;
    fireproofed.maxHeatProtectionTemperature = FIRE_IMMUNITY_MAX_TEMP_PROTECT;
    fireproofed.heatProtection = this.chosenClothing?.bodyPartsCovered ?? fireproofed.bodyPartsCovered;
    fireproofed.resistanceFlags |= FIRE_PROOF;
  }

  override async performRite(user: Living, religiousTool: Atom): Promise<boolean> {
    for (const apparel of religiousTool.getTurf()?.contents ?? []) {
      if (!apparel.isType("/obj/item/clothing")) continue;
      // we ignore anything that is already fireproof
      if ((apparel as Clothing).maxHeatProtectionTemperature >= FIRE_IMMUNITY_MAX_TEMP_PROTECT) continue;
      // the apparel has been chosen by our lord and savior
      this.chosenClothing = apparel as Clothing;
      return super.performRite(user, religiousTool);
    }
    return false;
  }

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    super.invokeEffect(user, religiousTool);
    const chosen = this.chosenClothing;
    // check if the same clothing is still there
    if (chosen && !chosen.destroyed && religiousTool.getTurf() === chosen.loc) {
      // a hood or helmet integrated in the clothing is fireproofed too
      if (chosen.isType("/obj/item/clothing/suit/hooded") || chosen.isType("/obj/item/clothing/suit/space/hardsuit")) {
        for (const integratedHelmet of chosen.contents) if (integratedHelmet.isType("/obj/item/clothing/head")) this.applyFireproof(integratedHelmet as Clothing);
      }
      this.applyFireproof(chosen);
      religiousTool.playSound("sound/magic/fireball.ogg", 50, true);
      // our lord and savior no longer cares about this apparel
      this.chosenClothing = null;
      return true;
    }
    this.chosenClothing = null;
    user.toChat("<span class='warning'>The clothing that was chosen for the rite is no longer on the altar!</span>");
    return false;
  }
}

/** Pyre God: Burning Offering */
class BurningSacrifice extends ReligionRite {
  readonly path = "/datum/religion_rites/burning_sacrifice";
  override name = "Burning Offering";
  override desc = "Sacrifice a buckled burning corpse for favor, the more burn damage the corpse has the more favor you will receive.";
  override ritualLength = 200;
  override ritualInvocations = ["Burning body ...", "... cleansed by the flame ...", "... we were all created from fire ...", "... and to it ..."];
  override invokeMsg = "... WE RETURN! ";
  /** the burning corpse chosen for the sacrifice of the rite */
  private chosenSacrifice: Carbon | null = null;

  override async performRite(user: Living, religiousTool: Atom): Promise<boolean> {
    const mobs = buckledTo(religiousTool, user, "<span class='warning'>Nothing is buckled to the altar!</span>");
    if (!mobs) return false;
    for (const corpse of mobs) {
      // only works with carbon corpse since most normal mobs can't be set on fire
      if (!(corpse instanceof Carbon)) {
        user.toChat("<span class='warning'>Only carbon lifeforms can be properly burned for the sacrifice!</span>");
        return false;
      }
      this.chosenSacrifice = corpse;
      if (corpse.stat !== Stat.Dead) {
        user.toChat("<span class='warning'>You can only sacrifice dead bodies, this one is still alive!</span>");
        return false;
      }
      if (!corpse.onFire) {
        user.toChat("<span class='warning'>This corpse needs to be on fire to be sacrificed!</span>");
        return false;
      }
      return super.performRite(user, religiousTool);
    }
    return false;
  }

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    super.invokeEffect(user, religiousTool);
    const sacrifice = this.chosenSacrifice;
    this.chosenSacrifice = null;
    // checks one last time if the right corpse is still buckled
    if (!sacrifice || !(religiousTool instanceof Movable) || !religiousTool.buckledMobs.includes(sacrifice)) {
      user.toChat("<span class='warning'>The right sacrifice is no longer on the altar!</span>");
      return false;
    }
    if (!sacrifice.onFire) {
      user.toChat("<span class='warning'>The sacrifice is no longer on fire, it needs to burn until the end of the rite!</span>");
      return false;
    }
    if (sacrifice.stat !== Stat.Dead) {
      user.toChat("<span class='warning'>The sacrifice has to stay dead for the rite to work!</span>");
      return false;
    }
    const favorGained = 100 + Math.round(sacrifice.getFireLoss());
    religiousSect.current?.adjustFavor(favorGained, user);
    user.toChat(`<span class='notice'>${e(deity())} absorbs the burning corpse and any trace of fire with it. ${e(deity())} rewards you with ${favorGained} favor.</span>`);
    sacrifice.dust(false, false, true);
    religiousTool.playSound("sound/effects/supermatter.ogg", 50, true);
    return true;
  }
}

/** Pyre God: Immortal Candles */
class InfiniteCandle extends ReligionRite {
  readonly path = "/datum/religion_rites/infinite_candle";
  override name = "Immortal Candles";
  override desc = "Creates 5 candles that never run out of wax.";
  override ritualLength = 100;
  override invokeMsg = "Burn bright, little candles, for you will only extinguish along with the universe.";
  override favorCost = 200;

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    super.invokeEffect(user, religiousTool);
    const altarTurf = religiousTool.getTurf();
    if (!altarTurf) return false;
    for (let i = 0; i < 5; i++) world.spawn("/obj/item/candle/infinite", altarTurf);
    altarTurf.playSound("sound/magic/fireball.ogg", 50, true);
    return true;
  }
}

// ---- the religious tool ----

/** english_list() */
function englishList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/**
 * /datum/component/religious_tool: lets its parent act like the Altar of Gods. Invoking and picking the sect are done by
 * attacking it with a bible, so bibles can't be sacrificed.
 */
export class ReligiousTool {
  /** easy_access_sect: the global sect, once there is one */
  private easyAccessSect: ReligionSect | null = null;
  /** The rite currently being invoked */
  private performingRite: ReligionRite | null = null;

  constructor(
    readonly parent: Atom,
    /** What extent this tool acts to */
    readonly operationFlags: number = RELIGION_TOOL_ALL,
    private readonly afterSectSelect: (() => void) | null = null,
    readonly catalystType = "/obj/item/storage/book/bible",
  ) {
    this.setGlobalToLocal();
  }

  /** SetGlobalToLocal(): connect to the sect if one exists */
  private setGlobalToLocal(): boolean {
    if (this.easyAccessSect) return true;
    if (!religiousSect.current) return false;
    this.easyAccessSect = religiousSect.current;
    this.afterSectSelect?.();
    return true;
  }

  /** AttemptActions(): true when it took the attack (the window opened, or the item was sacrificed) */
  attemptActions(theItem: Item, user: Mob, host: Atom & UIHost): boolean {
    if (theItem.isType(this.catalystType)) {
      openUI(user, host);
      return true;
    }
    if (this.operationFlags & ReligionToolFlag.Sacrifice) {
      if (!(user instanceof Living) || !this.easyAccessSect?.canSacrifice(theItem, user)) return false;
      this.easyAccessSect.onSacrifice(theItem, user);
      return true;
    }
    return false;
  }

  /** ui_state(): carbons holding the catalyst, beside it */
  canUse(user: Mob): boolean {
    if (!(user instanceof Carbon)) return false;
    if (!user.held.some((I) => I?.isType(this.catalystType))) return false;
    return !user.incapacitated() && user.adjacent(this.parent);
  }

  uiData(user: Mob) {
    const data: Record<string, unknown> = {};
    // cannot find global vars, so lets offer options
    if (!this.setGlobalToLocal()) {
      data.sects = this.generateAvailableSects(user);
      // neutral theme if you have no sect
      data.alignment = Alignment.Neutral;
    } else {
      const sect = this.easyAccessSect!;
      data.sects = null;
      data.name = sect.name;
      data.desc = sect.desc;
      data.quote = sect.quote;
      data.alignment = sect.alignment;
      data.icon = sect.tguiIcon;
      data.favordesc = sect.toolExamine(user);
      data.favor = sect.favor;
      data.deity = deity();
      data.rites = this.generateAvailableRites();
      data.wanted = this.generateSacrificeList();
    }
    data.toolname = this.parent.name;
    data.can_select_sect = !!(this.operationFlags & ReligionToolFlag.SectSelect);
    data.can_invoke_rite = !!(this.operationFlags & ReligionToolFlag.Invoke);
    data.can_sacrifice_item = !!(this.operationFlags & ReligionToolFlag.Sacrifice);
    return data;
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!(user instanceof Living)) return false;
    if (action === "sect_select") this.selectSect(user, String(params.path));
    else if (action === "perform_rite") await this.performRite(user, String(params.path));
    return true;
  }

  /** select_sect() */
  private selectSect(user: Living, path: string) {
    if (!user.mind || mindOf(user).holyRole !== HolyRole.HighPriest) {
      user.toChat("<span class='warning'>You are not the high priest, and therefore cannot select a religious sect.");
      return;
    }
    if (!user.canUseTopic(this.parent, true, false, true)) {
      user.toChat("<span class='warning'>You cannot select a sect at this time.</span>");
      return;
    }
    if (religiousSect.current) return;
    const cls = SECT_TYPES.find((S) => new S().path === path);
    if (!cls) return;
    const sect = new cls();
    religiousSect.current = sect;
    sect.onSelect();
    for (const p of world.players) {
      const amIHolyLiving = p.mob;
      if (!(amIHolyLiving instanceof Living) || !amIHolyLiving.mind?.isHoly) continue;
      sect.onConversion(amIHolyLiving);
    }
    this.easyAccessSect = sect;
    this.afterSectSelect?.();
  }

  /** perform_rite() */
  private async performRite(user: Living, path: string) {
    const sect = this.easyAccessSect;
    if (!sect) return;
    if (user.mind && mindOf(user).holyRole === HolyRole.Deacon) {
      user.toChat(`<span class='warning'>You are merely a deacon of ${e(deity())}, and therefore cannot perform rites.`);
      return;
    }
    if (this.performingRite) {
      user.toChat("<span class='notice'>There is a rite currently being performed here already.");
      return;
    }
    if (!user.canUseTopic(this.parent, true, false, true)) {
      user.toChat("<span class='warning'>You are not close enough to perform the rite.</span>");
      return;
    }
    const cls = sect.ritesList.find((R) => new R().path === path);
    if (!cls) return;
    const rite = new cls().start();
    this.performingRite = rite;
    try {
      if (await rite.performRite(user, this.parent)) {
        rite.invokeEffect(user, this.parent);
        sect.adjustFavor(-rite.favorCost);
      }
    } finally {
      rite.end();
      this.performingRite = null;
    }
  }

  /** generate_available_sects(): a species with a sect's invalidating quality can't pick it */
  private generateAvailableSects(user: Mob) {
    const out: Record<string, unknown>[] = [];
    for (const cls of SECT_TYPES) {
      const sect = new cls();
      if (user instanceof Human && sect.invalidatingQualities && user.species.inherentTraits.includes(sect.invalidatingQualities)) continue;
      out.push({ name: sect.name, desc: sect.desc, alignment: sect.alignment, quote: sect.quote, icon: sect.tguiIcon, path: sect.path });
    }
    return out;
  }

  /** generate_available_rites() */
  private generateAvailableRites() {
    const sect = this.easyAccessSect!;
    return sect.ritesList.map((cls) => {
      const rite = new cls();
      return { name: rite.name, desc: rite.desc, favor: rite.favorCost, can_cast: rite.favorCost > sect.favor, path: rite.path };
    });
  }

  /** generate_sacrifice_list(): null when it wants nothing */
  private generateSacrificeList(): string | null {
    const sect = this.easyAccessSect!;
    if (!sect.desiredItems.length) return null;
    return englishList(sect.desiredItems.map(([path, append]) => `${String(initial(path, "name") ?? path)}s ${append}`));
  }

  /** on_examine(): only the holy (and ghosts) are told it's a religious tool */
  examine(user: Mob, lines: string[]) {
    const canISee = user.isType("/mob/dead/observer") || (user instanceof Living && !!user.mind?.isHoly);
    if (!canISee) return;
    lines.push("<span class='notice'>Use a bible to interact with this.</span>");
    if (!this.easyAccessSect && this.operationFlags & ReligionToolFlag.SectSelect) {
      lines.push("<span class='notice'>This looks like it can be used to select a sect.</span>");
      return;
    }
    // this can be moved around if things change but usually no rites == no sacrifice
    if (this.operationFlags & ReligionToolFlag.Sacrifice) lines.push("<span class='notice'>Desired items can be used on this to increase favor.</span>");
    if (this.easyAccessSect?.ritesList.length && this.operationFlags & ReligionToolFlag.Invoke) lines.push("<span class='notice'>You can invoke rites from this.</span>");
  }
}

/** /obj/structure/altar_of_gods: the head of the church picks the sect here, and offers sacrifices for favor */
export class AltarOfGods extends Structure implements UIHost {
  override type = "/obj/structure/altar_of_gods";
  override density = true;
  override climbable = true;
  uiKind = "religious_tool";
  uiSize: [number, number] = [560, 500];
  religiousTool!: ReligiousTool;

  override initialize() {
    super.initialize();
    // TABLE_LAYER
    this.layer = 2.8;
    this.religiousTool = new ReligiousTool(this, RELIGION_TOOL_ALL, () => this.reflectSectInIcons());
    this.reflectSectInIcons();
  }

  /** reflect_sect_in_icons(): the sect's altar */
  private reflectSectInIcons() {
    const sect = religiousSect.current;
    if (!sect) return;
    if (sect.altarIcon) this.icon = sect.altarIcon;
    if (sect.altarIconState) this.iconState = sect.altarIconState;
    this.updateIcon();
  }

  override async attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.religiousTool.attemptActions(item, user, this)) return true;
    return super.attackBy(item, user, params);
  }

  /** attack_hand(): coaxing whoever you're pulling onto the altar */
  override attackHand(user: Mob) {
    const pushedMob = user.pulling;
    if (!user.adjacent(this) || !(pushedMob instanceof Living)) return super.attackHand(user);
    if (pushedMob.buckledTo) {
      user.toChat(`<span class='warning'>${e(pushedMob.name)} is buckled to ${e(pushedMob.buckledTo.name)}!</span>`);
      return super.attackHand(user);
    }
    user.toChat(`<span class='notice'>You try to coax ${e(pushedMob.name)} onto ${e(this.name)}...</span>`);
    void user.doAfter(50, pushedMob).then((ok) => {
      if (ok && this.loc) pushedMob.forceMove(this.loc);
      super.attackHand(user);
    });
    return true;
  }

  override examine(user: Mob) {
    const lines = super.examine(user);
    this.religiousTool.examine(user, lines);
    return lines;
  }

  /** The altar can't be wrenched apart */
  override async wrenchAct() {
    return false;
  }

  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    return this.religiousTool.uiData(user);
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    return this.religiousTool.uiAct(user, action, params);
  }
  uiCanUse(user: Mob) {
    return this.religiousTool.canUse(user);
  }
}

registerType("/obj/structure/altar_of_gods", AltarOfGods);
