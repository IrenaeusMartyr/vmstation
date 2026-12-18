// Xenobiology, ported from modules/research/xenobiology/xenobiology.dm (slime extracts and potions),
// kitchen_machinery/processor.dm (the slime processor) and kitchen_machinery/monkeyrecycler.dm.
// The slime mob itself is mobs/slime.ts; extract reactions are reagents/slime_reactions.ts.
import { Item } from "../../engine/item";
import { ReagentFlag } from "../reagents/reagent_flags";
import { Mob, Stat } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { componentParts } from "../machinery/construction";
import { Slime, SLIME_EXTRACT_CROSSING_REQUIRED } from "../mobs/slime";
import { SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Clothing } from "../items/items";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import { Multitool } from "../items/multitool";
import { Reagents } from "../reagents/holder";

import { prompts } from "../input";
import { MAX_NAME_LEN, fullyReplaceCharacterName } from "../mobs/naming";
import { pThem, pTheir, sanitize, strippedInput } from "../util";
import { SentienceType } from "../mobs/simple";
import { pollGhostCandidates } from "../ghost_poll";
import { SpecialRole } from "../antag/roles";
import { HOLOGRAM_1, ColourPriority } from "../../engine/atom";
import type { Implant } from "../items/implants";
import { NODROP } from "../../engine/mob";
import { Obj, IMMUTABLE_SLOW, FIRE_PROOF } from "../../engine/obj";
import type { RiddenVehicle } from "../vehicles/vehicles";
import { gameOptions } from "../gamemodes/game_options";
import { FIRE_IMMUNITY_MAX_TEMP_PROTECT } from "../atmos/gas";

const e = escapeHtml;

// ---- slime extracts ----
export class SlimeExtract extends Item {
  override type = "/obj/item/slime_extract";
  /** uses before it goes inert */
  uses = 1;
  effectmod = "";
  recurring = false;
  /** Reagents required for activation */
  activateReagents: string[] = [];
  reagents = new Reagents(100, this, ReagentFlag.Injectable | ReagentFlag.Drawable);
  /** required_other: an extract only reacts while it has uses left */
  allowsSpecialReaction() {
    return this.uses > 0;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.uses > 1) l.push(`It has ${this.uses} uses remaining.`);
    return l;
  }
  /** on_grind(): jelly only while it has uses left */
  override onGrind() {
    if (this.uses) (this.grindResults ??= {})["/datum/reagent/toxin/slimejelly"] = 20;
  }
  override attackBy(O: Item, user: Mob) {
    if (O.isType("/obj/item/slimepotion/enhancer")) {
      if (this.uses >= 5 || this.recurring) {
        user.toChat("<span class='warning'>You cannot enhance this extract further!</span>");
        return super.attackBy(O, user);
      }
      // Seriously, why is this defined here...?
      if (O.type === "/obj/item/slimepotion/enhancer") {
        user.toChat("<span class='notice'>You apply the enhancer to the slime extract. It may now be reused one more time.</span>");
        this.uses++;
      }
      if (O.type === "/obj/item/slimepotion/enhancer/max") {
        user.toChat("<span class='notice'>You dump the maximizer on the slime extract. It can now be used a total of 5 times!</span>");
        this.uses = 5;
      }
      O.qdel();
    }
    return super.attackBy(O, user);
  }
  /** attack(): core-crossing, feeding adult slimes extracts to obtain a much more powerful, single extract */
  override attack(M: Mob, user: Mob): unknown {
    if (!(M instanceof Slime)) return super.attack(M, user);
    if (M.stat) return user.toChat("<span class='warning'>The slime is dead!</span>");
    if (!M.isAdult) return user.toChat("<span class='warning'>The slime must be an adult to cross its core!</span>");
    if (M.effectmod && M.effectmod !== this.effectmod) return user.toChat("<span class='warning'>The slime is already being crossed with a different extract!</span>");
    if (!M.effectmod) M.effectmod = this.effectmod;
    M.applied++;
    this.qdel();
    user.toChat(`<span class='notice'>You feed the slime ${e(this.name)}, ${M.applied === 1 ? "starting to mutate its core." : "further mutating its core."}</span>`);
    M.playSound("sound/effects/attackblob.ogg", 50, true);
    if (M.applied >= SLIME_EXTRACT_CROSSING_REQUIRED) M.spawnCorecross();
    return undefined;
  }
}

