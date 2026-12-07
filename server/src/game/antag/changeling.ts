// Changelings, ported from modules/antagonists/changeling/changeling.dm, cellular_emporium.dm and
// gamemodes/changeling/changeling.dm: the antagonist datum with its stored DNA profiles, chemicals and genetic
// points, the cellular emporium its powers are bought from, the hivemind, the flesh disguises, and the changeling
// objectives. Each power is its own class, in changeling_powers.ts, changeling_stings.ts and changeling_mutations.ts.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { NODROP, Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Item } from "../../engine/item";
import { ChatType } from "@vmstation/shared";
import { Carbon, Human, speciesPath, type SlotName } from "../mobs/human";
import { define, resolvedVars } from "../../engine/typetree";
import { Living, type ScreenObj } from "../mobs/living";
import { followLink } from "../mobs/observer";
import { Clothing } from "../items/items";
import { Brain, ORGAN_VITAL, getOrganByType } from "../medical/organs";
import { domutcheck, getDNA, hasDNA } from "../genetics/dna";
import { AntagDatum, allAntags, printPlayer, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { AssassinateObjective, DestroyObjective, DownloadObjective, EscapeObjective, EscapeWithIdentityObjective, MaroonObjective, Objective, StealObjective, activeAIs } from "./objective";
import { SpecialRole } from "./roles";
import { joinedPlayerCount, roundInProgress, roundSettingUp } from "../gamemodes/round_state";
import { registerUI } from "../ui";
import { prompts } from "../input";
import { Reagent, registerReagent } from "../reagents/reagent";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { mindOf, minds, type Mind } from "../mind";
import { COMMAND_POSITIONS, JOBS, getLivingHeads } from "../jobs";
import { onCentCom } from "../levels";
import { mindswapResistantRoles } from "../spells/wizard_spells";
import type { ChangelingPower } from "./changeling_powers";
import type { ChangelingSting } from "./changeling_stings";

/** LING_FAKEDEATH_TIME: how long Reviving Stasis takes before the changeling can rise */
export const LING_FAKEDEATH_TIME = 400;
/** LING_DEAD_GENETICDAMAGE_HEAL_CAP: genetic damage never heals below this while dead */
const LING_DEAD_GENETICDAMAGE_HEAL_CAP = 50;
/** LING_ABSORB_RECENT_SPEECH: how many of a victim's recent lines an absorption reveals */
export const LING_ABSORB_RECENT_SPEECH = 8;
/** CHANGELING_TRAIT: the source of the traits a changeling's powers grant */
export const CHANGELING_TRAIT = "changeling";
/** CHANGELING_DRAIN: the source of an absorbed victim's husking and ruined DNA */
const CHANGELING_DRAIN = "drain";
/** The clown mutation a changeling evolves past */
const CLOWN_MUTATION = "/datum/mutation/human/clumsy";
/** The option select_dna() offers for shedding the flesh disguise */
const DROP_FLESH_DISGUISE = "Drop Flesh Disguise";

/** GLOB.possible_changeling_IDs: each changeling takes one of these as its hivemind name */
export const possibleChangelingIds = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota", "Kappa", "Lambda", "Mu", "Nu", "Xi", "Omicron", "Pi", "Rho", "Sigma", "Tau", "Upsilon", "Phi", "Chi", "Psi", "Omega"];

// ---- stored DNA ----

/** A copy of someone's DNA, kept apart from any body: their identity, appearance and genes */
export interface Dna {
  name: string;
  ue: string;
  uniIdentity: string;
  bloodType: string;
  species: string;
  gender: Human["gender"];
  features: Record<string, string>;
  /** The mutation index (the structural enzymes), carried over by transformations that transfer genes */
  mutationIndex: ReadonlyMap<string, string>;
  look: Pick<Human, "skinTone" | "hairStyle" | "hairColor" | "facialHairStyle" | "facialHairColor" | "eyeColor">;
}

/** copy_dna(): a stored copy of a human's DNA */
export function dnaOf(h: Human): Dna {
  const D = getDNA(h);
  return {
    name: h.realName,
    ue: h.dnaUE,
    uniIdentity: D.uniIdentity,
    bloodType: h.bloodType,
    species: h.speciesId,
    gender: h.gender,
    features: { ...h.features },
    mutationIndex: new Map(D.mutationIndex),
    look: { skinTone: h.skinTone, hairStyle: h.hairStyle, hairColor: h.hairColor, facialHairStyle: h.facialHairStyle, facialHairColor: h.facialHairColor, eyeColor: h.eyeColor },
  };
}

/** dna/is_same_as(): the same person, down to the genes */
export function sameDna(a: Dna, b: Dna): boolean {
  if (a.uniIdentity !== b.uniIdentity || a.name !== b.name || a.species !== b.species || a.bloodType !== b.bloodType) return false;
  if (JSON.stringify(a.features) !== JSON.stringify(b.features)) return false;
  if (a.mutationIndex.size !== b.mutationIndex.size) return false;
  for (const [k, v] of a.mutationIndex) if (b.mutationIndex.get(k) !== v) return false;
  return true;
}

/** transfer_identity(): the body takes on the stored identity, and the stored genes too when transferSE is set */
export function applyDna(h: Human, d: Dna, transferSE = false): void {
  const D = getDNA(h);
  if (h.speciesId !== d.species) h.setSpecies(d.species);
  h.realName = d.name;
  h.dnaUE = d.ue;
  D.uniIdentity = d.uniIdentity;
  h.bloodType = d.bloodType as Human["bloodType"];
  h.gender = d.gender;
  h.features = { ...d.features };
  if (transferSE) D.mutationIndex = new Map(d.mutationIndex);
  Object.assign(h, d.look);
  h.updateName();
  h.updateIcon();
}

// ---- profiles ----

/** GLOB.slots: the slots a profile remembers, and the flesh a transformation grows into each (GLOB.slot2type) */
const FLESH_DISGUISE_TYPES: Readonly<Partial<Record<SlotName, string>>> = {
  head: "/obj/item/clothing/head/changeling",
  wear_mask: "/obj/item/clothing/mask/changeling",
  back: "/obj/item/changeling",
  wear_suit: "/obj/item/clothing/suit/changeling",
  w_uniform: "/obj/item/clothing/under/changeling",
  shoes: "/obj/item/clothing/shoes/changeling",
  belt: "/obj/item/changeling",
  gloves: "/obj/item/clothing/gloves/changeling",
  glasses: "/obj/item/clothing/glasses/changeling",
  ears: "/obj/item/changeling",
  wear_id: "/obj/item/changeling",
  s_store: "/obj/item/changeling",
};
const DISGUISE_SLOTS = Object.keys(FLESH_DISGUISE_TYPES) as SlotName[];

/** What a worn item looked like: the appearance, name, flags_cover, item_color and item_state a profile keeps */
interface WornAppearance {
  name: string;
  desc: string | null;
  icon: string;
  iconState: string;
  color: string | null;
  itemState: string | null;
  wornIconState: string | null;
  mobOverlayIcon: string | null;
  flagsCover: number;
  itemColor: string | null;
}

/** /datum/changelingprofile: one identity a changeling can take, and what that person was wearing */
export class ChangelingProfile {
  name = "a bug";
  /** Protected profiles are never pushed out to make room */
  isProtected = false;
  dna: Dna;
  /** Each worn slot's appearance (name_list, appearance_list, flags_cover_list, item_color_list, item_state_list) */
  readonly worn = new Map<SlotName, WornAppearance>();
  underwear = "Nude";
  undershirt = "Nude";
  socks = "Nude";

  constructor(dna: Dna) {
    this.dna = dna;
  }

  /** copy_profile() */
  copyProfile(): ChangelingProfile {
    const copy = new ChangelingProfile({ ...this.dna, features: { ...this.dna.features }, mutationIndex: new Map(this.dna.mutationIndex), look: { ...this.dna.look } });
    copy.name = this.name;
    copy.isProtected = this.isProtected;
    for (const [slot, look] of this.worn) copy.worn.set(slot, { ...look });
    copy.underwear = this.underwear;
    copy.undershirt = this.undershirt;
    copy.socks = this.socks;
    return copy;
  }
}

/** The power classes, in the order they were registered (all_powers) */
export type ChangelingPowerType = new () => ChangelingPower;
const allPowers: ChangelingPowerType[] = [];
/** Adds a power class to the ones changelings can be given or buy */
export function registerChangelingPower(type: ChangelingPowerType): void {
  allPowers.push(type);
}

/** /datum/antagonist/changeling */
export class Changeling extends AntagDatum {
  override type = "/datum/antagonist/changeling";
  override name = "Changeling";
  override roundendCategory = "changelings";

  override antagListingName(): string {
    return `${super.antagListingName()}(${escapeHtml(this.changelingID)})`;
  }

  /** The base listing name, for subtypes that replace the changeling ID */
  protected baseListingName(): string {
    return super.antagListingName();
  }
  override jobRank = SpecialRole.Changeling;
  override roleColor = "#800080";
  protected override antagMoodlet = "focused";
  protected override greetSound = "sound/ambience/antag/ling_aler";
  protected youAreGreet = true;
  protected giveObjectives = true;
  /** Should we assign team objectives? */
  teamMode = false;
  /** Another changeling exists, so the objectives may pit them against each other */
  private competitiveObjectives = false;

  /** Every identity this changeling can take, oldest first */
  storedProfiles: ChangelingProfile[] = [];
  firstProf: ChangelingProfile | null = null;
  /** How many extra DNA strands the changeling can store for transformation */
  dnaMax = 6;
  absorbedCount = 0;
  /** DNA gained using Absorb, not the DNA sting */
  trueAbsorbs = 0;
  chemCharges = 20;
  chemStorage = 75;
  chemRechargeRate = 1;
  chemRechargeSlowdown = 0;
  stingRange = 2;
  changelingID = "Changeling";
  geneticDamage = 0;
  /** Already absorbed by another changeling */
  wasAbsorbed = false;
  isAbsorbing = false;
  isLinking = false;
  geneticPoints = 10;
  purchasedPowers: ChangelingPower[] = [];
  /** The voice Mimic Voice is putting on, if any */
  mimicing = "";
  /** Set by absorbing someone: the evolutions can be refunded once */
  canRespec = false;
  /** Hivemind Communication: can speak in the hivemind */
  changelingSpeak = false;
  chosenSting: ChangelingSting | null = null;

  constructor() {
    super();
    for (const C of allAntags) {
      if (!(C instanceof Changeling) || C === this || !C.owner || C.wasAbsorbed) continue;
      this.competitiveObjectives = true;
      break;
    }
  }

  /** generate_name() */
  private generateName(): void {
    const current = this.owner?.current as (Mob & { gender?: string }) | null;
    const honorific = current?.gender === "female" ? "Ms." : current?.gender === "male" ? "Mr." : "Mx.";
    if (possibleChangelingIds.length) {
      const id = pick(possibleChangelingIds);
      possibleChangelingIds.splice(possibleChangelingIds.indexOf(id), 1);
      this.changelingID = `${honorific} ${id}`;
    } else this.changelingID = `${honorific} ${rand(1, 999)}`;
  }

  /** create_actions(): the Cellular Emporium button */
  private createActions(): void {
    this.owner?.current?.addAction(this.emporiumAction());
  }

  private emporiumAction() {
    return {
      id: CELLULAR_EMPORIUM_ACTION,
      name: "Cellular Emporium",
      icon: "icons/obj/drinks",
      state: "changelingsting",
      bg: "bg_changeling",
      use: (m: Mob) => openCellularEmporium(this, m),
    };
  }

  override onGain(): void {
    this.generateName();
    this.createActions();
    this.resetPowers();
    this.createInitialProfile();
    if (this.giveObjectives) {
      if (this.teamMode) this.forgeTeamObjectives();
      this.forgeObjectives();
    }
    this.removeClownmut();
    super.onGain();
  }

  override onRemoval(): void {
    const C = this.owner?.current;
    if (C instanceof Carbon) {
      const B = getOrganByType(C, "/obj/item/organ/brain") as Brain | null;
      if (B?.decoyOverride) {
        B.organFlags |= ORGAN_VITAL;
        B.decoyOverride = false;
      }
    }
    this.removeChangelingPowers();
    this.owner?.current?.removeAction(CELLULAR_EMPORIUM_ACTION);
    super.onRemoval();
  }

  /** remove_clownmut(): changelings are past clumsiness */
  private removeClownmut(): void {
    const H = this.owner?.current;
    if (!(H instanceof Human) || this.owner?.assignedRole !== "Clown") return;
    H.toChat("You have evolved beyond your clownish nature, allowing you to wield weapons without harming yourself.");
    if (hasDNA(H)) getDNA(H).removeMutation(CLOWN_MUTATION);
  }

  /** reset_properties() */
  private resetProperties(): void {
    this.changelingSpeak = false;
    this.chosenSting = null;
    this.geneticPoints = 10;
    this.stingRange = 2;
    this.chemStorage = 75;
    this.chemRechargeRate = 1;
    this.chemCharges = Math.min(this.chemCharges, this.chemStorage);
    this.chemRechargeSlowdown = 0;
    this.mimicing = "";
  }

  /** remove_changeling_powers() */
  removeChangelingPowers(): void {
    const current = this.owner?.current;
    if (current && isChangelingForm(current)) {
      this.resetProperties();
      for (const p of [...this.purchasedPowers]) {
        this.purchasedPowers.splice(this.purchasedPowers.indexOf(p), 1);
        p.remove(current);
      }
    }
    current?.updateHud();
  }

  /** reset_powers(): everything refunded, then the free powers given back */
  resetPowers(): void {
    if (this.purchasedPowers.length) this.removeChangelingPowers();
    const current = this.owner?.current;
    if (!current) return;
    for (const type of allPowers) {
      const S = new type();
      if (S.dnaCost || this.hasSting(S)) continue;
      this.purchasedPowers.push(S);
      S.onPurchase(current, true);
    }
  }

  /** regain_powers(): the buttons back after the mind moves into a new body */
  regainPowers(): void {
    const current = this.owner?.current;
    if (!current) return;
    current.addAction(this.emporiumAction());
    for (const S of this.purchasedPowers) if (S.needsButton) S.grant(current);
  }

  /** has_sting(): the power is already evolved */
  hasSting(power: ChangelingPower): boolean {
    return this.purchasedPowers.some((other) => other.constructor === power.constructor);
  }

  /** purchase_power(): buys the power with this name from the emporium */
  purchasePower(stingName: string): void {
    const user = this.owner?.current;
    if (!user) return;
    const type = allPowers.find((T) => new T().name === stingName);
    if (!type) {
      user.toChat("This is awkward. Changeling power purchase failed, please report this bug to a coder!");
      return;
    }
    const thepower = new type();
    if (this.absorbedCount < thepower.reqDna) return user.toChat("<span class='warning'>We lack the energy to evolve this ability!</span>");
    if (this.hasSting(thepower)) return user.toChat("<span class='warning'>We have already evolved this ability!</span>");
    if (thepower.dnaCost < 0) return user.toChat("<span class='warning'>We cannot evolve this ability!</span>");
    if (this.geneticPoints < thepower.dnaCost) return user.toChat("<span class='warning'>We have reached our capacity for abilities!</span>");
    // Buying powers in stasis could slip past its checks
    if (user instanceof Living && user.hasTrait(Trait.DeathComa)) return user.toChat("<span class='warning'>We lack the energy to evolve new abilities right now!</span>");
    this.geneticPoints -= thepower.dnaCost;
    this.purchasedPowers.push(thepower);
    thepower.onPurchase(user);
  }

  /** readapt(): refunds every evolution, once per absorption */
  readapt(): boolean {
    const user = this.owner?.current;
    if (!(user instanceof Human)) {
      user?.toChat("<span class='warning'>We can't remove our evolutions in this form!</span>");
      return false;
    }
    if (!this.canRespec) {
      user.toChat("<span class='warning'>You lack the power to readapt your evolutions!</span>");
      return false;
    }
    user.toChat("<span class='notice'>We have removed our evolutions from this form, and are now ready to readapt.</span>");
    this.resetPowers();
    this.canRespec = false;
    return true;
  }

  /** regenerate(): chemicals and genetic damage recover each Life() tick, more slowly while dead */
  regenerate(ticks = 1): void {
    const theLing = this.owner?.current;
    if (!(theLing instanceof Carbon)) return;
    const gain = (this.chemRechargeRate - this.chemRechargeSlowdown) * ticks;
    if (theLing.stat === Stat.Dead) {
      this.chemCharges = Math.min(Math.max(0, this.chemCharges + gain), this.chemStorage * 0.5);
      this.geneticDamage = Math.max(LING_DEAD_GENETICDAMAGE_HEAL_CAP, this.geneticDamage - ticks);
    } else {
      this.chemCharges = Math.min(Math.max(0, this.chemCharges + gain), this.chemStorage);
      this.geneticDamage = Math.max(0, this.geneticDamage - ticks);
    }
  }

  /** get_dna(): the profile with this name */
  getDna(dnaOwner: string): ChangelingProfile | null {
    return this.storedProfiles.find((prof) => prof.name === dnaOwner) ?? null;
  }

  /** has_dna() */
  hasDna(dna: Dna): boolean {
    return this.storedProfiles.some((prof) => sameDna(dna, prof.dna));
  }

  /** can_absorb_dna(): whether the target's DNA can be taken, explaining why not when verbose */
  canAbsorbDna(target: Mob | null, verbose = true): boolean {
    const user = this.owner?.current;
    if (!(user instanceof Carbon)) return false;
    const say = (text: string) => {
      if (verbose) user.toChat(`<span class='warning'>${text}</span>`);
      return false;
    };
    if (this.storedProfiles.length) {
      // Our current DNA being the stalest, it would have to go
      const prof = this.storedProfiles[0];
      if (user instanceof Human && sameDna(prof.dna, dnaOf(user)) && this.storedProfiles.length >= this.dnaMax) return say("We have reached our capacity to store genetic information! We must transform before absorbing more.");
    }
    if (!target) return false;
    const name = escapeHtml(target.name);
    if (target instanceof Human && speciesHasTrait(target.speciesId, DnaBarrier.NoDnaCopy)) return say(`${name} is not compatible with our biology.`);
    if (target instanceof Living && target.hasTrait(Trait.BadDna)) return say(`DNA of ${name} is ruined beyond usability!`);
    if (target instanceof Human && target.husked) return say(`${name}'s body is ruined beyond usability!`);
    // Absorbing monkeys is possible, but lesser form is there for that
    if (!(target instanceof Human)) return say("We could gain no benefit from absorbing a lesser creature.");
    if (this.hasDna(dnaOf(target))) return say("We already have this DNA in storage!");
    if (!hasDNA(target)) return say(`${name} is not compatible with our biology.`);
    return true;
  }

  /** create_profile(): a profile of the human as they are now, worn clothes included */
  createProfile(H: Human, protect = false): ChangelingProfile {
    const prof = new ChangelingProfile(dnaOf(H));
    prof.name = H.realName;
    prof.isProtected = protect;
    prof.underwear = H.underwear;
    prof.undershirt = H.undershirt;
    prof.socks = H.socks;
    for (const slot of DISGUISE_SLOTS) {
      const I = H.slots[slot];
      if (!I) continue;
      const clothing = I instanceof Clothing ? I : null;
      prof.worn.set(slot, { name: I.name, desc: I.desc, icon: I.icon, iconState: I.iconState, color: I.color, itemState: I.itemState, wornIconState: I.wornIconState, mobOverlayIcon: I.mobOverlayIcon, flagsCover: I.flagsCover, itemColor: clothing?.itemColor ?? null });
    }
    return prof;
  }

  /** add_profile() */
  addProfile(prof: ChangelingProfile): void {
    if (this.storedProfiles.length > this.dnaMax && !this.pushOutProfile()) return;
    if (!this.firstProf) this.firstProf = prof;
    this.storedProfiles.push(prof);
    this.absorbedCount++;
  }

  /** add_new_profile() */
  addNewProfile(H: Human, protect = false): ChangelingProfile {
    const prof = this.createProfile(H, protect);
    this.addProfile(prof);
    return prof;
  }

  /** remove_profile() */
  removeProfile(H: Human, force = false): void {
    this.storedProfiles = this.storedProfiles.filter((prof) => prof.name !== H.realName || (prof.isProtected && !force));
  }

  /** get_profile_to_remove(): the oldest unprotected profile */
  private getProfileToRemove(): ChangelingProfile | null {
    return this.storedProfiles.find((prof) => !prof.isProtected) ?? null;
  }

  /** push_out_profile() */
  private pushOutProfile(): boolean {
    const removeprofile = this.getProfileToRemove();
    if (!removeprofile) return false;
    this.storedProfiles.splice(this.storedProfiles.indexOf(removeprofile), 1);
    return true;
  }

  /** create_initial_profile() */
  private createInitialProfile(): void {
    const C = this.owner?.current;
    if (C instanceof Human) this.addNewProfile(C);
  }

  /** Brains optional: the brain is a decoy that doesn't kill the changeling when it goes */
  override applyInnateEffects(mobOverride: Mob | null = null): void {
    const C = mobOverride ?? this.owner?.current;
    const B = C instanceof Carbon ? (getOrganByType(C, "/obj/item/organ/brain") as Brain | null) : null;
    if (B) {
      B.organFlags &= ~ORGAN_VITAL;
      B.decoyOverride = true;
    }
    // update_changeling_icons_added(): the hidden HUD, on the mind's body
    joinAntagHud(AntagHudKind.Changeling, this.owner?.current ?? null, "changeling");
  }

  override removeInnateEffects(): void {
    leaveAntagHud(AntagHudKind.Changeling, this.owner?.current ?? null);
  }

  override greet(): void {
    const current = this.owner?.current;
    if (!current) return;
    if (this.youAreGreet) current.toChat(`<span class='boldannounce'>You are ${escapeHtml(this.changelingID)}, a changeling! You have absorbed and taken the form of a human.</span>`);
    current.toChat("<span class='boldannounce'>Use say \":g message\" to communicate with your fellow changelings.</span>");
    current.toChat("<b>You must complete the following tasks:</b>");
    if (this.greetSound) current.client?.sendSound({ file: this.greetSound, volume: 100 });
    this.owner?.announceObjectives();
  }

  override farewell(): void {
    this.owner?.current?.toChat("<span class='userdanger'>You grow weak and lose your powers! You are no longer a changeling and are stuck in your current form!</span>");
  }

  /** forge_team_objectives() */
  private forgeTeamObjectives(): void {
    const type = changelingRound.teamObjectiveType;
    if (!type) return;
    const teamObjective = new type(this.owner);
    if (teamObjective.prepare()) this.objectives.push(teamObjective);
  }

  /**
   * forge_objectives(): absorbing, maybe theft, a target, and escaping. There's no escaping alone: changelings
   * aren't suited for it
   */
  private forgeObjectives(): void {
    // A team objective may rule out escaping
    let escapeObjectivePossible = !this.objectives.some((O) => O instanceof ChangelingTeamObjective && !O.escapeObjectiveCompatible);
    switch (this.competitiveObjectives ? (this.teamMode ? rand(1, 2) : rand(1, 3)) : 1) {
      case 1: {
        const absorb = new AbsorbObjective(this.owner);
        absorb.genAmountGoal(6, 8);
        this.objectives.push(absorb);
        break;
      }
      case 2:
        this.objectives.push(new AbsorbMostObjective(this.owner));
        break;
      case 3:
        // Only outside a team: kill the other changelings
        this.objectives.push(new AbsorbChangelingObjective(this.owner));
        break;
    }
    if (prob(60)) {
      if (prob(85)) {
        const steal = new StealObjective(this.owner);
        steal.findTarget();
        this.objectives.push(steal);
      } else {
        const download = new DownloadObjective(this.owner);
        download.genAmountGoal();
        this.objectives.push(download);
      }
    }
    // A team doesn't target its own
    const pickTarget = (O: Objective) => (this.teamMode ? O.findTargetByRole(SpecialRole.Changeling, true, true) : O.findTarget());
    if (activeAIs().length && prob(100 / Math.max(1, joinedPlayerCount()))) {
      const destroy = new DestroyObjective(this.owner);
      destroy.findTarget();
      this.objectives.push(destroy);
    } else if (prob(70)) {
      const kill = new AssassinateObjective(this.owner);
      pickTarget(kill);
      this.objectives.push(kill);
    } else {
      const maroon = new MaroonObjective(this.owner);
      pickTarget(maroon);
      this.objectives.push(maroon);
      if (escapeObjectivePossible && !this.objectives.some((O) => O instanceof EscapeObjective)) {
        const identityTheft = new EscapeWithIdentityObjective(this.owner);
        identityTheft.target = maroon.target;
        identityTheft.updateExplanationText();
        this.objectives.push(identityTheft);
        escapeObjectivePossible = false;
      }
    }
    if (escapeObjectivePossible && !this.objectives.some((O) => O instanceof EscapeObjective)) {
      if (prob(50)) this.objectives.push(new EscapeObjective(this.owner));
      else {
        const identityTheft = new EscapeWithIdentityObjective(this.owner);
        pickTarget(identityTheft);
        this.objectives.push(identityTheft);
      }
    }
  }

  override adminAdd(newOwner: Mind, admin: Mob): void {
    super.adminAdd(newOwner, admin);
    newOwner.current?.toChat(`<span class='boldannounce'>Our powers have awoken. A flash of memory returns to us...we are ${escapeHtml(this.changelingID)}, a changeling!</span>`);
  }

  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    const commands = super.getAdminCommands();
    if (this.firstProf && this.owner?.current?.realName !== this.firstProf.name) commands.set("Transform to initial appearance.", (admin) => this.adminRestoreAppearance(admin));
    return commands;
  }

  /** admin_restore_appearance() */
  private adminRestoreAppearance(admin: Mob): void {
    const C = this.owner?.current;
    if (!this.storedProfiles.length || !this.firstProf || !(C instanceof Human)) {
      admin.toChat("<span class='danger'>Resetting DNA failed!</span>");
      return;
    }
    applyDna(C, this.firstProf.dna, true);
    C.realName = this.firstProf.name;
    domutcheck(C);
  }

  /** select_dna(): asks which stored identity to use; shedding the flesh disguise is one of the answers */
  async selectDna(prompt: string, title: string): Promise<ChangelingProfile | null> {
    const user = this.owner?.current;
    if (!(user instanceof Carbon)) return null;
    const names = [DROP_FLESH_DISGUISE, ...this.storedProfiles.map((prof) => prof.name)];
    const chosenName = await prompts.choose(user, `${title}: ${prompt}`, names);
    if (!chosenName) return null;
    if (chosenName === DROP_FLESH_DISGUISE && user instanceof Human) {
      for (const slot of DISGUISE_SLOTS) {
        const worn = user.slots[slot];
        if (isFleshDisguise(worn)) worn.qdel();
      }
    }
    return this.getDna(chosenName);
  }

  override roundendReport(): string {
    const parts = [printPlayer(this.owner)];
    let changelingwin = !!this.owner?.current;
    parts.push(`<b>Changeling ID:</b> ${escapeHtml(this.changelingID)}.`);
    parts.push(`<b>Genomes Extracted:</b> ${this.absorbedCount}`);
    parts.push(" ");
    this.objectives.forEach((objective, i) => {
      if (objective.checkCompletion()) parts.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(objective.explanationText)} <span class='greentext'>Success!</span>`);
      else {
        parts.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(objective.explanationText)} <span class='redtext'>Fail.</span>`);
        changelingwin = false;
      }
    });
    parts.push(changelingwin ? "<span class='greentext'>The changeling was successful!</span>" : "<span class='redtext'>The changeling has failed.</span>");
    return parts.join("<br>");
  }

  override antagPanelData(): string {
    return `(${escapeHtml(this.changelingID)})`;
  }
}

