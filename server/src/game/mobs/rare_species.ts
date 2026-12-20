// The species you only meet through admins, magic mirrors, slime extracts and Halloween: androids, corporate agents,
// mushroompeople, snailpeople, angels, vampires, dullahans and synths. From species_types/android.dm, corporate.dm,
// mushpeople.dm, snail.dm, angel.dm, vampire.dm, dullahan.dm and synths.dm, with the snailcrawl element.
import type { Overlay } from "@vmstation/shared";
import { BLOOD_VOLUME_MAXIMUM } from "../reagents/blood_types";
import { MovementType, PASSTABLE } from "../../engine/movable";
import { world } from "../../engine/world";
import { escapeHtml as e, HEAR_1, type Atom } from "../../engine/atom";
import { Stat, NODROP, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Trait, SPECIES_TRAIT } from "../../engine/traits";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Carbon, Human } from "./human";
import type { Living } from "./living";
import { Species, registerSpecies, holidayHooks } from "./species";
import { SpeciesTrait } from "./species_defines";
import type { MobLayer } from "./mob_layers";
import { BODYPART_ROBOTIC, BODYPART_ORGANIC, HeadPart, healOverallDamage, regenerateLimb } from "./bodyparts";
import { Storage } from "../items/storage";
import { TurfWet } from "../turfs/wet_floor";
import { OpenTurf } from "../turfs/turfs";
import { newArt, type MartialArt } from "../combat/martial";
import { ItemAction, InnateAction, ActionCheck, type ActionItem } from "../action";
import { composeMessage, type SpeechArgs } from "../speech";
import type { Reagent } from "../reagents/reagent";
import { ReagentMethod } from "../reagents/reagent";
import { getOrgan } from "../medical/organs";
import { airOf } from "../atmos/air";
import { antiMagicCheck } from "../combat/anti_magic";
import { Tongue } from "../medical/internal_organs/tongue";
import { Heart } from "../medical/internal_organs/heart";
import { Eyes } from "../medical/internal_organs/eyes";
import { createSpell, addSpell, removeSpell, type Spell } from "../spells/spell";
import { ShapeshiftHolder } from "../spells/wizard_spells2";

/** REAGENTS_METABOLISM */
const REAGENTS_METABOLISM = 0.4;
/** BLOOD_VOLUME_SURVIVE */
const BLOOD_VOLUME_SURVIVE = 122;
/** VAMP_DRAIN_AMOUNT */
const VAMP_DRAIN_AMOUNT = 50;
/** MOVESPEED_ID_SNAIL_CRAWL */
const MOVESPEED_ID_SNAIL_CRAWL = "SNAIL_CRAWL";
/** HIDEJUMPSUIT */
const HIDEJUMPSUIT = 1 << 2;
/** SPAN_CLOWN */
const SPAN_CLOWN = "clown";
/** SPAN_ROBOT */
const SPAN_ROBOT = "robot";

// ---- species_types/android.dm ----
/** /datum/species/android */
class AndroidSpecies extends Species {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    for (const O of C.bodyparts) O.changeBodypartStatus(BODYPART_ROBOTIC, false, true);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    for (const O of C.bodyparts) O.changeBodypartStatus(BODYPART_ORGANIC, false, true);
  }
}
registerSpecies("/datum/species/android", AndroidSpecies);