// ---- potions ----
/** /obj/item/slimepotion */
export class SlimePotion extends Item {
  override type = "/obj/item/slimepotion";
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (target.isType("/obj/item/reagent_containers")) user.toChat(`<span class='warning'>You cannot transfer ${e(this.name)} to ${e(target.name)}! It appears the potion must be given directly to a slime to absorb.</span>`);
  }
}

/** A potion's checks on a slime: anything else gets the warning and a smack with the potion */
function potionSlime(potion: Item, M: Mob, user: Mob, notSlime: string): Slime | null {
  if (!(M instanceof Slime)) {
    user.toChat(`<span class='warning'>${notSlime}</span>`);
    Item.prototype.attack.call(potion, M, user);
    return null;
  }
  return M;
}

/** /obj/item/slimepotion/slime/docility: no more hunger, and a pet's name */
export class DocilityPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/docility";
  override async attack(target: Mob, user: Mob) {
    const M = potionSlime(this, target, user, "The potion only works on slimes!");
    if (!M) return;
    if (M.stat) return user.toChat("<span class='warning'>The slime is dead!</span>");
    // Stops being rabid, but doesn't become truly docile.
    if (M.rabid) {
      M.toChat("<span class='warning'>You absorb the potion, and your rabid hunger finally settles to a normal desire to feed.</span>");
      user.toChat("<span class='notice'>You feed the slime the potion, calming its rabid rage.</span>");
      M.rabid = false;
      this.qdel();
      return;
    }
    M.docile = true;
    M.nutrition = 700;
    M.toChat("<span class='warning'>You absorb the potion and feel your intense desire to feed melt away.</span>");
    user.toChat("<span class='notice'>You feed the slime the potion, removing its hunger and calming it.</span>");
    const input = await prompts.text(user, "Name your new pet", "Would you like to give the slime a name?", MAX_NAME_LEN, "pet slime");
    const newname = input === null ? "" : sanitize(input).slice(0, MAX_NAME_LEN - 1);
    M.name = M.realName = newname || "pet slime";
    this.qdel();
  }
}

/** /obj/item/slimepotion/slime/sentience: a ghost volunteers to play the animal, which serves whoever used it */
export class SentiencePotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/sentience";
  private beingUsed = false;
  /** sentience_type: the kind of creature it works on */
  sentienceType: number = SentienceType.Organic;
  override async attack(M: Mob, user: Mob) {
    if (this.beingUsed) return;
    // only works on animals that aren't player controlled
    if (!(M instanceof SimpleAnimal) || M.userkey) return user.toChat(`<span class='warning'>${e(M.name)} is already too intelligent for this to work!</span>`);
    if (M.stat) return user.toChat(`<span class='warning'>${e(M.name)} is dead!</span>`);
    const SM = M;
    if (SM.sentienceType !== this.sentienceType) return user.toChat(`<span class='warning'>${e(this.name)} won't work on ${e(SM.name)}.</span>`);
    user.toChat(`<span class='notice'>You offer ${e(this.name)} to ${e(SM.name)}...</span>`);
    this.beingUsed = true;
    const candidates = await pollGhostCandidates(`Do you want to play as ${SM.name}?`, SpecialRole.Sentience, { beSpecialFlag: SpecialRole.Sentience, pollTime: 50, ignoreCategory: "sentience_potion" });
    if (candidates.length) {
      const C = pick(candidates)!;
      C.setMob(SM);
      SM.mind?.enslaveMindToCreator(user);
      SM.sentienceAct();
      SM.toChat("<span class='warning'>All at once it makes sense: you know what you are and who you are! Self awareness is yours!</span>");
      SM.toChat(`<span class='userdanger'>You are grateful to be self aware and owe ${e(user.realName)} a great debt. Serve ${e(user.realName)}, and assist ${pThem(user)} in completing ${pTheir(user)} goals at any cost.</span>`);
      // Check to see if it's a holodeck creature
      if (SM.flags1 & HOLOGRAM_1) SM.toChat("<span class='userdanger'>You also become depressingly aware that you are not a real creature, but instead a holoform. Your existence is limited to the parameters of the holodeck.</span>");
      user.toChat(`<span class='notice'>${e(SM.name)} accepts ${e(this.name)} and suddenly becomes attentive and aware. It worked!</span>`);
      SM.copyKnownLanguagesFrom(user, false);
      this.afterSuccess(user, SM);
      this.qdel();
    } else {
      user.toChat(`<span class='notice'>${e(SM.name)} looks interested for a moment, but then looks back down. Maybe you should try again later.</span>`);
      this.beingUsed = false;
      super.attack(M, user);
    }
  }
  /** after_success() */
  protected afterSuccess(_user: Mob, _SM: SimpleAnimal) {}
}
/** /obj/item/slimepotion/slime/sentience/nuclear: a syndicate radio implant and an ID it can't drop */
export class NuclearSentiencePotion extends SentiencePotion {
  override type = "/obj/item/slimepotion/slime/sentience/nuclear";
  protected override afterSuccess(user: Mob, SM: SimpleAnimal) {
    const imp = world.spawn<Implant>("/obj/item/implant/radio/syndicate", this);
    imp.implant(SM, user);
    const card = world.spawn<Item & { access: number[] }>("/obj/item/card/id/syndicate", SM);
    SM.accessCard = card;
    card.itemFlags |= NODROP;
  }
}