/** /datum/antagonist/changeling/xenobio: a changeling hatched from a headslug egg with no ling to return to */
export class XenobioChangeling extends Changeling {
  override type = "/datum/antagonist/changeling/xenobio";
  override name = "Xenobio Changeling";

  override antagListingName(): string {
    return `${this.baseListingName()}(Xenobio)`;
  }
  protected override giveObjectives = false;
  protected override youAreGreet = false;
  override showInRoundend = false;

  override antagPanelData(): string {
    return `${super.antagPanelData()}(Xenobio)`;
  }
}

/** Only humans and monkeys can use or lose changeling powers */
export function isChangelingForm(m: Mob): boolean {
  return m instanceof Human || m.isType("/mob/living/carbon/monkey");
}

/** The species traits that keep a changeling from copying or forcing a body's DNA */
export enum DnaBarrier {
  NoDnaCopy = "NO_DNA_COPY",
  NoTransformationSting = "NOTRANSSTING",
}

/** NO_DNA_COPY and NOTRANSSTING in the species' traits */
export function speciesHasTrait(speciesId: string, barrier: DnaBarrier): boolean {
  const path = speciesPath(speciesId);
  const traits = path ? resolvedVars(path).speciesTraits : null;
  return Array.isArray(traits) && traits.includes(define<number>(barrier));
}