// ---- species_types/mushpeople.dm ----
/** /datum/species/mush: mush mush */
class MushSpecies extends Species {
  mush: MartialArt | null = null;
  /** hard locked out of roundstart on the order of design lead kor */
  override checkRoundstartEligible(): boolean {
    return false;
  }
  override afterEquipJob(_jobTitle: string | null, H: Human) {
    // pomf pomf
    H.grantLanguage("mushroom");
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    if (!C.features.caps) {
      C.features.caps = "Round";
      C.updateIcon();
    }
    if (!C.faction.includes("mushroom")) C.faction.push("mushroom");
    this.mush = newArt("mushpunch");
    this.mush?.teach(C);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    C.faction = C.faction.filter((f) => f !== "mushroom");
    this.mush?.remove(C);
    this.mush = null;
  }
  override handleChemicals(chem: Reagent, H: Human): boolean {
    if (chem.type === "/datum/reagent/toxin/plantbgone/weedkiller") {
      H.adjustToxLoss(3);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    return false;
  }
  override handleMutantBodyparts(H: Human, _forcedColour: string | null = H.forcedColour): Map<MobLayer, Overlay[]> {
    return super.handleMutantBodyparts(H, null);
  }
}
registerSpecies("/datum/species/mush", MushSpecies);

// ---- species_types/snail.dm ----
/** /datum/element/snailcrawl: the carbons it's attached to */
const snailcrawlers = new WeakSet<Carbon>();
/** lubricate() */
function lubricate(snail: Atom): boolean {
  const OT = snail.getTurf();
  if (OT instanceof OpenTurf) {
    OT.makeSlippery(TurfWet.Lube, 2000);
    return true;
  }
  return false;
}
// snail_crawl(), on COMSIG_MOVABLE_MOVED
world.events.on("mobMoved", (snail: Mob) => {
  if (!(snail instanceof Carbon) || !snailcrawlers.has(snail)) return;
  if (snail.resting && !snail.buckledTo && lubricate(snail)) snail.addMovespeedModifier(MOVESPEED_ID_SNAIL_CRAWL, -7, { movetypes: MovementType.Ground });
  else snail.removeMovespeedModifier(MOVESPEED_ID_SNAIL_CRAWL);
});

/** /datum/species/snail */
class SnailSpecies extends Species {
  override handleChemicals(chem: Reagent, H: Human): boolean {
    if (chem.isType("/datum/reagent/consumable/sodiumchloride")) {
      H.adjustFireLoss(2);
      H.playSound("sound/weapons/sear.ogg", 30, true);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    return false;
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    const bag = C.slots.back;
    // dropItemToGround() returns TRUE even if it's null
    if (!(bag instanceof SnailShell) && (!bag || C.dropItemToGround(bag))) {
      const shell = world.spawn<Item>("/obj/item/storage/backpack/snail", C);
      if (!C.equipToSlot(shell, "back")) shell.qdel();
    }
    snailcrawlers.add(C);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    snailcrawlers.delete(C);
    C.removeMovespeedModifier(MOVESPEED_ID_SNAIL_CRAWL);
    const bag = C.slots.back;
    if (bag instanceof SnailShell) {
      bag.emptyStorage();
      C.unequip(bag, true);
      bag.qdel();
    }
  }
}
registerSpecies("/datum/species/snail", SnailSpecies);

/** /obj/item/storage/backpack/snail: worn by snails as armor and storage compartment */
export class SnailShell extends Storage {
  override type = "/obj/item/storage/backpack/snail";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
}
registerType("/obj/item/storage/backpack/snail", SnailShell);

// ---- species_types/angel.dm ----
/** /datum/action/innate/flight */
class FlightAction extends InnateAction {
  override name = "Toggle Flight";
  override checkFlags = ActionCheck.Conscious | ActionCheck.Stun;
  override iconIcon = "icons/mob/actions/actions_items";
  override buttonIconState = "flight";
  override activate() {
    const H = this.owner as Human;
    const A = H.species as AngelSpecies;
    if (!A.canFly(H)) return;
    if (H.movementType & MovementType.Flying) {
      H.toChat("<span class='notice'>You settle gently back onto the ground...</span>");
      A.toggleFlight(H, false);
      H.updateMobility();
    } else {
      H.toChat("<span class='notice'>You beat your wings and begin to hover gently above the ground...</span>");
      A.toggleFlight(H, true);
      H.setResting(false, false);
    }
  }
}

/** /datum/species/angel */
class AngelSpecies extends Species {
  fly: FlightAction | null = null;
  override onSpeciesGain(H: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(H, oldSpecies, prefLoad);
    if (H.features.wings !== "Angel") {
      if (!H.species.mutantBodyparts.includes("wings")) H.species.mutantBodyparts.push("wings");
      H.features.wings = "Angel";
      H.updateIcon();
    }
    if (!this.fly) {
      this.fly = new FlightAction();
      this.fly.grant(H);
    }
    H.traits.add(Trait.Holy, SPECIES_TRAIT);
  }
  override onSpeciesLoss(H: Human, newSpecies: Species, prefLoad = false) {
    this.fly?.remove(H);
    if (H.movementType & MovementType.Flying) H.setMovetype(H.movementType & ~MovementType.Flying);
    this.toggleFlight(H, false);
    if (H.features.wings === "Angel") {
      const parts = H.species.mutantBodyparts;
      if (parts.includes("wings")) parts.splice(parts.indexOf("wings"), 1);
      H.features.wings = "None";
      H.updateIcon();
    }
    H.traits.delete(Trait.Holy, SPECIES_TRAIT);
    super.onSpeciesLoss(H, newSpecies, prefLoad);
  }
  override specLife(H: Human) {
    this.handleFlight(H);
  }
  /** HandleFlight() */
  private handleFlight(H: Human): boolean {
    if (H.movementType & MovementType.Flying) {
      if (!this.canFly(H)) {
        this.toggleFlight(H, false);
        return false;
      }
      return true;
    }
    return false;
  }
  /** CanFly() */
  canFly(H: Human): boolean {
    if (H.stat || H.lying) return false;
    // Jumpsuits have tail holes, so it makes sense they have wing holes too
    const suit = H.slots.wear_suit;
    if (suit && suit.flagsInv & HIDEJUMPSUIT && (!suit.speciesException || !suit.speciesException.some((t) => this.isType(t)))) {
      H.toChat("Your suit blocks your wings from extending!");
      return false;
    }
    const T = H.getTurf();
    if (!T) return false;
    const environment = airOf(T);
    if (environment && !(environment.pressure() > 30)) {
      H.toChat("<span class='warning'>The atmosphere is too thin for you to fly!</span>");
      return false;
    }
    return true;
  }
  /** flyslip() */
  private flyslip(H: Human): boolean {
    const buckledObj = H.buckledTo;
    H.toChat("<span class='notice'>Your wings spazz out and launch you!</span>");
    H.loc?.playSound("sound/misc/slip.ogg", 50, true, -3);
    for (const I of [...H.held]) if (I) H.accident(I);
    const olddir = H.dir;
    H.stopPulling();
    if (buckledObj) {
      (buckledObj as Atom & { unbuckleMob?(M: Mob): void }).unbuckleMob?.(H);
      (buckledObj as Atom & { step?(d: number): boolean }).step?.(olddir);
    } else {
      for (let i = 1; i < 5; i++) {
        H.addTimer(() => {
          H.step(olddir);
          H.spin(100, 100);
        }, i);
      }
    }
    return true;
  }
  override specStun(H: Human, amount: number): number {
    if (H.movementType & MovementType.Flying) {
      this.toggleFlight(H, false);
      this.flyslip(H);
    }
    return super.specStun(H, amount);
  }
  override negatesGravity(H: Human): boolean {
    return !!(H.movementType & MovementType.Flying);
  }
  override spaceMove(H: Human): boolean {
    return !!(H.movementType & MovementType.Flying);
  }
  /** ToggleFlight() */
  toggleFlight(H: Human, flight: boolean) {
    if (flight && this.canFly(H)) {
      this.stunmod = 2;
      this.speedmod = -0.35;
      H.setMovetype(H.movementType | MovementType.Flying);
      this.overrideFloat = true;
      H.passFlags |= PASSTABLE;
      H.openWings();
    } else {
      this.stunmod = 1;
      this.speedmod = 0;
      H.setMovetype(H.movementType & ~MovementType.Flying);
      this.overrideFloat = false;
      H.passFlags &= ~PASSTABLE;
      H.closeWings();
    }
  }
}
registerSpecies("/datum/species/angel", AngelSpecies);

// ---- species_types/vampire.dm ----
/** /datum/species/vampire */
class VampireSpecies extends Species {
  infoText: string;
  /** attached to the datum itself to avoid cloning memes, and other duplicates */
  batform: Spell | null = null;
  constructor(type: string) {
    super(type);
    this.infoText = String(this.vars.infoText ?? "");
  }
  override checkRoundstartEligible(): boolean {
    return holidayHooks.isHalloween();
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    C.toChat(this.infoText);
    C.skinTone = "albino";
    C.updateIcon();
    if (!this.batform) {
      this.batform = createSpell("/obj/effect/proc_holder/spell/targeted/shapeshift/bat");
      addSpell(C, this.batform);
    }
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    if (this.batform) {
      removeSpell(C, this.batform.type);
      this.batform = null;
    }
  }
  override specLife(C: Human) {
    super.specLife(C);
    if (C.loc?.isType("/obj/structure/closet/crate/coffin")) {
      healOverallDamage(C, 4, 4, 0, BODYPART_ORGANIC);
      C.adjustToxLoss(-4);
      C.adjustOxyLoss(-4);
      C.adjustCloneLoss(-4);
      return;
    }
    C.bloodVolume -= 0.75;
    if (C.bloodVolume <= BLOOD_VOLUME_SURVIVE) {
      C.toChat("<span class='danger'>You ran out of blood!</span>");
      const H = C.contents.find((c): c is ShapeshiftHolder => c instanceof ShapeshiftHolder);
      // make sure we're killing the bat if you are out of blood
      if (H) H.shape?.dust();
      C.dust();
    }
    if (C.getTurf()?.area?.isType("/area/chapel")) {
      C.toChat("<span class='warning'>You don't belong here!</span>");
      C.adjustFireLoss(20);
      C.adjustFireStacks(6);
      C.igniteMob();
    }
  }
  override checkSpeciesWeakness(weapon: Item, _attacker: Mob): number {
    // Whips deal 2x damage to vampires. Vampire killer.
    return weapon.isType("/obj/item/nullrod/whip") ? 1 : 0;
  }
}
registerSpecies("/datum/species/vampire", VampireSpecies);

/** /datum/action/item_action/organ_action: only while the organ is in someone */
class OrganAction extends ItemAction {
  override checkFlags = ActionCheck.Conscious;
  override isAvailable(): boolean {
    if (!(this.target as OrganWithActions).owner) return false;
    return super.isAvailable();
  }
}
type OrganWithActions = ActionItem & Item & { owner: Carbon | null };

/** /datum/action/item_action/organ_action/vampire */
class VampireDrainAction extends OrganAction {
  override name = "Drain Victim";
  override desc = "Leech blood from any carbon victim you are passively grabbing.";
  override trigger(): boolean {
    const ret = super.trigger();
    if (this.owner instanceof Carbon) void drainVictim(this.owner, this.target as VampireTongue);
    return ret;
  }
}

/** The vampire tongue's drain: whoever you're passively grabbing */
export async function drainVictim(H: Carbon, V: VampireTongue) {
  if (V.drainCooldown >= world.time) {
    H.toChat("<span class='warning'>You just drained blood, wait a few seconds!</span>");
    return;
  }
  if (!(H.pulling instanceof Carbon)) return;
  const victim = H.pulling;
  if (H.bloodVolume >= BLOOD_VOLUME_MAXIMUM) {
    H.toChat("<span class='warning'>You're already full!</span>");
    return;
  }
  if (victim.stat === Stat.Dead) {
    H.toChat("<span class='warning'>You need a living victim!</span>");
    return;
  }
  if (!victim.bloodVolume || (victim instanceof Human && (victim.species.has(SpeciesTrait.Noblood) || victim.species.exoticBlood))) {
    H.toChat(`<span class='warning'>${e(victim.name)} doesn't have blood!</span>`);
    return;
  }
  V.drainCooldown = world.time + 3000;
  if (antiMagicCheck(victim, false, true, false, 0)) {
    victim.toChat(`<span class='warning'>${e(H.name)} tries to bite you, but stops before touching you!</span>`);
    H.toChat(`<span class='warning'>${e(victim.name)} is blessed! You stop just in time to avoid catching fire.</span>`);
    return;
  }
  if (victim.reagents?.has("/datum/reagent/consumable/garlic")) {
    victim.toChat(`<span class='warning'>${e(H.name)} tries to bite you, but recoils in disgust!</span>`);
    H.toChat(`<span class='warning'>${e(victim.name)} reeks of garlic! you can't bring yourself to drain such tainted blood.</span>`);
    return;
  }
  if (!(await H.doAfter(3000, victim))) return;
  // How much capacity we have left to absorb blood
  const bloodVolumeDifference = BLOOD_VOLUME_MAXIMUM - H.bloodVolume;
  const drainedBlood = Math.min(victim.bloodVolume, VAMP_DRAIN_AMOUNT, bloodVolumeDifference);
  victim.toChat(`<span class='danger'>${e(H.name)} is draining your blood!</span>`);
  H.toChat("<span class='notice'>You drain some blood!</span>");
  H.playSound("sound/items/drink.ogg", 30, true, -2);
  victim.bloodVolume = Math.min(Math.max(victim.bloodVolume - drainedBlood, 0), BLOOD_VOLUME_MAXIMUM);
  H.bloodVolume = Math.min(Math.max(H.bloodVolume + drainedBlood, 0), BLOOD_VOLUME_MAXIMUM);
  if (!victim.bloodVolume) H.toChat(`<span class='notice'>You finish off ${e(victim.name)}'s blood supply.</span>`);
}

/** /obj/item/organ/tongue/vampire */
export class VampireTongue extends Tongue implements ActionItem {
  override type = "/obj/item/organ/tongue/vampire";
  drainCooldown = 0;
  private readonly organActions: OrganAction[] = [new VampireDrainAction(this)];
  override onInsert(M: Carbon) {
    super.onInsert(M);
    for (const A of this.organActions) A.grant(M);
  }
  override onRemove(M: Carbon, noIdTransfer = false) {
    for (const A of this.organActions) A.remove(M);
    super.onRemove(M, noIdTransfer);
  }
  /** ui_action_click() */
  uiActionClick(user: Mob, _action: ItemAction) {
    this.attackSelf(user);
  }
}
registerType("/obj/item/organ/tongue/vampire", VampireTongue);

/** /datum/action/item_action/organ_action/vampire_heart */
class VampireHeartAction extends OrganAction {
  override name = "Check Blood Level";
  override desc = "Check how much blood you have remaining.";
  override trigger(): boolean {
    const ret = super.trigger();
    if (this.owner instanceof Carbon) this.owner.toChat(`<span class='notice'>Current blood level: ${this.owner.bloodVolume}/${BLOOD_VOLUME_MAXIMUM}.</span>`);
    return ret;
  }
}

/** /obj/item/organ/heart/vampire */
export class VampireHeart extends Heart implements ActionItem {
  override type = "/obj/item/organ/heart/vampire";
  private readonly organActions: OrganAction[] = [new VampireHeartAction(this)];
  override onInsert(M: Carbon) {
    super.onInsert(M);
    for (const A of this.organActions) A.grant(M);
  }
  override onRemove(M: Carbon, noIdTransfer = false) {
    for (const A of this.organActions) A.remove(M);
    super.onRemove(M, noIdTransfer);
  }
  /** ui_action_click() */
  uiActionClick(user: Mob, _action: ItemAction) {
    this.attackSelf(user);
  }
}
registerType("/obj/item/organ/heart/vampire", VampireHeart);

// ---- species_types/dullahan.dm ----
/** /datum/species/dullahan */
class DullahanSpecies extends Species {
  myhead: DullahanRelay | null = null;
  override checkRoundstartEligible(): boolean {
    return holidayHooks.isHalloween();
  }
  override onSpeciesGain(H: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(H, oldSpecies, prefLoad);
    H.flags1 &= ~HEAR_1;
    const head = H.getBodypart("head");
    if (head) {
      head.dropLimb();
      head.flags1 = HEAR_1;
      head.throwforce = 25;
      this.myhead = world.spawn<DullahanRelay>("/obj/item/dullahan_relay", head);
      this.myhead.owner = H;
      H.putInHands(head);
    }
  }
  override onSpeciesLoss(H: Human, newSpecies: Species, prefLoad = false) {
    // |= ~HEAR_1: every other flag goes on, and the body never hears again
    H.flags1 |= ~HEAR_1 & 0xffffff;
    H.resetPerspective(H);
    if (this.myhead) {
      const DR = this.myhead;
      this.myhead = null;
      DR.owner = null;
      DR.qdel();
    }
    regenerateLimb(H, "head", false);
    super.onSpeciesLoss(H, newSpecies, prefLoad);
  }
  override specLife(H: Human) {
    if (!this.myhead || this.myhead.destroyed) {
      this.myhead = null;
      H.gib();
    }
    if (H.destroyed) return;
    const head2 = H.getBodypart("head");
    if (head2) {
      this.myhead = null;
      H.gib();
    }
  }
  /** update_vision_perspective() */
  updateVisionPerspective(H: Human) {
    const eyes = getOrgan(H, "eyes");
    if (eyes instanceof Eyes) {
      Carbon.updateTintHook?.(H);
      if (eyes.tint) H.resetPerspective(H);
      else H.resetPerspective(this.myhead);
    }
  }
}
registerSpecies("/datum/species/dullahan", DullahanSpecies);

/** /obj/item/organ/tongue/dullahan: you talk out of your head */
export class DullahanTongue extends Tongue {
  override type = "/obj/item/organ/tongue/dullahan";
  override handleSpeech(_speaker: Carbon, speechArgs: SpeechArgs) {
    const H = this.owner;
    if (H instanceof Human && H.species.id === "dullahan") {
      const D = H.species as DullahanSpecies;
      const O = D.myhead?.loc;
      if (O && O.isType("/obj")) (O as Obj).say(speechArgs.message);
    }
    speechArgs.message = "";
  }
}
registerType("/obj/item/organ/tongue/dullahan", DullahanTongue);

/** /datum/action/item_action/organ_action/dullahan */
class DullahanPerspectiveAction extends OrganAction {
  override name = "Toggle Perspective";
  override desc = "Switch between seeing normally from your head, or blindly from your body.";
  override trigger(): boolean {
    const ret = super.trigger();
    const DE = this.target as DullahanEyes;
    if (DE.tint) DE.tint = 0;
    else DE.tint = Infinity;
    const H = this.owner;
    if (H instanceof Human && H.species.id === "dullahan") (H.species as DullahanSpecies).updateVisionPerspective(H);
    return ret;
  }
}

/** /obj/item/organ/eyes/dullahan: head vision */
export class DullahanEyes extends Eyes implements ActionItem {
  override type = "/obj/item/organ/eyes/dullahan";
  private readonly organActions: OrganAction[] = [new DullahanPerspectiveAction(this)];
  override onInsert(M: Carbon) {
    super.onInsert(M);
    for (const A of this.organActions) A.grant(M);
  }
  override onRemove(M: Carbon) {
    for (const A of this.organActions) A.remove(M);
    super.onRemove(M);
  }
  /** ui_action_click() */
  uiActionClick(user: Mob, _action: ItemAction) {
    this.attackSelf(user);
  }
}
registerType("/obj/item/organ/eyes/dullahan", DullahanEyes);

/** /obj/item/dullahan_relay: in the head, hearing for the body */
export class DullahanRelay extends Item {
  override type = "/obj/item/dullahan_relay";
  owner: Living | null = null;
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  process() {
    if (!(this.loc instanceof HeadPart) || !this.owner || this.owner.destroyed) {
      this.qdel();
      return PROCESS_KILL;
    }
    return undefined;
  }
  /** Hear() */
  hear(speaker: Atom, language: string | null, raw: string, spans: string[], mode: string | null) {
    if (this.owner && !this.owner.destroyed) this.owner.toChat(composeMessage(this, speaker, language, raw, spans, mode));
    else this.qdel();
  }
  override destroy() {
    SSobj.processing.delete(this);
    const H = this.owner;
    if (H && !H.destroyed && H instanceof Human && H.species.id === "dullahan") {
      (H.species as DullahanSpecies).myhead = null;
      H.gib();
    }
    this.owner = null;
    super.destroy();
  }
}
registerType("/obj/item/dullahan_relay", DullahanRelay);

/** The relays in the world (HEAR_1) */
world.events.on("hear", (speaker: Atom, message: string, language: string, _kind: string, range: number, source: Atom, spans: string[] = [], mode: string | null = null) => {
  for (const D of [...SSobj.processing]) {
    if (!(D instanceof DullahanRelay) || D.destroyed || !world.inView(source, D, range)) continue;
    D.hear(speaker, language || null, message, spans, mode);
  }
});

// ---- species_types/synths.dm ----
/** /datum/species/synth */
class SynthSpecies extends Species {
  /** When their health gets to this level their synthflesh partially falls off */
  disguiseFailHealth: number;
  /** a species to do most of our work for us, unless we're damaged */
  fakeSpecies: Species | null = null;
  /** for getting these values back for assume_disguise() */
  private readonly initialSpeciesTraits: SpeciesTrait[];
  private readonly initialInherentTraits: Trait[];
  constructor(type: string) {
    super(type);
    this.disguiseFailHealth = Number(this.vars.disguiseFailHealth ?? 75);
    this.initialSpeciesTraits = [...this.speciesTraits];
    this.initialInherentTraits = [...this.inherentTraits];
  }
  override onSpeciesGain(H: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(H, oldSpecies, prefLoad);
    this.assumeDisguise(oldSpecies, H);
  }
  override handleChemicals(chem: Reagent, H: Human): boolean {
    if (chem.type === "/datum/reagent/medicine/synthflesh") {
      // heal a little
      chem.reactionMob(H, ReagentMethod.Touch, 2, false);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    return super.handleChemicals(chem, H);
  }
  /** assume_disguise() */
  private assumeDisguise(S: Species | null, H: Human) {
    if (S && !S.isType(this.type)) {
      this.name = S.name;
      this.sayMod = S.sayMod;
      this.sexes = S.sexes;
      this.speciesTraits = [...new Set([...this.initialSpeciesTraits, ...S.speciesTraits])];
      this.inherentTraits = [...new Set([...this.initialInherentTraits, ...S.inherentTraits])];
      this.attackVerb = S.attackVerb;
      this.attackSound = S.attackSound;
      this.missSound = S.missSound;
      this.meat = S.meat;
      this.mutantBodyparts = [...S.mutantBodyparts];
      this.mutantOrgans = [...S.mutantOrgans];
      this.defaultFeatures = { ...S.defaultFeatures };
      this.nojumpsuit = S.nojumpsuit;
      this.noEquip = [...S.noEquip];
      this.limbsId = S.limbsId;
      this.useSkintones = S.useSkintones;
      this.fixedMutColor = S.fixedMutColor;
      this.hairColor = S.hairColor;
      this.fakeSpecies = new (S.constructor as new (type: string) => Species)(S.type);
    } else {
      this.name = String(this.vars.name ?? "");
      this.sayMod = String(this.vars.sayMod ?? "says");
      this.speciesTraits = [...this.initialSpeciesTraits];
      this.inherentTraits = [...this.initialInherentTraits];
      this.attackVerb = String(this.vars.attackVerb ?? "punch");
      this.attackSound = String(this.vars.attackSound ?? "sound/weapons/punch1.ogg");
      this.missSound = String(this.vars.missSound ?? "sound/weapons/punchmiss.ogg");
      this.mutantBodyparts = [];
      this.defaultFeatures = {};
      this.nojumpsuit = !!this.vars.nojumpsuit;
      this.noEquip = [];
      this.fakeSpecies = null;
      this.meat = null;
      this.limbsId = "synth";
      this.useSkintones = false;
      this.sexes = false;
      this.fixedMutColor = "";
      this.hairColor = "";
    }
    // propagates the damage_overlay changes
    for (const BP of H.bodyparts) BP.updateLimb();
    // to update limb icon cache with the new damage overlays
    H.updateIcon();
  }

  // Proc redirects: passing procs onto the fake_species, to ensure we look as much like them as possible
  override handleHair(H: Human, forcedColour: string | null = H.forcedColour): Overlay[] {
    if (this.fakeSpecies) return this.fakeSpecies.handleHair(H, forcedColour);
    return super.handleHair(H, forcedColour);
  }
  override handleBody(H: Human): Overlay[] {
    if (this.fakeSpecies) return this.fakeSpecies.handleBody(H);
    return super.handleBody(H);
  }
  /** The original hands this to the fake species' handle_body(), which draws nothing more than the body did */
  override handleMutantBodyparts(H: Human, forcedColour: string | null = H.forcedColour): Map<MobLayer, Overlay[]> {
    if (this.fakeSpecies) {
      this.fakeSpecies.handleBody(H);
      return new Map();
    }
    return super.handleMutantBodyparts(H, forcedColour);
  }
  /** handle_speech() */
  handleSpeech(L: Human, speechArgs: SpeechArgs) {
    if (this.fakeSpecies && L.health > this.disguiseFailHealth) {
      if (this.fakeSpecies.type === "/datum/species/golem/bananium" && !speechArgs.spans.includes(SPAN_CLOWN)) speechArgs.spans.push(SPAN_CLOWN);
      else if (this.fakeSpecies.type === "/datum/species/golem/clockwork" && !speechArgs.spans.includes(SPAN_ROBOT)) speechArgs.spans.push(SPAN_ROBOT);
    }
  }
}
registerSpecies("/datum/species/synth", SynthSpecies);

// COMSIG_MOB_SAY: the synth's handle_speech()
world.events.on("mobSay", (M: Mob, speechArgs: SpeechArgs) => {
  if (M instanceof Human && M.species instanceof SynthSpecies) M.species.handleSpeech(M, speechArgs);
});