/** /obj/item/slimepotion/transference: drink it and move into an animal for good */
export class TransferencePotion extends SlimePotion {
  override type = "/obj/item/slimepotion/transference";
  private prompted = false;
  private readonly animalType = SentienceType.Organic;
  override async afterAttack(M: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    if (this.prompted || !(M instanceof Mob)) return;
    // much like sentience, these will not work on something that is already player controlled
    if (!(M instanceof SimpleAnimal) || M.userkey) {
      user.toChat(`<span class='warning'>${e(M.name)} already has a higher consciousness!</span>`);
      return super.afterAttack(M, user, proximity, params);
    }
    if (M.stat) {
      user.toChat(`<span class='warning'>${e(M.name)} is dead!</span>`);
      return super.afterAttack(M, user, proximity, params);
    }
    const SM = M;
    if (SM.sentienceType !== this.animalType) {
      user.toChat(`<span class='warning'>You cannot transfer your consciousness to ${e(SM.name)}.</span>`);
      return super.afterAttack(M, user, proximity, params);
    }
    const jb = !!user.client?.isRoleBanned(SpecialRole.MindTransfer);
    if (this.destroyed || M.destroyed || user.destroyed) return;
    if (jb) return user.toChat("<span class='warning'>Your mind goes blank as you attempt to use the potion.</span>");
    this.prompted = true;
    const answer = await prompts.alert(user, `This will permanently transfer your consciousness to ${SM.name}. Are you sure you want to do this?`, "", ["Yes", "No"]);
    // an alert always has an answer; closing ours is the same as No
    if (answer !== "Yes") {
      this.prompted = false;
      return;
    }
    user.toChat(`<span class='notice'>You drink the potion then place your hands on ${e(SM.name)}...</span>`);
    user.mind?.transferTo(SM);
    SM.faction = [...(user as Mob & { faction: string[] }).faction];
    // Same deal here as with sentience
    SM.sentienceAct();
    if (user instanceof Living) user.death();
    SM.toChat(`<span class='notice'>In a quick flash, you feel your consciousness flow into ${e(SM.name)}!</span>`);
    SM.toChat(`<span class='warning'>You are now ${e(SM.name)}. Your allegiances, alliances, and role is still the same as it was prior to consciousness transfer!</span>`);
    SM.name = user.realName;
    this.qdel();
  }
}

/** /obj/item/slimepotion/slime/steroid: one more extract from a baby */
export class SteroidPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/steroid";
  override attack(target: Mob, user: Mob) {
    // If target is not a slime.
    const M = potionSlime(this, target, user, "The steroid only works on baby slimes!");
    if (!M) return;
    // Can't steroidify adults
    if (M.isAdult) return user.toChat("<span class='warning'>Only baby slimes can use the steroid!</span>");
    if (M.stat) return user.toChat("<span class='warning'>The slime is dead!</span>");
    if (M.cores >= 5) return user.toChat("<span class='warning'>The slime already has the maximum amount of extract!</span>");
    user.toChat("<span class='notice'>You feed the slime the steroid. It will now produce one more extract.</span>");
    M.cores++;
    this.qdel();
  }
}

/** /obj/item/slimepotion/slime/stabilizer */
export class StabilizerPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/stabilizer";
  override attack(target: Mob, user: Mob) {
    const M = potionSlime(this, target, user, "The stabilizer only works on slimes!");
    if (!M) return;
    if (M.stat) return user.toChat("<span class='warning'>The slime is dead!</span>");
    if (M.mutationChance === 0) return user.toChat("<span class='warning'>The slime already has no chance of mutating!</span>");
    user.toChat("<span class='notice'>You feed the slime the stabilizer. It is now less likely to mutate.</span>");
    M.mutationChance = Math.min(Math.max(M.mutationChance - 15, 0), 100);
    this.qdel();
  }
}