/** The changeling datum of the mob's mind */
export function lingOf(m: Mob | null | undefined): Changeling | null {
  return m?.mind?.hasAntagDatum(Changeling) ?? null;
}

/** Gives the human a changeling datum */
export function makeChangeling(h: Human): Changeling | null {
  return mindOf(h).addAntagDatum(new Changeling());
}

// ---- transforming ----

/** changeling_transform(): the body, DNA and clothes of the profile, flesh grown where they're missing */
export function changelingTransform(user: Human, chosenProf: ChangelingProfile): void {
  user.realName = chosenProf.name;
  user.underwear = chosenProf.underwear;
  user.undershirt = chosenProf.undershirt;
  user.socks = chosenProf.socks;
  applyDna(user, chosenProf.dna, true);
  domutcheck(user);
  for (const slot of DISGUISE_SLOTS) {
    const fleshType = FLESH_DISGUISE_TYPES[slot]!;
    const worn = user.slots[slot];
    const look = chosenProf.worn.get(slot);
    // Flesh the new identity has no use for goes
    if (isFleshDisguise(worn) && !look) {
      worn.qdel();
      continue;
    }
    // Real clothing stays as it is
    if ((worn && !isFleshDisguise(worn)) || !look) continue;
    let C: Item | null | undefined = worn;
    if (!C) {
      C = world.spawn<Item>(fleshType, user.getTurf());
      if (!user.equipToSlot(C, slot, true)) {
        C.qdel();
        continue;
      }
    }
    C.name = look.name;
    C.desc = look.desc;
    C.icon = look.icon;
    C.iconState = look.iconState;
    C.color = look.color;
    C.itemState = look.itemState;
    C.wornIconState = look.wornIconState;
    C.mobOverlayIcon = look.mobOverlayIcon;
    C.flagsCover = look.flagsCover;
    if (C instanceof Clothing) C.itemColor = look.itemColor;
  }
  user.updateName();
  user.updateIcon();
}

/** /obj/item/changeling and the flesh clothing: grown to look like what an identity wore, and reabsorbed with a touch */
interface FleshDisguise {
  readonly fleshDisguise: true;
}

function isFleshDisguise(thing: unknown): thing is Item & FleshDisguise {
  return thing instanceof Item && (thing as Partial<FleshDisguise>).fleshDisguise === true;
}

/** The flesh reabsorbed by its changeling on a touch (attack_hand() on a worn flesh item) */
function reabsorbFlesh(item: Item, user: Mob): boolean {
  if (item.loc !== user || !lingOf(user)) return false;
  user.toChat(`<span class='notice'>You reabsorb ${escapeHtml(item.name)} into your body.</span>`);
  item.qdel();
  return true;
}

/** /obj/item/clothing/(slot)/changeling */
class FleshClothing extends Clothing implements FleshDisguise {
  readonly fleshDisguise = true;
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override attackHandWorn(user: Mob): boolean {
    return reabsorbFlesh(this, user) || super.attackHandWorn(user);
  }
}

/** /obj/item/changeling: flesh in the slots clothing doesn't go in */
class FleshItem extends Item implements FleshDisguise {
  override type = "/obj/item/changeling";
  readonly fleshDisguise = true;
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override attackHandWorn(user: Mob): boolean {
    return reabsorbFlesh(this, user) || super.attackHandWorn(user);
  }
}
for (const path of Object.values(FLESH_DISGUISE_TYPES)) registerType(path!, path === "/obj/item/changeling" ? FleshItem : FleshClothing);