/** /obj/item/slimepotion/slime/mutator: one per slime */
export class MutatorPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/mutator";
  override attack(target: Mob, user: Mob) {
    const M = potionSlime(this, target, user, "The mutator only works on slimes!");
    if (!M) return;
    if (M.stat) return user.toChat("<span class='warning'>The slime is dead!</span>");
    if (M.mutatorUsed) return user.toChat("<span class='warning'>This slime has already consumed a mutator, any more would be far too unstable!</span>");
    if (M.mutationChance === 100) return user.toChat("<span class='warning'>The slime is already guaranteed to mutate!</span>");
    user.toChat("<span class='notice'>You feed the slime the mutator. It is now more likely to mutate.</span>");
    M.mutationChance = Math.min(Math.max(M.mutationChance + 12, 0), 100);
    M.mutatorUsed = true;
    this.qdel();
  }
}

/** /obj/item/slimepotion/speed: no slowdown for an item, and a ridden vehicle as fast as it goes */
export class SpeedPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/speed";
  override afterAttack(C: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(C, user, proximity, params);
    if (!(C instanceof Obj)) return user.toChat("<span class='warning'>The potion can only be used on items or vehicles!</span>");
    if (C instanceof Item) {
      if (C.slowdown <= 0 || C.objFlags & IMMUTABLE_SLOW) {
        user.toChat(`<span class='warning'>The ${e(C.name)} can't be made any faster!</span>`);
        return super.afterAttack(C, user, proximity, params);
      }
      C.slowdown = 0;
    }
    if (C.isType("/obj/vehicle/ridden")) {
      const V = C as RiddenVehicle;
      const vehicleSpeedMod = Math.round(gameOptions.runDelay * 0.85 * 100) / 100;
      if (V.vehicleMoveDelay <= vehicleSpeedMod) {
        user.toChat(`<span class='warning'>The ${e(C.name)} can't be made any faster!</span>`);
        return super.afterAttack(C, user, proximity, params);
      }
      V.vehicleMoveDelay = vehicleSpeedMod;
    }
    user.toChat(`<span class='notice'>You slather the red gunk over the ${e(C.name)}, making it faster.</span>`);
    C.removeAtomColour(ColourPriority.Washable);
    C.addAtomColour("#FF0000", ColourPriority.Fixed);
    this.qdel();
  }
}

/** /obj/item/slimepotion/fireproof: three coats of fireproofing for clothing */
export class FireproofPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/fireproof";
  private uses = 3;
  override afterAttack(C: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(C, user, proximity, params);
    if (!this.uses) {
      this.qdel();
      return;
    }
    if (!(C instanceof Clothing)) return user.toChat("<span class='warning'>The potion can only be used on clothing!</span>");
    if (C.maxHeatProtectionTemperature >= FIRE_IMMUNITY_MAX_TEMP_PROTECT) {
      user.toChat(`<span class='warning'>The ${e(C.name)} is already fireproof!</span>`);
      return super.afterAttack(C, user, proximity, params);
    }
    user.toChat(`<span class='notice'>You slather the blue gunk over the ${e(C.name)}, fireproofing it.</span>`);
    C.name = `fireproofed ${C.name}`;
    C.removeAtomColour(ColourPriority.Washable);
    C.addAtomColour("#000080", ColourPriority.Fixed);
    C.maxHeatProtectionTemperature = FIRE_IMMUNITY_MAX_TEMP_PROTECT;
    C.heatProtection = C.bodyPartsCovered;
    C.resistanceFlags |= FIRE_PROOF;
    this.uses--;
    if (!this.uses) this.qdel();
  }
}

/** /obj/item/slimepotion/genderchange */
export class GenderPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/genderchange";
  override attack(L: Mob, user: Mob) {
    if (!(L instanceof Living) || L.stat === Stat.Dead) return user.toChat("<span class='warning'>The potion can only be used on living things!</span>");
    const G = L as Living & { gender: string };
    if (G.gender !== "male" && G.gender !== "female") return user.toChat("<span class='warning'>The potion can only be used on gendered things!</span>");
    if (G.gender === "male") {
      G.gender = "female";
      L.visibleMessage(`<span class='boldnotice'>${e(L.name)} suddenly looks more feminine!</span>`, "<span class='boldwarning'>You suddenly feel more feminine!</span>");
    } else {
      G.gender = "male";
      L.visibleMessage(`<span class='boldnotice'>${e(L.name)} suddenly looks more masculine!</span>`, "<span class='boldwarning'>You suddenly feel more masculine!</span>");
    }
    L.updateIcon();
    this.qdel();
  }
}