// ---- the cellular emporium ----

const CELLULAR_EMPORIUM_ACTION = "cellular_emporium";
const CELLULAR_EMPORIUM_WINDOW = "cellular_emporium";

/** /datum/cellular_emporium/ui_data() */
function emporiumData(changeling: Changeling) {
  const abilities = allPowers
    .map((type) => new type())
    .filter((ability) => ability.dnaCost > 0)
    .map((ability) => ({
      name: ability.name,
      desc: ability.desc,
      helptext: ability.helptext,
      owned: changeling.hasSting(ability),
      dna_cost: ability.dnaCost,
      can_purchase: ability.reqAbsorbs <= changeling.trueAbsorbs && ability.reqDna <= changeling.absorbedCount && ability.dnaCost <= changeling.geneticPoints,
    }));
  return { can_readapt: changeling.canRespec, genetic_points_remaining: changeling.geneticPoints, absorbed_dna_count: changeling.absorbedCount, abilities };
}

/** /datum/cellular_emporium/ui_interact() */
function openCellularEmporium(changeling: Changeling, user: Mob): void {
  user.client?.openWindow({ id: CELLULAR_EMPORIUM_WINDOW, kind: CELLULAR_EMPORIUM_WINDOW, title: "cellular emporium", width: 900, height: 480, data: emporiumData(changeling) });
}

/** Actions the cellular emporium window sends */
enum EmporiumAction {
  Readapt = "readapt",
  Evolve = "evolve",
}

registerUI(CELLULAR_EMPORIUM_WINDOW, (p, action, params) => {
  const user = p.mob;
  const changeling = lingOf(user);
  if (!user || !changeling) return;
  switch (action) {
    case EmporiumAction.Readapt:
      if (changeling.canRespec) changeling.readapt();
      break;
    case EmporiumAction.Evolve:
      changeling.purchasePower(String(params.name ?? ""));
      break;
  }
  openCellularEmporium(changeling, user);
});

// ---- the hud: the chemical counter and the prepared sting ----

const LING_STING_DISPLAY = "ling_sting_display";
Living.screenObjProviders.push({
  objects(m) {
    const changeling = lingOf(m);
    if (!changeling || !(m instanceof Carbon)) return [];
    const objects: ScreenObj[] = [{ id: "ling_chems", icon: "icons/mob/screen_gen", state: "power_display", loc: "WEST,CENTER-1:15", name: "chemical storage", text: String(Math.round(changeling.chemCharges)), textColor: "#dd66dd" }];
    const sting = changeling.chosenSting;
    if (sting) objects.push({ id: LING_STING_DISPLAY, icon: sting.icon, state: sting.buttonIconState, loc: "WEST:6,CENTER-3:11", name: "current sting", clickable: true });
    return objects;
  },
  click(m, id) {
    if (id !== LING_STING_DISPLAY) return false;
    lingOf(m)?.chosenSting?.unsetSting(m);
    return true;
  },
});

/** handle_changeling(): chemicals each Life() tick */
Carbon.handleChangelingHook = (C, seconds) => {
  const changeling = lingOf(C);
  if (!changeling) return;
  changeling.regenerate(seconds / 2);
  C.updateHud();
};

// ---- stinging: middle or alt click with a sting prepared ----

/** carbon/MiddleClickOn() and carbon/AltClickOn() */
function stingClick(user: Mob, target: Mob, result: { handled: boolean }): void {
  if (user.stat !== Stat.Conscious || !(user instanceof Carbon) || !(target instanceof Carbon) || target === user) return;
  const changeling = lingOf(user);
  if (!changeling?.chosenSting) return;
  result.handled = true;
  void changeling.chosenSting.tryToSting(user, target);
  user.changeNextMove(5);
}
world.events.on("middleClick", stingClick);
world.events.on("carbonAltClick", stingClick);

// ---- the hivemind ----

/** lingcheck(): how the mob takes part in the changeling hivemind */
export enum LingHive {
  None,
  /** A changeling that hasn't evolved Hivemind Communication */
  Outsider,
  Ling,
  /** Linked in by a changeling's Hivemind Link */
  Link,
}