/** /obj/item/slimepotion/slime/renaming: a self-aware being picks its own name */
export class RenamingPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/renaming";
  private beingUsed = false;
  override async attack(M: Mob, user: Mob) {
    if (this.beingUsed) return;
    if (!M.userkey) return user.toChat(`<span class='warning'>${e(M.name)} is not self aware, and cannot pick its own name.</span>`);
    this.beingUsed = true;
    user.toChat(`<span class='notice'>You offer ${e(this.name)} to ${e(user.name)}...</span>`);
    const newName = strippedInput(await prompts.text(M, "Input a name", "What would you like your name to be?", MAX_NAME_LEN, M.realName), MAX_NAME_LEN);
    if (!newName || this.destroyed || M.destroyed || newName === M.realName || !M.adjacent(user)) {
      this.beingUsed = false;
      return;
    }
    M.visibleMessage(`<span class='notice'><span class='name'>${e(M.name)}</span> has a new name, <span class='name'>${newName}</span>.</span>`, `<span class='notice'>Your old name of <span class='name'>${e(M.realName)}</span> fades away, and your new name <span class='name'>${newName}</span> anchors itself in your mind.</span>`);
    log(LogCategory.Admin, `${user.userkey ?? "npc"}/${user.name} used ${this.name} on ${M.userkey}/${M.name}, letting them rename themselves into ${newName}.`);
    // pass null as first arg to not update records or ID/PDA
    fullyReplaceCharacterName(M, null, newName);
    this.qdel();
  }
}

/** /obj/item/slimepotion/slime/slimeradio: an animal hears the radio */
export class SlimeRadioPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/slimeradio";
  override attack(M: Mob, user: Mob) {
    if (!(M instanceof SimpleAnimal)) return user.toChat(`<span class='warning'>${e(M.name)} is too complex for the potion!</span>`);
    if (M.stat) return user.toChat(`<span class='warning'>${e(M.name)} is dead!</span>`);
    user.toChat(`<span class='notice'>You feed the potion to ${e(M.name)}.</span>`);
    M.toChat("<span class='notice'>Your mind tingles as you are fed the potion. You can hear radio waves now!</span>");
    const imp = world.spawn<Implant>("/obj/item/implant/radio/slime", this);
    imp.implant(M, user);
    this.qdel();
  }
}

// ---- the monkey recycler ----
/** DM's number text: six significant figures */
const dmNum = (n: number) => String(+n.toPrecision(6));

/** /obj/machinery/monkey_recycler */
export class MonkeyRecycler extends Machinery {
  override type = "/obj/machinery/monkey_recycler";
  /** GLOB.monkey_recyclers: only those placed by the map */
  static readonly recyclers = new Set<MonkeyRecycler>();
  storedMatter = 0;
  cubeProduction = 0.2;
  /** Keeps track of connected xenobio consoles, for deletion in Destroy() */
  readonly connected = new Set<{ connectedRecycler: MonkeyRecycler | null }>();

  override initialize() {
    super.initialize();
    if (world.mapload) MonkeyRecycler.recyclers.add(this);
  }

  override destroy() {
    MonkeyRecycler.recyclers.delete(this);
    for (const console of this.connected) console.connectedRecycler = null;
    super.destroy();
  }

  /** RefreshParts(): ranges from 0.2 to 0.8 per monkey recycled */
  refreshParts() {
    this.cubeProduction = 0;
    for (const B of componentParts(this)) if (B.isType("/obj/item/stock_parts/manipulator")) this.cubeProduction += Number((B as Item & { rating?: number }).rating ?? 1) * 0.1;
    for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/matter_bin")) this.cubeProduction += Number((M as Item & { rating?: number }).rating ?? 1) * 0.1;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Producing <b>${dmNum(this.cubeProduction)}</b> cubes for every monkey inserted.</span>`);
    return l;
  }

  /** The panel, the prying, the bolts and the crowbar are all in attackby() */
  override screwdriverAct() {
    return false;
  }
  override crowbarAct() {
    return false;
  }