export function lingcheck(m: Mob): LingHive {
  const changeling = lingOf(m);
  if (changeling) return changeling.changelingSpeak ? LingHive.Ling : LingHive.Outsider;
  if (m.mind?.linglink) return LingHive.Link;
  return LingHive.None;
}

/** /datum/saymode/changeling/handle_message() */
export function hivemindSay(user: Mob, message: string): void {
  const hive = lingcheck(user);
  if (hive === LingHive.None) return;
  if (hive === LingHive.Outsider) {
    user.toChat("<span class='changeling'>Our senses have not evolved enough to be able to communicate this way...</span>");
    return;
  }
  if (hive === LingHive.Ling && user instanceof Living && user.hasTrait(Trait.ChangelingHivemindMute)) {
    user.toChat("<span class='warning'>The poison in the air hinders our ability to interact with the hivemind.</span>");
    return;
  }
  const speaker = hive === LingHive.Ling ? lingOf(user)!.changelingID : user.mind?.name ?? user.name;
  const msg = `<span class='changeling'><b>${escapeHtml(speaker)}:</b> ${escapeHtml(message)}</span>`;
  if (hive === LingHive.Ling) log(LogCategory.Say, `changeling ${speaker} ${user.ckey}: ${message}`);
  const outsiderSense = hive === LingHive.Ling ? "We can faintly sense another of our kind trying to communicate through the hivemind..." : "We can faintly sense an outsider trying to communicate through the hivemind...";
  for (const p of world.players) {
    const M = p.mob;
    if (!M) continue;
    if (M.isType("/mob/dead") || M.stat === Stat.Dead) {
      M.toChat(`${followLink(user)} ${msg}`, ChatType.Deadchat);
      continue;
    }
    switch (lingcheck(M)) {
      case LingHive.Link:
        M.toChat(msg, ChatType.Say);
        break;
      case LingHive.Ling:
        if (!(M instanceof Living && M.hasTrait(Trait.ChangelingHivemindMute))) M.toChat(msg, ChatType.Say);
        break;
      case LingHive.Outsider:
        if (prob(40)) M.toChat(`<span class='changeling'>${outsiderSense}</span>`);
        break;
      case LingHive.None:
        break;
    }
  }
}

world.events.on("hivemindSay", (m: Mob, text: string, result: { handled: boolean }, channel?: string) => {
  if (channel && channel !== "changeling") return;
  if (lingcheck(m) === LingHive.None) return;
  hivemindSay(m, text);
  result.handled = true;
});

/** /datum/reagent/bz_metabolites: cut off from the hivemind, and the chemicals drain away */
class BzMetabolitesReagent extends Reagent {
  override type = "/datum/reagent/bz_metabolites";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add(Trait.ChangelingHivemindMute, this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    super.onMobEndMetabolize(L);
    L.traits.delete(Trait.ChangelingHivemindMute, this.type);
  }

  override onMobLife(L: Carbon): void {
    const changeling = lingOf(L);
    if (changeling) {
      changeling.chemCharges = Math.max(changeling.chemCharges - 2, 0);
    }
    super.onMobLife(L);
  }
}
registerReagent(BzMetabolitesReagent);

// ---- objectives ----

/** /datum/objective/absorb: extract a number of genomes */
export class AbsorbObjective extends Objective {
  override name = "absorb";

  override async adminEdit(admin: Mob): Promise<void> {
    const count = await prompts.num(admin, "absorb", "How many people to absorb?");
    if (count) this.targetAmount = count;
    this.updateExplanationText();
  }

  /** gen_amount_goal(): never more than the people there are to absorb */
  genAmountGoal(lowbound = 4, highbound = 6): number {
    this.targetAmount = rand(lowbound, highbound);
    const owners = this.getOwners();
    // Counting yourself: an automatic win when nobody else is around
    let possible = 1;
    if (roundSettingUp()) {
      for (const P of world.players) if (P.connected && P.inLobby && P.ready && !(P.mind && owners.includes(P.mind))) possible++;
    } else if (roundInProgress()) {
      for (const P of world.players) {
        const H = P.mob;
        if (H instanceof Human && H.mind && !H.mind.hasAntagDatum(Changeling) && !owners.includes(H.mind)) possible++;
      }
    }
    this.targetAmount = Math.min(this.targetAmount, possible);
    this.updateExplanationText();
    return this.targetAmount;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = `Extract ${this.targetAmount} compatible genome${this.targetAmount === 1 ? "" : "s"}.`;
  }

  override checkCompletion(): boolean {
    let absorbed = 0;
    for (const M of this.getOwners()) absorbed += M.hasAntagDatum(Changeling)?.absorbedCount ?? 0;
    return absorbed >= this.targetAmount;
  }
}

/** /datum/objective/absorb_most */
class AbsorbMostObjective extends Objective {
  override name = "absorb most";
  override explanationText = "Extract more compatible genomes than any other Changeling.";

  override checkCompletion(): boolean {
    let absorbed = 0;
    for (const M of this.getOwners()) absorbed += M.hasAntagDatum(Changeling)?.absorbedCount ?? 0;
    for (const other of allAntags) {
      if (!(other instanceof Changeling) || !other.owner || other.owner === this.owner || other.absorbedCount < absorbed) continue;
      return false;
    }
    return true;
  }
}

/** /datum/objective/absorb_changeling: more genetic points than a changeling starts with shows one was absorbed */
class AbsorbChangelingObjective extends Objective {
  override name = "absorb changeling";
  override explanationText = "Absorb another Changeling.";

  override checkCompletion(): boolean {
    for (const M of this.getOwners()) {
      const changeling = M.hasAntagDatum(Changeling);
      if (!changeling) continue;
      let totalGeneticPoints = changeling.geneticPoints;
      for (const p of changeling.purchasedPowers) totalGeneticPoints += p.dnaCost;
      if (totalGeneticPoints > new Changeling().geneticPoints) return true;
    }
    return false;
  }
}

/** Minds holding a changeling datum (get_antag_minds(/datum/antagonist/changeling, TRUE)) */
function changelingMinds(): Mind[] {
  return allAntags.filter((A): A is Changeling => A instanceof Changeling).map((A) => A.owner).filter((M): M is Mind => !!M);
}

/** The heads of the departments a job answers to (get_department_heads()) */
function departmentHeads(title: string | null): readonly string[] {
  return title ? JOBS.get(title)?.departmentHead ?? [] : [];
}