  override async attackBy(O: Item, user: Mob) {
    if (this.defaultDeconstructionScrewdriver(user, "grinder_open", "grinder", O)) return true;
    if (this.defaultPryOpen(user, O)) return true;
    if (await this.defaultUnfastenWrench(user, O)) {
      this.powerChange();
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, O)) return true;
    if (this.stat) return true; // NOPOWER etc
    return super.attackBy(O, user);
  }

  /** MouseDrop_T(): only monkeys go in */
  override async mouseDrop(target: Atom, user: Mob) {
    if (!(target instanceof Living)) return false;
    if (target.isType("/mob/living/carbon/monkey")) this.stuffMonkeyIn(target, user);
    return true;
  }

  private stuffMonkeyIn(target: Living, user: Mob) {
    if (target.stat === Stat.Conscious) return void user.toChat("<span class='warning'>The monkey is struggling far too much to put it in the recycler.</span>");
    if (target.buckledTo || target.buckledMobs.length) return void user.toChat("<span class='warning'>The monkey is attached to something.</span>");
    target.qdel();
    user.toChat("<span class='notice'>You stuff the monkey into the machine.</span>");
    this.playSound("sound/machines/juicer.ogg", 50, true);
    // start shaking
    const offset = prob(50) ? -2 : 2;
    world.fx({ kind: "animate", id: this.id, loop: true, offsets: [{ px: offset, py: 0, ms: 20 }, { px: 0, py: 0, ms: 0 }] }, this);
    this.usePowerOnce(500);
    this.storedMatter += this.cubeProduction;
    this.addTimer(() => world.fx({ kind: "animate", id: this.id, offsets: [] }, this), 0);
    this.addTimer(() => user.toChat(`<span class='notice'>The machine now has ${dmNum(this.storedMatter)} monkey${this.storedMatter === 1 ? "" : "s"} worth of material stored.</span>`), 0);
  }

  override attackHand(user: Mob): boolean {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (this.panelOpen && !user.isType("/mob/living/silicon")) return false;
    this.interact(user);
    return true;
  }

  private interact(user: Mob) {
    if (this.storedMatter >= 1) {
      user.toChat("<span class='notice'>The machine hisses loudly as it condenses the ground monkey meat. After a moment, it dispenses a brand new monkey cube.</span>");
      this.playSound("sound/machines/hiss.ogg", 50, true);
      for (let i = Math.floor(this.storedMatter); i > 0; i--) {
        world.spawn("/obj/item/reagent_containers/food/snacks/monkeycube", this.loc);
        this.storedMatter--;
      }
      user.toChat(`<span class='notice'>The machine's display flashes that it has ${dmNum(this.storedMatter)} monkeys worth of material left.</span>`);
    } else user.toChat(`<span class='danger'>The machine needs at least 1 monkey worth of material to produce a monkey cube. It currently has ${dmNum(this.storedMatter)}.</span>`);
  }

  override multitoolAct(user: Mob, I: Item) {
    if (I instanceof Multitool) {
      user.toChat(`<span class='notice'>You log ${escapeHtml(this.name)} in the multitool's buffer.</span>`);
      I.buffer = this;
      return true;
    }
    return super.multitoolAct(user, I);
  }
}

registerType("/obj/item/slime_extract", SlimeExtract);
registerType("/obj/item/slimepotion", SlimePotion);
registerType("/obj/item/slimepotion/slime/docility", DocilityPotion);
registerType("/obj/item/slimepotion/slime/steroid", SteroidPotion);
registerType("/obj/item/slimepotion/slime/stabilizer", StabilizerPotion);
registerType("/obj/item/slimepotion/slime/mutator", MutatorPotion);
registerType("/obj/item/slimepotion/speed", SpeedPotion);
registerType("/obj/item/slimepotion/fireproof", FireproofPotion);
registerType("/obj/item/slimepotion/genderchange", GenderPotion);
registerType("/obj/item/slimepotion/slime/renaming", RenamingPotion);
registerType("/obj/item/slimepotion/slime/sentience", SentiencePotion);
registerType("/obj/item/slimepotion/slime/sentience/nuclear", NuclearSentiencePotion);
registerType("/obj/item/slimepotion/transference", TransferencePotion);
registerType("/obj/item/slimepotion/slime/slimeradio", SlimeRadioPotion);
registerType("/obj/machinery/monkey_recycler", MonkeyRecycler);