/** /datum/objective/changeling_team_objective: shared by every changeling of a changeling round */
abstract class ChangelingTeamObjective extends Objective {
  // Suicide is not teamwork!
  override martyrCompatible = false;
  override explanationText = "Changeling Friendship!";
  /** The fewest changelings that can take this objective on */
  static readonly minLings: number = 3;
  readonly escapeObjectiveCompatible: boolean = false;

  /** prepare(): false when the objective can't be set up, and should be dropped */
  abstract prepare(): boolean;
}

/** The department heads impersonate_department picks from, with the department each one leads */
const IMPERSONATED_DEPARTMENTS: Readonly<Record<string, string>> = {
  "Head of Security": "security",
  "Research Director": "science",
  "Chief Engineer": "engineering",
  "Chief Medical Officer": "medical",
};

/**
 * /datum/objective/changeling_team_objective/impersonate_department: as many members of one department as there
 * are changelings must be killed, and replaced by changelings wearing their faces on the escape shuttle
 */
class ImpersonateDepartmentObjective extends ChangelingTeamObjective {
  override explanationText = "Ensure X department are killed, impersonated, and replaced by Changelings";
  /** Picks the heads of staff instead of one department */
  protected readonly commandStaffOnly: boolean = false;
  private departmentMinds: Mind[] = [];
  private departmentRealNames: string[] = [];
  private departmentString = "";

  override prepare(): boolean {
    const result = this.commandStaffOnly ? this.getHeads() : this.getDepartmentStaff();
    if (!result) return false;
    this.updateExplanationText();
    return true;
  }

  private getDepartmentStaff(): boolean {
    this.departmentMinds = [];
    this.departmentRealNames = [];
    const departmentHead = pick(Object.keys(IMPERSONATED_DEPARTMENTS));
    this.departmentString = IMPERSONATED_DEPARTMENTS[departmentHead];
    const changelings = changelingMinds();
    let lingCount = changelings.length;
    for (const M of minds) {
      if (changelings.includes(M)) continue;
      if (!departmentHeads(M.assignedRole).includes(departmentHead)) continue;
      if (!lingCount) break;
      lingCount--;
      this.departmentMinds.push(M);
      this.departmentRealNames.push(M.current instanceof Human ? M.current.realName : M.name ?? "");
    }
    if (this.departmentMinds.length) return true;
    log(LogCategory.Game, `${this.constructor.name} has failed to find department staff, and has removed itself. the round will continue normally`);
    return false;
  }

  /** Between minLings and every command position, but never more heads than there are changelings to fill them */
  private getHeads(): boolean {
    this.departmentMinds = [];
    this.departmentRealNames = [];
    const changelings = changelingMinds();
    let neededHeads = Math.min(changelings.length, rand(ChangelingTeamObjective.minLings, COMMAND_POSITIONS.length));
    for (const head of getLivingHeads()) {
      // Looking at you, HoP
      if (changelings.includes(head)) continue;
      if (!neededHeads) break;
      this.departmentMinds.push(head);
      this.departmentRealNames.push(head.current instanceof Human ? head.current.realName : head.name ?? "");
      neededHeads--;
    }
    if (this.departmentMinds.length) return true;
    log(LogCategory.Game, `${this.constructor.name} has failed to find department heads, and has removed itself. the round will continue normally`);
    return false;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    if (!this.departmentRealNames.length || !this.departmentMinds.length) {
      // Something went wrong: give them a win
      this.explanationText = "Free Objective";
      return;
    }
    const people = this.departmentMinds.map((M) => `${M.name} the ${M.assignedRole}`).join(", ");
    this.explanationText = this.commandStaffOnly
      ? `Ensure changelings impersonate and escape as the following heads of staff: ${people}, while the real heads are dead. This is a team objective.`
      : `Ensure changelings impersonate and escape as the following members of the ${this.departmentString} department: ${people}, while the real members are dead. This is a team objective.`;
  }

  override checkCompletion(): boolean {
    // Something went wrong: give them a win
    if (!this.departmentRealNames.length || !this.departmentMinds.length) return true;
    // Any of the real staff who made it to Central Command alive fails it
    for (const M of this.departmentMinds) {
      if (M.hasAntagDatum(Changeling)) continue;
      if (M.current && M.current.stat !== Stat.Dead && onCentCom(M.current)) return false;
    }
    // Each living changeling at Central Command wearing one of their faces accounts for one of them
    const checkNames = [...this.departmentRealNames];
    let success = 0;
    for (const changeling of changelingMinds()) {
      if (success >= this.departmentMinds.length) return true;
      const H = changeling.current;
      if (!(H instanceof Human) || H.stat === Stat.Dead || !onCentCom(H)) continue;
      const i = checkNames.indexOf(H.realName);
      if (i < 0) continue;
      checkNames.splice(i, 1);
      success++;
    }
    return success >= this.departmentMinds.length;
  }
}

/** /datum/objective/changeling_team_objective/impersonate_department/impersonate_heads */
class ImpersonateHeadsObjective extends ImpersonateDepartmentObjective {
  override explanationText = "Have X or more heads of staff escape on the shuttle disguised as heads, while the real heads are dead";
  protected override readonly commandStaffOnly = true;
}

type ChangelingTeamObjectiveType = (new (owner: Mind | null) => ChangelingTeamObjective) & { readonly minLings: number };

/** subtypesof(/datum/objective/changeling_team_objective) */
export const CHANGELING_TEAM_OBJECTIVES: readonly ChangelingTeamObjectiveType[] = [ImpersonateDepartmentObjective, ImpersonateHeadsObjective];

/** GLOB.changeling_team_objective_type: when set, every changeling is handed this objective */
export const changelingRound = { teamObjectiveType: null as ChangelingTeamObjectiveType | null };

/** Drain(): an absorbed body is husked, its DNA ruined and its blood gone */
export function drainBody(target: Human): void {
  target.husked = true;
  target.traits.add(Trait.BadDna, CHANGELING_DRAIN);
  target.bloodVolume = 0;
  target.updateIcon();
}

// mind_transfer: a changeling's mind resists the swap
mindswapResistantRoles.push(Changeling);
registerAntag(Changeling, XenobioChangeling);
