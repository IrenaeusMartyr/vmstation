// Devils. Ported from modules/antagonists/devil (devil.dm, devil_helpers.dm, true_devil, imp, sintouched),
// game/gamemodes/devil (both modes and the objectives), modules/spells/spell_types/devil.dm and devil_boons.dm,
// modules/paperwork/contract.dm (the infernal contracts), modules/library/lib_codex_gigas.dm and events/devil.dm.
// A devil buys souls with contracts; each soul makes it stronger (a blood lizard at 3, a true devil at 7, an arch
// devil at 12 if it may ascend), it rises again when killed unless the crew completes its banishment, and its
// true name in the Codex Gigas tells the crew what it fears.
import { ionStorm, ADD_LAW_ONLY, ION_SILENT } from "../events/ion_storm";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, Mob, Stat } from "../../engine/mob";
import type { HudPacket } from "@vmstation/shared";
import { Item, ABSTRACT, SuicideDamage } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Living } from "../mobs/living";
import { Carbon, Human, randomizeHuman } from "../mobs/human";
import { messageAdmins } from "../announce";
import { setSoul } from "../spells/wizard_spells2";
import { Observer, notifyGhosts } from "../mobs/observer";
import { MobSpawn } from "../mob_spawn";
import { fullyReplaceCharacterName } from "../mobs/naming";
import { IdCard } from "../items/items";
import { HostileAnimal } from "../mobs/simple";
import { Paper } from "../items/paperwork";
import { AntagDatum, allAntags, registerAntag, printPlayer, printObjectives } from "./antag";
import { Silicon } from "../mobs/silicon";
import { keyName } from "../investigate";
import { prompts } from "../input";
import { createInternalOrgans } from "../medical/organs";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { GenericObjective, Objective } from "./objective";
import { Spell, TargetedSpell, registerSpell, createSpell, mindAddSpell, mindRemoveSpell, spellsOf, TARGET_RANDOM } from "../spells/spell";
import { ConjureItem, FireballSpell, SpellPacketSpell } from "../spells/wizard_spells";
import { SmokeSpread } from "../effects/smoke";
import { antiMagicCheck } from "../combat/anti_magic";
import { registerEvent } from "../events/events";
import { registerUI } from "../ui";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { landmarks, equipOutfit, latejoinSpawnPoint } from "../jobs";
import { getDNA } from "../genetics/dna";
import { allStationAccess } from "../access";
import { SSshuttle } from "../shuttle/emergency";
import { log, LogCategory } from "../../log";
import { pick, pickNTake, prob, pTheir, pTheyre, rand, shuffle } from "../util";
import { mindOf, type Mind } from "../mind";

const SLAUGHTER_PHASE = "/obj/effect/dummy/phased_mob/slaughter";
const e = escapeHtml;

// ---- the rules each devil is bound by (GLOB.lawlorify) ----
const LORE: Record<string, string> = {
  food: "This devil seems to always offer its victims food before slaughtering them.",
  fiddle: "This devil will never turn down a musical challenge.",
  danceoff: "This devil will never turn down a dance off.",
  greet: "This devil seems to only be able to converse with people it knows the name of.",
  presenceknown: "This devil seems to be unable to attack from stealth.",
  sayname: "He will always chant his name upon killing someone.",
  announcekill: "This devil always loudly announces his kills for the world to hear.",
  answertoname: "This devil always responds to his truename.",
  silver: "Silver seems to gravely injure this devil.",
  salt: "Throwing salt at this devil will hinder his ability to use infernal powers temporarily.",
  light: "Bright flashes will disorient the devil, likely causing him to flee.",
  iron: "Cold iron will slowly injure him, until he can purge it from his system.",
  whiteclothes: "Wearing clean white clothing will help ward off this devil.",
  harvest: "Presenting the labors of a harvest will disrupt the devil.",
  toolbox: "That which holds the means of creation also holds the means of the devil's undoing.",
  hurtwoman: "This devil seems to prefer hunting men.",
  chapel: "This devil avoids holy ground.",
  hurtpriest: "The annointed clergy appear to be immune to his powers.",
  avoidwater: "The devil seems to have some sort of aversion to water, though it does not appear to harm him.",
  strikeunconscious: "This devil only shows interest in those who are awake.",
  hurtlizard: "This devil will not strike a lizardman first.",
  hurtanimal: "This devil avoids hurting animals.",
  water: "To banish the devil, you must infuse its body with holy water.",
  coffin: "This devil will return to life if its remains are not placed within a coffin.",
  formaldehyde: "To banish the devil, you must inject its lifeless body with embalming fluid.",
  runes: "This devil will resurrect after death, unless its remains are within a rune.",
  candles: "A large number of nearby lit candles will prevent it from resurrecting.",
  destruction: "Its corpse must be utterly destroyed to prevent resurrection.",
  funeral: "If clad in funeral garments, this devil will be unable to resurrect.  Should the clothes not fit, lay them gently on top of the devil's corpse.",
};
const LAW: Record<string, string> = {
  food: "When not acting in self defense, you must always offer your victim food before harming them.",
  fiddle: "When not in immediate danger, if you are challenged to a musical duel, you must accept it.  You are not obligated to duel the same person twice.",
  danceoff: "When not in immediate danger, if you are challenged to a dance off, you must accept it. You are not obligated to face off with the same person twice.",
  greet: "You must always greet other people by their last name before talking with them.",
  presenceknown: "You must always make your presence known before attacking.",
  sayname: "You must always say your true name after you kill someone.",
  announcekill: "Upon killing someone, you must make your deed known to all within earshot, over comms if reasonably possible.",
  answertoname: "If you are not under attack, you must always respond to your true name.",
  hurtwoman: "You must never harm a female outside of self defense.",
  chapel: "You must never attempt to enter the chapel.",
  hurtpriest: "You must never attack a priest.",
  avoidwater: "You must never willingly touch a wet surface.",
  strikeunconscious: "You must never strike an unconscious person.",
  hurtlizard: "You must never harm a lizardman outside of self defense.",
  hurtanimal: "You must never harm a non-sentient creature or robot outside of self defense.",
  silver: "Silver, in all of its forms shall be your downfall.",
  salt: "Salt will disrupt your magical abilities.",
  light: "Blinding lights will prevent you from using offensive powers for a time.",
  iron: "Cold wrought iron shall act as poison to you.",
  whiteclothes: "Those clad in pristine white garments will strike you true.",
  harvest: "The fruits of the harvest shall be your downfall.",
  toolbox: "Toolboxes are bad news for you, for some reason.",
  water: "If your corpse is filled with holy water, you will be unable to resurrect.",
  coffin: "If your corpse is in a coffin, you will be unable to resurrect.",
  formaldehyde: "If your corpse is embalmed, you will be unable to resurrect.",
  runes: "If your corpse is placed within a rune, you will be unable to resurrect.",
  candles: "If your corpse is near lit candles, you will be unable to resurrect.",
  destruction: "If your corpse is destroyed, you will be unable to resurrect.",
  funeral: "If your corpse is clad in funeral garments, you will be unable to resurrect.",
};
const OBLIGATIONS = ["food", "fiddle", "danceoff", "greet", "presenceknown", "sayname", "announcekill", "answertoname"];
const BANS = ["hurtwoman", "chapel", "hurtpriest", "avoidwater", "strikeunconscious", "hurtlizard", "hurtanimal"];
const BANES = ["salt", "light", "iron", "whiteclothes", "silver", "harvest", "toolbox"];
const BANISHES = ["water", "coffin", "formaldehyde", "runes", "candles", "destruction", "funeral"];
export const DEVIL_PRE_TITLE = ["Dark ", "Hellish ", "Fallen ", "Fiery ", "Sinful ", "Blood ", "Fluffy "];
export const DEVIL_TITLE = ["Lord ", "Prelate ", "Count ", "Viscount ", "Vizier ", "Elder ", "Adept "];
export const DEVIL_SYLLABLE = ["hal", "ve", "odr", "neit", "ci", "quon", "mya", "folth", "wren", "geyr", "hil", "niet", "twou", "phi", "coa"];
export const DEVIL_SUFFIX = [" the Red", " the Soulless", " the Master", ", the Lord of all things", ", Jr."];
export function randomDevilName() {
  let name = "";
  if (prob(65)) {
    if (prob(35)) name = pick(DEVIL_PRE_TITLE);
    name += pick(DEVIL_TITLE);
  }
  let p = 100;
  name += pick(DEVIL_SYLLABLE);
  while (prob(p)) {
    name += pick(DEVIL_SYLLABLE);
    p -= 20;
  }
  if (prob(40)) name += pick(DEVIL_SUFFIX);
  return name;
}

const BLOOD_THRESHOLD = 3;
const TRUE_THRESHOLD = 7;
const ARCH_THRESHOLD = 12;
const LOSS_PER_DEATH = 2;
const DEVIL_RESURRECT_TIME = 600;
const NUTRITION_LEVEL_FULL = 550;
enum Form { Basic, BloodLizard, True, Arch }

/** The codex's knowledge: real devils and the made-up ones the codex invents for wrong names (GLOB.allDevils) */
interface DevilInfo { truename: string; ban: string; bane: string; obligation: string; banish: string; ascendable: boolean }
const allDevils = new Map<string, DevilInfo>();
export function devilInfo(name: string): DevilInfo {
  const key = name.toLowerCase();
  let d = allDevils.get(key);
  if (!d) allDevils.set(key, (d = fakeDevil(name)));
  return d;
}
/** /datum/fakeDevil: a made-up devil, with a random name unless given one */
export function fakeDevil(name = randomDevilName()): DevilInfo {
  return { truename: name, bane: pick(BANES), obligation: pick(OBLIGATIONS), ban: pick(BANS), banish: pick(BANISHES), ascendable: prob(25) };
}
/** GLOB.lawlorify[LORE]: what the books say about a ban, bane, obligation or banishment */
export function devilLore(key: string): string {
  return LORE[key];
}

// ---- souls: who owns whose (mind.soulOwner, hellbound, damnation_type) ----
const soulOwners = new Map<string, Devil>();
const damnation = new Map<string, string>();
const hellbound = new Set<string>();
export const isHellbound = (m: Mob) => !!m.ckey && hellbound.has(m.ckey);
/** hellbound = TRUE: never to be revived */
export function markHellbound(m: Mob) {
  if (m.ckey) hellbound.add(m.ckey);
}
/** damnation_type: the contract a key's soul was sold under, if it was */
export function damnationTypeOf(key: string | null) {
  return key ? damnation.get(key) ?? null : null;
}
export const ownsSoul = (m: Mob) => !!m.ckey && !soulOwners.has(m.ckey);
export function soulOwnerOf(m: Mob) {
  return m.ckey ? soulOwners.get(m.ckey) ?? null : null;
}
/** return_soul(): a lawyer's reminder that Nanotrasen got there first */
export function returnSoul(m: Mob) {
  const ck = m.ckey;
  if (!ck) return;
  const d = soulOwners.get(ck);
  soulOwners.delete(ck);
  hellbound.delete(ck);
  damnation.delete(ck);
  d?.removeSoul(ck);
}

// ---- the devil ----

/** The devil datum of an objective's owner */
const devilOfMind = (M: Mind | null): Devil | null => M?.hasAntagDatum(Devil) ?? null;
/** How many of a devil's souls it still holds */
const soulsHeld = (d: Devil | null): number => (d ? [...d.souls].filter((ck) => soulOwners.get(ck) === d).length : 0);

/** /datum/objective/devil/soulquantity */
class SoulQuantity extends Objective {
  constructor(owner: Mind | null = null) {
    super(owner);
    this.targetAmount = pick([6, 7, 8]);
    this.updateExplanationText();
  }
  override updateExplanationText(): void {
    this.explanationText = `Purchase, and retain control over at least ${this.targetAmount} souls.`;
  }
  override checkCompletion(): boolean {
    return soulsHeld(devilOfMind(this.owner)) >= this.targetAmount;
  }
}
const CONTRACT_NAMES: Record<string, string> = { power: "for power", wealth: "for wealth", prestige: "for prestige", magic: "for magic", revive: "of revival", knowledge: "for knowledge" };
/** /datum/objective/devil/soulquality */
class SoulQuality extends Objective {
  private readonly contractType = pick(Object.keys(CONTRACT_NAMES));
  constructor(owner: Mind | null = null) {
    super(owner);
    this.targetAmount = pick([1, 2]);
    this.updateExplanationText();
  }
  override updateExplanationText(): void {
    this.explanationText = `Have mortals sign at least ${this.targetAmount} contracts ${CONTRACT_NAMES[this.contractType]}`;
  }
  override checkCompletion(): boolean {
    const d = devilOfMind(this.owner);
    return !!d && [...d.souls].filter((ck) => soulOwners.has(ck) && damnation.get(ck) === this.contractType).length >= this.targetAmount;
  }
}
/** /datum/objective/devil/sintouch */
class SinTouchObjective extends Objective {
  constructor(owner: Mind | null = null) {
    super(owner);
    this.targetAmount = pick([4, 5]);
    this.explanationText = `Ensure at least ${this.targetAmount} mortals are sintouched.`;
  }
  override checkCompletion(): boolean {
    return allAntags.filter((a) => a instanceof Sintouched && a.owner).length >= this.targetAmount;
  }
}
/** /datum/objective/devil/buy_target */
class BuyTargetObjective extends Objective {
  override updateExplanationText(): void {
    this.explanationText = this.target ? `Purchase and retain the soul of ${this.target.name}, the ${this.target.assignedRole}.` : "Free objective.";
  }
  override checkCompletion(): boolean {
    return !!this.target?.key && soulOwners.get(this.target.key) === devilOfMind(this.owner);
  }
}
/** /datum/objective/devil/outsell: devil agents racing each other */
export class OutsellObjective extends Objective {
  override updateExplanationText(): void {
    const opponent = devilOfMind(this.target);
    this.explanationText = `Purchase and retain control over more souls than ${opponent?.truename ?? ""}, known to mortals as ${this.target?.name ?? ""}, the ${this.target?.assignedRole ?? ""}.`;
  }
  override checkCompletion(): boolean {
    return soulsHeld(devilOfMind(this.owner)) > soulsHeld(devilOfMind(this.target));
  }
}

/** add_devil_objectives(): no objective twice, except buying a particular soul */
export function addDevilObjectives(devilMind: Mind, quantity: number): void {
  const D = devilMind.hasAntagDatum(Devil);
  if (!D) return;
  const validTypes: (new (owner: Mind | null) => Objective)[] = [SoulQuantity, SoulQuality, SinTouchObjective, BuyTargetObjective];
  for (let i = 1; i <= quantity; i++) {
    const type = pick(validTypes);
    const objective = new type(devilMind);
    D.objectives.push(objective);
    if (type !== BuyTargetObjective) validTypes.splice(validTypes.indexOf(type), 1);
    else objective.findTarget();
  }
}

export class Devil extends AntagDatum {
  override type = "/datum/antagonist/devil";
  override name = "Devil";
  override roleColor = "#BB0000";
  obligation = pick(OBLIGATIONS);
  ban = pick(BANS);
  bane = pick(BANES);
  banish = pick(BANISHES);
  truename = randomDevilName();
  /** The ckeys of the souls it bought */
  souls = new Set<string>();
  reviveNumber = 0;
  form = Form.Basic;
  ascendable = false;
  /** The current body may be a true devil wearing the human inside */
  get mob(): Living | null {
    const current = this.current;
    return current instanceof Living ? current : null;
  }
  /** SOULVALUE */
  get soulValue() {
    return this.souls.size - this.reviveNumber;
  }

  /** can_be_owned(): humans and cyborgs only */
  override canBeOwned(newOwner: Mind): boolean {
    return super.canBeOwned(newOwner) && (newOwner.current instanceof Human || !!newOwner.current?.isType("/mob/living/silicon/robot"));
  }
  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    const commands = super.getAdminCommands();
    commands.set("Toggle ascendable", (admin) => this.adminToggleAscendable(admin));
    return commands;
  }
  adminToggleAscendable(admin: Mob) {
    this.ascendable = !this.ascendable;
    messageAdmins(`${e(keyName(admin))} set ${e(keyName(this.owner?.current))} devil ascendable to ${this.ascendable ? 1 : 0}`);
    log(LogCategory.Admin, `${keyName(admin)} set ${keyName(this.owner?.current)} devil ascendable to ${this.ascendable ? 1 : 0})`);
  }
  override async adminAdd(newOwner: Mind, admin: Mob): Promise<void> {
    const choice = await prompts.choose(admin, "Should the devil be able to ascend", ["Yes", "No", "Cancel"]);
    if (choice === "Yes") this.ascendable = true;
    else if (choice === "No") this.ascendable = false;
    else return;
    newOwner.addAntagDatum(this);
    messageAdmins(`${e(keyName(admin))} has devil'ed ${e(keyName(newOwner.current))}. ${this.ascendable ? "(Ascendable)" : ""}`);
    log(LogCategory.Admin, `${keyName(admin)} has devil'ed ${keyName(newOwner.current)}. ${this.ascendable ? "(Ascendable)" : ""}`);
  }
  override antagListingName(): string {
    return `${super.antagListingName()}(${e(this.truename)})`;
  }

  // ---- souls ----
  addSoul(ckey: string) {
    if (this.souls.has(ckey)) return;
    this.souls.add(ckey);
    const m = this.mob;
    if (m) {
      (m as Living & { nutrition?: number }).nutrition = NUTRITION_LEVEL_FULL;
      m.toChat("<span class='warning'>You feel satiated as you received a new soul.</span>");
    }
    this.updateHud();
    switch (this.soulValue) {
      case 0:
        this.mob?.toChat("<span class='warning'>Your hellish powers have been restored.</span>");
        this.giveAppropriateSpells();
        break;
      case BLOOD_THRESHOLD: void this.increaseBloodLizard(); break;
      case TRUE_THRESHOLD: void this.increaseTrueDevil(); break;
      case ARCH_THRESHOLD: void this.increaseArchDevil(); break;
    }
  }
  removeSoul(ckey: string) {
    if (!this.souls.delete(ckey)) return;
    this.checkRegression();
    this.mob?.toChat("<span class='warning'>You feel as though a soul has slipped from your grasp.</span>");
    this.updateHud();
  }

  // ---- the forms ----
  /** Fallthrough is intended: a true devil low enough on souls drops two forms */
  checkRegression() {
    if (this.form === Form.Arch) return;
    if (this.form === Form.True && this.soulValue < TRUE_THRESHOLD) this.regressBloodLizard();
    if (this.form === Form.BloodLizard && this.soulValue < BLOOD_THRESHOLD) this.regressHumanoid();
    if (this.soulValue < 0) {
      this.giveAppropriateSpells();
      this.mob?.toChat("<span class='warning'>As punishment for your failures, all of your powers except contract creation have been revoked.</span>");
    }
  }
  regressHumanoid() {
    const m = this.mob;
    m?.toChat("<span class='warning'>Your powers weaken, have more contracts be signed to regain power.</span>");
    if (m instanceof Human) {
      m.setSpecies("human");
      m.updateIcon();
    }
    this.giveAppropriateSpells();
    // Fixes dying while jaunted leaving you permajaunted
    if (m) unjaunt(m);
    this.form = Form.Basic;
  }
  regressBloodLizard() {
    const D = this.mob as TrueDevil;
    D.toChat("<span class='warning'>Your powers weaken, have more contracts be signed to regain power.</span>");
    const old = D.oldform!;
    old.forceMove(D.getTurf());
    this.owner?.transferTo(old);
    this.giveAppropriateSpells();
    D.qdel();
    this.form = Form.BloodLizard;
    this.updateHud();
  }
  async increaseBloodLizard() {
    this.mob?.toChat("<span class='warning'>You feel as though your humanoid form is about to shed.  You will soon turn into a blood lizard.</span>");
    await wait(50);
    const m = this.mob;
    if (m instanceof Human) {
      m.setSpecies("lizard");
      m.underwear = m.undershirt = m.socks = "Nude";
      m.mutantColor = "#551111"; // A deep red
      m.updateIcon();
    } else if (m) m.color = "#501010"; // Did the devil get hit by a staff of transmutation?
    this.giveAppropriateSpells();
    this.form = Form.BloodLizard;
  }
  async increaseTrueDevil() {
    this.mob?.toChat("<span class='warning'>You feel as though your current form is about to shed.  You will soon turn into a true devil.</span>");
    await wait(50);
    const current = this.mob;
    if (!current) return;
    const A = world.spawn<TrueDevil>("/mob/living/carbon/true_devil", current.loc);
    if (!A.faction.includes("hell")) A.faction.push("hell");
    current.forceMove(A);
    A.oldform = current;
    this.owner?.transferTo(A);
    A.setName();
    this.giveAppropriateSpells();
    this.form = Form.True;
    this.updateHud();
  }
  async increaseArchDevil() {
    if (!this.ascendable) return;
    const D = this.mob as TrueDevil;
    D.toChat("<span class='warning'>You feel as though your form is about to ascend.</span>");
    await wait(50);
    if (D.destroyed) return;
    D.visibleMessage(`<span class='warning'>${e(D.name)}'s skin begins to erupt with spikes.</span>`, "<span class='warning'>Your flesh begins creating a shield around yourself.</span>");
    await wait(100);
    if (D.destroyed) return;
    D.visibleMessage(`<span class='warning'>The horns on ${e(D.name)}'s head slowly grow and elongate.</span>`, "<span class='warning'>Your body continues to mutate. Your telepathic abilities grow.</span>");
    await wait(90);
    if (D.destroyed) return;
    D.visibleMessage(`<span class='warning'>${e(D.name)}'s body begins to violently stretch and contort.</span>`, "<span class='warning'>You begin to rend apart the final barriers to ultimate power.</span>");
    await wait(40);
    if (D.destroyed) return;
    D.toChat("<i><b>Yes!</b></i>");
    await wait(10);
    if (D.destroyed) return;
    D.toChat("<i><b><span class='big'>YES!!</span></b></i>");
    await wait(10);
    if (D.destroyed) return;
    D.toChat("<i><b><span class='reallybig'>YE--</span></b></i>");
    await wait(1);
    if (D.destroyed) return;
    // send_to_playing_players() and sound_to_playing_players()
    for (const p of world.players) {
      if (!p.mob || p.mob.isType("/mob/dead/new_player")) continue;
      p.toChat("<font size=5><span class='danger'><b>\"SLOTH, WRATH, GLUTTONY, ACEDIA, ENVY, GREED, PRIDE! FIRES OF HELL AWAKEN!!\"</font></span>");
      p.sendSound({ file: "sound/hallucinations/veryfar_noise.ogg", volume: 100 });
    }
    this.giveAppropriateSpells();
    D.convertToArchdevil();
    // Fixes dying while jaunted leaving you permajaunted
    unjaunt(D);
    const A = this.current?.getTurf()?.area;
    if (A) notifyGhosts(`An arch devil has ascended in ${/^[A-Z]/.test(A.name) ? "" : "the "}${A.name}. Reach out to the devil to be given a new shell for your soul.`, { source: this.current, action: "attack" });
    await wait(50);
    if (!devilAscended) SSshuttle.request(null, "", false, 0.3);
    devilAscended++;
    this.form = Form.Arch;
  }

  // ---- spells ----
  removeSpells() {
    const m = this.current;
    if (m) for (const path of DEVIL_SPELLS) mindRemoveSpell(m, path);
  }
  giveSummonContract() {
    this.give(`${SPELL}/targeted/summon_contract`);
    if (this.obligation === "fiddle") this.give(`${SPELL}/targeted/conjure_item/violin`);
    else if (this.obligation === "danceoff") this.give(`${SPELL}/targeted/summon_dancefloor`);
  }
  giveAppropriateSpells() {
    this.removeSpells();
    this.giveSummonContract();
    const v = this.soulValue;
    if (v >= ARCH_THRESHOLD && this.ascendable) [`${SPELL}/targeted/conjure_item/summon_pitchfork/ascended`, `${SPELL}/targeted/sintouch/ascended`].forEach((p) => this.give(p));
    else if (v >= TRUE_THRESHOLD) [`${SPELL}/targeted/conjure_item/summon_pitchfork/greater`, `${SPELL}/aimed/fireball/hellish`, `${SPELL}/targeted/infernal_jaunt`, `${SPELL}/targeted/sintouch`].forEach((p) => this.give(p));
    else if (v >= BLOOD_THRESHOLD) [`${SPELL}/targeted/conjure_item/summon_pitchfork`, `${SPELL}/aimed/fireball/hellish`, `${SPELL}/targeted/infernal_jaunt`].forEach((p) => this.give(p));
    else if (v >= 0) [`${SPELL}/aimed/fireball/hellish`, `${SPELL}/targeted/conjure_item/summon_pitchfork`].forEach((p) => this.give(p));
  }
  /** owner.AddSpell() */
  private give(path: string) {
    const m = this.current;
    if (m) mindAddSpell(m, createSpell(path));
  }

  // ---- death and resurrection ----
  async beginResurrectionCheck(body: Living) {
    if (this.soulValue <= 0) return void this.current?.toChat("<span class='userdanger'>Your hellish powers are too weak to resurrect yourself.</span>");
    this.current?.toChat("<span class='userdanger'>Your body has been damaged to the point that you may no longer use it.  At the cost of some of your power, you will return to life soon.  Remain in your body.</span>");
    await wait(DEVIL_RESURRECT_TIME);
    if (!body.destroyed && body.stat !== Stat.Dead) return void this.current?.toChat("<span class='danger'> You seem to have resurrected without your hellish powers.</span>");
    if (this.soulValue <= 0) return void this.current?.toChat("<span class='userdanger'>Unfortunately, the power that stemmed from your contracts has been extinguished.  You no longer have enough power to resurrect.</span>");
    if (this.checkBanishment(body)) return void this.current?.toChat("<span class='userdanger'>Unfortunately, the mortals have finished a ritual that prevents your resurrection.</span>");
    this.current?.toChat("<span class='userdanger'>WE LIVE AGAIN!</span>");
    this.hellishResurrection(body);
  }
  checkBanishment(body: Living): boolean {
    const exists = !body.destroyed;
    const turf = exists ? body.getTurf() : null;
    switch (this.banish) {
      case "water":
        return body instanceof Carbon && body.reagents.has("/datum/reagent/water/holywater");
      case "coffin":
        return exists && !!body.loc?.isType("/obj/structure/closet/crate/coffin");
      case "formaldehyde":
        return body instanceof Carbon && body.reagents.has("/datum/reagent/toxin/formaldehyde");
      case "runes":
        return !!turf?.contents.some((R) => R.isType("/obj/effect/decal/cleanable/crayon") && R.name === "rune");
      case "candles": {
        if (!turf) return false;
        let count = 0;
        for (const T of world.turfsInRange(turf, 1)) for (const C of T.contents) if (C.isType("/obj/item/candle")) count += (C as Atom & { lit?: boolean }).lit ? 1 : 0;
        return count >= 4;
      }
      case "destruction":
        return !exists;
      case "funeral":
        if (body instanceof Human) return !!body.slots.w_uniform?.isType("/obj/item/clothing/under/misc/burial");
        // Make sure it's not in someone's inventory or something
        return !!turf?.contents.some((B) => B.isType("/obj/item/clothing/under/misc/burial") && B.loc === B.getTurf());
    }
    return false;
  }
  hellishResurrection(body: Living) {
    messageAdmins(`${e(keyName(this.owner?.current))} (true name is: ${e(this.truename)}) is resurrecting using hellish energy.`);
    // Once ascended, arch devils do not go down in power by any means
    if (this.soulValue < ARCH_THRESHOLD || !this.ascendable) {
      this.reviveNumber += LOSS_PER_DEATH;
      this.updateHud();
    }
    if (!body.destroyed) {
      // Adminrevive also recovers organs, preventing someone from resurrecting without a heart
      body.revive(true);
      // Fixes dying while jaunted leaving you permajaunted
      unjaunt(body);
      // Heal the old body too, so the devil doesn't resurrect, then immediately regress into a dead body
      if (body instanceof TrueDevil && body.oldform) body.oldform.revive(true);
      if (body.stat === Stat.Dead) this.createNewBody();
    } else this.createNewBody();
    this.checkRegression();
  }
  createNewBody() {
    const blobstarts = landmarks("/obj/effect/landmark/blobstart");
    if (!blobstarts.length) throw new Error("Unable to find a blobstart landmark for hellish resurrection");
    const targetturf = pick(blobstarts).getTurf();
    let currentMob: Mob | null = this.owner?.current ?? null;
    if (!currentMob || currentMob.destroyed) {
      currentMob = [...world.players].find((p) => p.mob instanceof Observer && p.mob.mind === this.owner)?.mob ?? null;
      if (!currentMob) return void messageAdmins(`${e(keyName(this.owner?.current))}'s devil resurrection failed due to client logoff.  Aborting.`);
    }
    if (currentMob.mind !== this.owner) return void messageAdmins(`${e(keyName(currentMob))}'s devil resurrection failed due to becoming a new mob.  Aborting.`);
    // change_mob_type(/mob/living/carbon/human, targetturf, null, 1): the new body takes the old one's names
    const H = world.spawn<Human>("/mob/living/carbon/human", targetturf);
    H.name = currentMob.name;
    H.realName = currentMob.realName;
    this.owner!.transferTo(H, true);
    if (currentMob !== H) currentMob.qdel();
    // equip_to_slot_or_del()
    const equip = (path: string, slot: "w_uniform" | "shoes" | "hands" | "l_store") => {
      const I = world.spawn<Item>(path, targetturf);
      if (!(slot === "hands" ? H.putInHands(I) : H.equipToSlot(I, slot, true))) I.qdel();
    };
    equip("/obj/item/clothing/under/rank/civilian/lawyer/black", "w_uniform");
    equip("/obj/item/clothing/shoes/laceup", "shoes");
    equip("/obj/item/storage/briefcase", "hands");
    equip("/obj/item/pen", "l_store");
    if (this.soulValue >= BLOOD_THRESHOLD) {
      H.setSpecies("lizard");
      H.underwear = H.undershirt = H.socks = "Nude";
      H.mutantColor = "#551111";
      H.updateIcon();
      // Yes, BOTH this and the above if statement are to run if soulpower is high enough
      if (this.soulValue >= TRUE_THRESHOLD) {
        const A = world.spawn<TrueDevil>("/mob/living/carbon/true_devil", targetturf);
        if (!A.faction.includes("hell")) A.faction.push("hell");
        H.forceMove(A);
        A.oldform = H;
        this.owner!.transferTo(A, true);
        A.setName();
        if (this.soulValue >= ARCH_THRESHOLD && this.ascendable) A.convertToArchdevil();
      }
    }
  }

  /** update_hud(): the soul counter on a carbon's HUD */
  updateHud() {
    const C = this.current;
    if (C instanceof Carbon) C.updateHud();
  }

  // ---- gaining and losing it ----
  override greet() {
    const m = this.current;
    if (!m) return;
    m.toChat(`<span class='warning'><b>You remember your link to the infernal.  You are ${e(this.truename)}, an agent of hell, a devil.  And you were sent to the plane of creation for a reason.  A greater purpose.  Convince the crew to sin, and embroiden Hell's grasp.</b></span>`);
    m.toChat("<span class='warning'><b>However, your infernal form is not without weaknesses.</b></span>");
    m.toChat("You may not use violence to coerce someone into selling their soul.");
    m.toChat("You may not directly and knowingly physically harm a devil, other than yourself.");
    for (const k of [this.bane, this.ban, this.obligation, this.banish]) m.toChat(LAW[k]);
    m.toChat("<span class='warning'>Remember, the crew can research your weaknesses if they find out your devil name.</span><br>");
  }
  override onGain() {
    allDevils.set(this.truename.toLowerCase(), this);
    this.antagMemory += `Your devilic true name is ${this.truename}<br>${LAW[this.ban]}<br>You may not use violence to coerce someone into selling their soul.<br>You may not directly and knowingly physically harm a devil, other than yourself.<br>${LAW[this.bane]}<br>${LAW[this.obligation]}<br>${LAW[this.banish]}<br>`;
    const current = this.current;
    if (current?.isType("/mob/living/silicon")) {
      const laws = ["You may not use violence to coerce someone into selling their soul.", "You may not directly and knowingly physically harm a devil, other than yourself.", LAW[this.ban], LAW[this.obligation], "Accomplish your objectives at all costs."];
      (current as Silicon).setLawSixsixsix(laws);
    }
    void wait(10).then(() => {
      const S = this.current;
      if (this.owner?.assignedRole === "Clown" && S instanceof Human) {
        S.toChat("<span class='notice'>Your infernal nature has allowed you to overcome your clownishness.</span>");
        getDNA(S).removeMutation("/datum/mutation/human/clumsy");
      }
      super.onGain();
    });
  }
  override onRemoval() {
    this.current?.toChat("<span class='userdanger'>Your infernal link has been severed! You are no longer a devil!</span>");
    super.onRemoval();
  }
  override applyInnateEffects(mobOverride: Mob | null = null) {
    this.giveAppropriateSpells();
    this.current?.grantAllLanguages();
    this.updateHud();
    super.applyInnateEffects(mobOverride);
  }
  override removeInnateEffects(mobOverride: Mob | null = null) {
    this.removeSpells();
    super.removeInnateEffects(mobOverride);
  }
  printDevilInfo(): string {
    const FOURSPACES = "&nbsp;&nbsp;&nbsp;&nbsp;";
    return [`The devil's true name is: ${e(this.truename)}`, "The devil's bans were:", ...[this.ban, this.bane, this.obligation, this.banish].map((k) => `${FOURSPACES}${LORE[k]}`)].join("<br>");
  }
  override roundendReport() {
    return [printPlayer(this.owner), this.printDevilInfo(), printObjectives(this.objectives)].join("<br>");
  }
}
let devilAscended = 0;
const wait = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * (process.env.VMSTATION_ENV === "testing" ? 1 : 100)));
export function devilOf(m: Mob | null | undefined): Devil | null {
  if (!m) return null;
  return m.mind?.hasAntagDatum(Devil) ?? null;
}
export const isDevil = (m: Mob | null | undefined) => !!devilOf(m);
/** add_devil() */
export function makeDevil(h: Human, ascendable = false) {
  if (isDevil(h)) return devilOf(h)!;
  const d = new Devil();
  d.ascendable = ascendable;
  return mindOf(h).addAntagDatum(d);
}
/** has_bane(): only devils have them */
export const hasBane = (m: Mob, bane: string) => devilOf(m)?.bane === bane;
// human/death(): a devil's body falls; it may rise again
world.events.on("humanDeath", (H: Human) => {
  const d = devilOf(H);
  if (d) void d.beginResurrectionCheck(H);
});

// ---- banes ----
/** Unsullied white uniforms, by exact type, and how much they add */
const WHITENESS: Record<string, number> = {
  "/obj/item/clothing/under/color/white": 2,
  "/obj/item/clothing/under/rank/civilian/bartender": 1,
  "/obj/item/clothing/under/rank/civilian/chef": 1,
  "/obj/item/clothing/under/rank/engineering/chief_engineer": 1,
  "/obj/item/clothing/under/rank/rnd/scientist": 1,
  "/obj/item/clothing/under/rank/medical/chemist": 1,
  "/obj/item/clothing/under/rank/medical/chief_medical_officer": 1,
  "/obj/item/clothing/under/rank/medical/geneticist": 1,
  "/obj/item/clothing/under/rank/medical/virologist": 1,
  "/obj/item/clothing/under/rank/medical/doctor/nurse": 1,
  "/obj/item/clothing/under/rank/medical/doctor": 1,
  "/obj/item/clothing/under/rank/security/detective": 1,
  "/obj/item/clothing/under/suit/white": 0.5,
  "/obj/item/clothing/under/misc/burial": 1,
};
/** check_devil_bane_multiplier(): white clothes, toolboxes and the harvest hit harder */
function checkDevilBaneMultiplier(L: Living, weapon: Item, attacker: Mob): number {
  const d = devilOf(L);
  if (!d) return 1;
  switch (d.bane) {
    case "whiteclothes": {
      const U = attacker instanceof Human ? attacker.slots.w_uniform : null;
      if (U?.isType("/obj/item/clothing/under") && WHITENESS[U.type]) {
        L.visibleMessage(`<span class='warning'>${e(L.name)} seems to have been harmed by the purity of ${e(attacker.name)}'s clothes.</span>`, "<span class='notice'>Unsullied white clothing is disrupting your form.</span>");
        return WHITENESS[U.type] + 1;
      }
      break;
    }
    case "toolbox":
      if (weapon.isType("/obj/item/storage/toolbox")) {
        L.visibleMessage(`<span class='warning'>The ${e(weapon.name)} seems unusually robust this time.</span>`, `<span class='notice'>The ${e(weapon.name)} is your unmaking!</span>`);
        return 2.5; // Will take four hits with a normal toolbox to crit.
      }
      break;
    case "harvest":
      if (weapon.isType("/obj/item/reagent_containers/food/snacks/grown")) {
        L.visibleMessage("<span class='warning'>The spirits of the harvest aid in the exorcism.</span>", "<span class='notice'>The harvest spirits are harming you.</span>");
        L.paralyze(40);
        weapon.qdel();
        return 2;
      }
      break;
  }
  return 1;
}
Living.devilBaneHook = checkDevilBaneMultiplier;
// carbon/flash_act(): bright light puts a light-bane devil's spells back on cooldown (disrupt_spells(-500), or 0 when
// the eyes were just protected enough)
world.events.on("eyesFlashed", (m: Mob, _damage: number, delay: number) => {
  if (hasBane(m, "light") && m instanceof Living) disruptSpells(m, delay);
});
/** disrupt_spells(): every spell back to cooldown */
export function disruptSpells(h: Living, ds: number) {
  for (const S of spellsOf(h).mind) {
    S.chargeCounter = ds;
    S.updateButtonIcon();
    queueMicrotask(() => S.startRecharge());
  }
}

// ---- the true devil (true_devil/_true_devil.dm, inventory.dm) ----
/** Attack messages reach this far */
const COMBAT_MESSAGE_RANGE = 3;
const TRUE_DEVIL_ORGANS = ["/obj/item/organ/brain", "/obj/item/organ/tongue", "/obj/item/organ/eyes", "/obj/item/organ/ears/invincible"];

export class TrueDevil extends Carbon {
  override type = "/mob/living/carbon/true_devil";
  /** UnarmedAttack(): a hand, like a human's */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    if (!A.attackHandSignal(this)) A.attackHand(this);
  }
  ascended = false;
  oldform: Living | null = null;
  override initialize() {
    super.initialize();
    // create_internal_organs(): the invincible ears prevent hearing loss from poorly aimed fireballs
    createInternalOrgans(this, TRUE_DEVIL_ORGANS);
    this.grantAllLanguages();
  }
  /** The devil datum of the mind inside */
  get devil(): Devil | null {
    return devilOf(this);
  }
  convertToArchdevil() {
    this.maxHealth = 500; // not an IMPOSSIBLE amount, but still near impossible.
    this.ascended = true;
    this.health = this.maxHealth;
    this.iconState = "arch_devil";
  }
  setName() {
    const devilinfo = this.devil;
    if (!devilinfo) return;
    this.name = devilinfo.truename;
    this.realName = this.name;
  }
  override death(gibbed = false) {
    this.stat = Stat.Dead;
    super.death(gibbed);
    this.dropAllHeld();
    const devilinfo = this.devil;
    if (devilinfo) void devilinfo.beginResurrectionCheck(this);
  }
  override examine(user: Mob) {
    const out = [`<span class='info'>*---------*<br>This is <b>${e(this.name)}</b>!`];
    this.held.forEach((I, i) => {
      if (I && !(I.itemFlags & ABSTRACT)) out.push(`It is holding ${/^[aeiou]/i.test(I.name) ? "an" : "a"} ${e(I.name)} in its ${i % 2 === 0 ? "left hand" : "right hand"}.`);
    });
    // Braindead
    if (!this.client && this.stat !== Stat.Dead) out.push("The devil seems to be in deep contemplation.");
    // Damaged
    if (this.stat === Stat.Dead) out.push("<span class='deadsay'>The hellfire seems to have been extinguished, for now at least.</span>");
    else if (this.health < this.maxHealth / 10) out.push("<span class='warning'>You can see hellfire inside its gaping wounds.</span>");
    else if (this.health < this.maxHealth / 2) out.push("<span class='warning'>You can see hellfire inside its wounds.</span>");
    out.push("*---------*</span>");
    return out;
  }
  override isAdvancedToolUser() {
    return true;
  }
  override isLiterate() {
    return true;
  }
  /** canUseTopic(): only whether it can act and reach */
  override canUseTopic(M: Atom, beClose = false) {
    if (this.incapacitated()) {
      this.toChat("<span class='warning'>You can't do that right now!</span>");
      return false;
    }
    if (beClose && !this.adjacent(M)) {
      this.toChat("<span class='warning'>You are too far away!</span>");
      return false;
    }
    return true;
  }
  /** flash_act(): flashes don't stop devils UNLESS it's their bane */
  override flashAct(intensity = 1, overrideBlindnessCheck = false, affectSilicon = false, visual = false): boolean {
    if (this.mind && hasBane(this, "light")) {
      disruptSpells(this, -500);
      return super.flashAct(intensity, overrideBlindnessCheck, affectSilicon, visual);
    }
    return false;
  }
  override soundbangAct() {
    return 0;
  }
  override getEarProtection() {
    return 2;
  }
  /** attacked_by(): the weapon times its weakness, and the attack message */
  override attackedBy(I: Item, user: Mob) {
    const weakness = this.checkWeakness(I, user);
    const zone = user.zoneSelected;
    this.applyDamage(I.force * weakness, I.damtype === "fire" ? "burn" : (I.damtype as "brute"), zone);
    let messageVerb = "";
    if (I.attackVerb?.length) messageVerb = pick(I.attackVerb);
    else if (I.force) messageVerb = "attacked";
    let attackMessage = `${e(this.name)} has been ${messageVerb} with ${e(I.name)}.`;
    if (user) {
      user.doAttackAnimation(this, I);
      if (world.mobsInView(this, 7).includes(user)) attackMessage = `${e(user.name)} has ${messageVerb} ${e(this.name)} with ${e(I.name)}!`;
    }
    if (messageVerb) this.visibleMessage(`<span class='danger'>${attackMessage}</span>`, `<span class='userdanger'>${attackMessage}</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    return true;
  }
  /** attack_ghost(): ghosts who sold their soul to it, or anyone once it ascends, become imps */
  override attackGhost(user: Mob) {
    if (!(user instanceof Observer)) return false;
    if (!this.ascended && soulOwnerOf(user) !== this.devil) return false;
    const S = world.spawn<Imp>("/mob/living/simple_animal/imp", this.getTurf());
    const p = [...world.players].find((pl) => pl.mob === user);
    p?.setMob(S);
    mindOf(S).addAntagDatum(new ImpAntag());
    S.toChat(S.playstyleString);
    return true;
  }
  /** attack_hand(): only once the carbon's own handling (a surgery step) took the hand */
  override attackHand(M: Mob): boolean {
    const handled = super.attackHand(M);
    if (!handled) return handled;
    switch (M.intent) {
      case Intent.Harm: {
        const damage = rand(1, 5);
        this.playSound("punch", 25, true, -1);
        this.visibleMessage(`<span class='danger'>${e(M.name)} punches ${e(this.name)}!</span>`, `<span class='userdanger'>${e(M.name)} punches you!</span>`);
        this.adjustBruteLoss(damage);
        this.updateHealth();
        break;
      }
      case Intent.Disarm:
        // No stealing the arch devil's pitchfork
        if (this.lying && !this.ascended) {
          if (prob(5)) {
            this.unconscious(40);
            this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
            this.visibleMessage(`<span class='danger'>${e(M.name)} pushes ${e(this.name)} down!</span>`, `<span class='userdanger'>${e(M.name)} pushes you down!</span>`);
          } else if (prob(25)) {
            const held = this.getActiveHeld();
            if (held) this.dropItem(held);
            this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
            this.visibleMessage(`<span class='danger'>${e(M.name)} disarms ${e(this.name)}!</span>`, `<span class='userdanger'>${e(M.name)} disarms you!</span>`);
          } else {
            this.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
            this.visibleMessage(`<span class='danger'>${e(M.name)} fails to disarm ${e(this.name)}!</span>`, `<span class='userdanger'>${e(M.name)} fails to disarm you!</span>`);
          }
        }
        break;
    }
    return handled;
  }
  /** handle_breathing(): devils do not need to breathe */
  override needsToBreathe() {
    return false;
  }
  override exAct(severity: number, target?: Atom) {
    if (!this.ascended) {
      let bLoss = severity === 1 ? 500 : severity === 2 ? 150 : severity === 3 ? 30 : 0;
      if (hasBane(this, "light")) bLoss *= 2;
      this.adjustBruteLoss(bLoss);
    }
    return super.exAct(severity, target);
  }
  /** update_body(), update_body_parts() and update_damage_overlays(): no bodypart layers, only the held items
   * (update_inv_hands() on the hands layer) */
  override buildOverlays(): Overlay[] {
    const out: Overlay[] = [];
    this.held.forEach((I, i) => {
      out.push(...(I?.inhandOverlays(i % 2 === 0 ? "l" : "r") ?? []));
    });
    return out;
  }
  override hudData(): HudPacket {
    const slot = (s: "l_hand" | "r_hand", i: number) => {
      const it = this.held[i];
      return { slot: s, item: it ? it.hudItem() : undefined };
    };
    return {
      kind: "devil",
      slots: [slot("l_hand", 0), slot("r_hand", 1)],
      activeHand: this.activeHand === 0 ? "l" : "r",
      intent: this.intent,
      pulling: !!this.pulling,
      zone: this.zoneSelected,
      alerts: this.thrownAlerts(),
      screenObjs: this.providedScreenObjs(),
      actions: this.actionButtons(),
    };
  }
}
// Login(): the devil is reminded what it is
world.events.on("mobLogin", (m: Mob) => {
  if (!(m instanceof TrueDevil)) return;
  m.devil?.greet();
  m.mind?.announceObjectives();
});
// /obj/screen/devil/soul_counter: shown to a carbon devil, coloured by the souls it holds
Living.screenObjProviders.push({
  objects(m) {
    const d = devilOf(m);
    if (!d || !(m instanceof Carbon)) return [];
    const souls = d.soulValue;
    const state = souls <= 0 && souls >= 0 ? "Devil-1" : souls >= 1 && souls <= 2 ? "Devil-2" : souls >= 3 && souls <= 5 ? "Devil-3" : souls >= 6 && souls <= 8 ? "Devil-4" : souls >= 9 ? "Devil-5" : "Devil-6";
    return [{ id: "devil_soul_counter", icon: "icons/mob/screen_gen", state, loc: "WEST:6,CENTER-1:15", name: "souls owned", text: String(souls), textColor: "#FF0000" }];
  },
});

export class Imp extends HostileAnimal {
  override type = "/mob/living/simple_animal/imp";
  playstyleString = "";
  override initialize() {
    super.initialize();
    this.faction = ["hell"];
    this.atmosRequirements = null;
    this.minbodytemp = 250;
    this.maxbodytemp = Infinity;
    this.delOnDeath = 1;
    this.bloodcrawl = 2;
    // A burst of speed, then its normal pace three seconds on
    this.speed = 1;
    this.addTimer(() => (this.speed = 0), 30);
  }
}

/** /datum/antagonist/imp */
export class ImpAntag extends AntagDatum {
  override type = "/datum/antagonist/imp";
  override name = "Imp";
  override showInRoundend = false;
  override onGain() {
    super.onGain();
    this.giveObjectives();
  }
  giveObjectives() {
    const newobjective = new GenericObjective(this.owner);
    newobjective.explanationText = "Try to get a promotion to a higher devilic rank.";
    this.objectives.push(newobjective);
  }
}

// ---- the sintouched ----
const SINS: Record<string, string> = {
  gluttony: "Everything is so delicious. Go eat everything.",
  greed: "You want MORE, more money, more wealth, more riches.  Go get it, but don't hurt people for it.",
  sloth: "You just get tired randomly.  Go take a nap at a time that would inconvenience other people.",
  wrath: "What have your coworkers ever done for you? Don't offer to help them in any matter, and refuse if asked.",
  envy: "Why should you be stuck with your rank? Show everyone you can do other jobs too, and don't let anyone stop you, least of all because you have no training",
  pride: "You are the BEST thing on the station.  Make sure everyone knows it.",
  acedia: "Angels, devils, good, evil... who cares?  Just ignore any hellish threats and do your job.",
};
class SinObjective extends Objective {
  constructor(owner: Mind | null, sin: string) {
    super(owner);
    this.explanationText = SINS[sin];
  }
  override checkCompletion(): boolean {
    return true;
  }
}
export class Sintouched extends AntagDatum {
  override type = "/datum/antagonist/sintouched";
  override name = "sintouched";
  override roleColor = "#AA4400";
  sin = pick(Object.keys(SINS));
  override onGain() {
    this.objectives.push(new SinObjective(this.owner, this.sin));
    super.onGain();
  }
  /** add_hud(): the hidden sintouched HUD, on the mind's body */
  override applyInnateEffects() {
    joinAntagHud(AntagHudKind.Sintouched, this.owner?.current ?? null, "sintouched");
  }
  override removeInnateEffects() {
    leaveAntagHud(AntagHudKind.Sintouched, this.owner?.current ?? null);
  }
  override greet() {
    this.owner?.announceObjectives();
  }
  override roundendReport() {
    return printPlayer(this.owner);
  }
  /** admin_add(): the admin picks the sin, or leaves it to chance */
  override async adminAdd(newOwner: Mind, admin: Mob): Promise<void> {
    const chosenSin = await prompts.choose(admin, "What kind ?", [...Object.keys(SINS), "Random"]);
    if (!chosenSin) return;
    if (chosenSin in SINS) this.sin = chosenSin;
    return super.adminAdd(newOwner, admin);
  }
}
/** check_acedia(): the slothful can't be bothered to read the codex */
const hasAcedia = (h: Human) => h.mind?.hasAntagDatum(Sintouched)?.sin === "acedia";

// ---- the devil's spells ----
const SPELL = "/obj/effect/proc_holder/spell";
const DEVIL_SPELLS = [`${SPELL}/targeted/summon_contract`, `${SPELL}/targeted/conjure_item/violin`, `${SPELL}/targeted/summon_dancefloor`, `${SPELL}/aimed/fireball/hellish`, `${SPELL}/targeted/conjure_item/summon_pitchfork`, `${SPELL}/targeted/infernal_jaunt`, `${SPELL}/targeted/sintouch`];
function conjureToggle(u: Human, path: string, name: string) {
  for (const it of u.held) if (it?.isType(path)) {
    u.unequip(it, true);
    it.qdel();
    return u.toChat(`<span class='notice'>The ${e(name)} vanishes.</span>`);
  }
  const it = world.spawn<Item>(path, u.getTurf());
  if (!u.putInHands(it)) {
    it.qdel();
    u.toChat("<span class='warning'>Your hands are full!</span>");
  }
}
/** The infernal jaunt's holder: the devil travels inside a blood crawler's phased-mob dummy */
const inJaunt = (m: Mob) => !!m.loc?.isType(SLAUGHTER_PHASE);
/** Fixes dying while jaunted leaving you permajaunted */
function unjaunt(m: Living) {
  if (inJaunt(m)) m.forceMove(m.getTurf());
}
/** valid_location(): always on a shuttle, otherwise only near someone who still owns their soul */
function nearSigner(m: Living) {
  if (m.getTurf()?.area.isType("/area/shuttle")) return true;
  for (const x of world.mobsInView(m, 2)) if (x !== m && x instanceof Living && x.ckey && ownsSoul(x) && Math.max(Math.abs(x.x - m.x), Math.abs(x.y - m.y)) <= 2) return true;
  return false;
}
/** infernalphaseout(): into the flames, leaving dust behind */
function infernalPhaseOut(u: Living) {
  u.dustAnimation();
  u.spawnDust();
  u.visibleMessage(`<span class='warning'>${e(u.name)} disappears in a flashfire!</span>`);
  world.playSound(u.getTurf() ?? u, "sound/magic/enter_blood.ogg", 100, true, -1);
  const holder = world.spawn(SLAUGHTER_PHASE, u.loc);
  u.extinguish();
  u.forceMove(holder);
  u.notransform = false;
}
/** infernalphasein(): out of the flames where the holder is */
function infernalPhaseIn(u: Living) {
  if (u.notransform) {
    u.toChat("<span class='warning'>You're too busy to jaunt in.</span>");
    return false;
  }
  u.forceMove(u.getTurf());
  u.eye = null;
  u.visibleMessage(`<span class='warning'><B>${e(u.name)} appears in a fiery blaze!</B></span>`);
  world.playSound(u.getTurf() ?? u, "sound/magic/exit_blood.ogg", 100, true, -1);
  return true;
}
function sintouch(u: Human, range: number, max: number) {
  const targets = shuffle(world.mobsInView(u, range).filter((m): m is Human => m instanceof Human && m !== u && !!m.ckey && !m.mind?.hasAntagDatum(Sintouched) && !m.traits.has(Trait.Holy))).slice(0, max);
  for (const h of targets) {
    mindOf(h).addAntagDatum(new Sintouched());
    h.paralyze(400);
  }
}
const dancefloors = new WeakMap<Human, [Turf, string][]>();
function dancefloor(u: Human) {
  const t = u.getTurf();
  if (!t) return;
  const old = dancefloors.get(u);
  if (old) {
    dancefloors.delete(u);
    for (const [x, type] of old) x.changeTurf(type);
    return;
  }
  const turfs = [...world.turfsInRange(t, 1)];
  if (turfs.some((x) => x.isType("/turf/closed"))) return u.toChat("<span class='warning'>You're too close to a wall.</span>");
  const saved: [Turf, string][] = [];
  turfs.forEach((x, i) => {
    saved.push([x, x.type]);
    x.changeTurf(i % 2 ? "/turf/open/floor/light/colour_cycle/dancefloor_a" : "/turf/open/floor/light/colour_cycle/dancefloor_b");
  });
  dancefloors.set(u, saved);
}
// ---- the devil's spells (spells/spell_types/devil.dm and devil_boons.dm) ----
export class SummonPitchfork extends ConjureItem {
  override type = `${SPELL}/targeted/conjure_item/summon_pitchfork`;
  override name = "Summon Pitchfork";
  override desc = "A devil's weapon of choice.  Use this to summon/unsummon your pitchfork.";
  override invocationType: Spell["invocationType"] = "none";
  override includeUser = true;
  override range = -1;
  override clothesReq = false;
  override itemType = "/obj/item/twohanded/pitchfork/demonic";
  override school = "conjuration";
  override chargeMax = 150;
  override cooldownMin = 10;
  override actionIcon = "icons/mob/actions/actions_minor_antag";
  override actionIconState = "pitchfork";
  override actionBackgroundIconState = "bg_demon";
}
export class SummonPitchforkGreater extends SummonPitchfork {
  override type = `${SPELL}/targeted/conjure_item/summon_pitchfork/greater`;
  override itemType = "/obj/item/twohanded/pitchfork/demonic/greater";
}
export class SummonPitchforkAscended extends SummonPitchfork {
  override type = `${SPELL}/targeted/conjure_item/summon_pitchfork/ascended`;
  override itemType = "/obj/item/twohanded/pitchfork/demonic/ascended";
}
export class SummonViolin extends ConjureItem {
  override type = `${SPELL}/targeted/conjure_item/violin`;
  override itemType = "/obj/item/instrument/violin/golden";
  override desc = "A devil's instrument of choice.  Use this to summon/unsummon your golden violin.";
  override invocationType: Spell["invocationType"] = "whisper";
  override invocation = "I aint have this much fun since Georgia.";
  override actionIconState = "golden_violin";
  override name = "Summon golden violin";
  override actionIcon = "icons/mob/actions/actions_minor_antag";
  override actionBackgroundIconState = "bg_demon";
}
export class SummonContractSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/summon_contract`;
  override name = "Summon infernal contract";
  override desc = "Skip making a contract by hand, just do it by magic.";
  override invocationType: Spell["invocationType"] = "whisper";
  override invocation = "Just sign on the dotted line.";
  override includeUser = false;
  override range = 5;
  override clothesReq = false;
  override school = "conjuration";
  override chargeMax = 150;
  override cooldownMin = 10;
  override actionIconState = "spell_default";
  override actionBackgroundIconState = "bg_demon";
  override cast(targets: Atom[], user: Mob | null) {
    if (!(user instanceof Human)) return;
    for (const C of targets) if (C instanceof Human) summonContract(user, C);
  }
}
export class Hellfire extends FireballSpell {
  override type = `${SPELL}/aimed/fireball/hellish`;
  override name = "Hellfire";
  override desc = "This spell launches hellfire at the target.";
  override school = "evocation";
  override chargeMax = 80;
  override clothesReq = false;
  override invocation = "Your very soul will catch fire!";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 2;
  override projectileType = "/obj/item/projectile/magic/aoe/fireball/infernal";
  override actionBackgroundIconState = "bg_demon";
}
export class InfernalJaunt extends TargetedSpell {
  override type = `${SPELL}/targeted/infernal_jaunt`;
  override name = "Infernal Jaunt";
  override desc = "Use hellfire to phase out of existence.";
  override chargeMax = 200;
  override clothesReq = false;
  override selectionType: Spell["selectionType"] = "range";
  override range = -1;
  override cooldownMin = 0;
  override includeUser = true;
  override actionIconState = "jaunt";
  override actionBackgroundIconState = "bg_demon";
  override phaseAllowed = true;
  override cast(_targets: Atom[], user: Mob | null) {
    if (!(user instanceof Living)) return void this.revertCast(user);
    void this.jaunt(user);
  }
  async jaunt(user: Living) {
    if (inJaunt(user)) {
      if (!nearSigner(user)) {
        user.toChat("<span class='warning'>You can only re-appear near a potential signer.</span>");
        return void this.revertCast(user);
      }
      user.toChat("<span class='warning'>You are now phasing in.</span>");
      if (await user.doAfter(150, user, { needHands: false })) {
        if (nearSigner(user)) infernalPhaseIn(user);
        else user.toChat("<span class='warning'>You are no longer near a potential signer.</span>");
      }
    } else {
      user.notransform = true;
      user.toChat("<span class='warning'>You begin to phase back into sinful flames.</span>");
      if (await user.doAfter(150, user, { needHands: false })) infernalPhaseOut(user);
      else {
        user.toChat("<span class='warning'>You must remain still while exiting.</span>");
        user.notransform = false;
      }
    }
    this.startRecharge();
  }
}
export class SinTouch extends TargetedSpell {
  override type = `${SPELL}/targeted/sintouch`;
  override name = "Sin Touch";
  override desc = "Subtly encourage someone to sin.";
  override chargeMax = 1800;
  override clothesReq = false;
  override selectionType: Spell["selectionType"] = "range";
  override range = 2;
  override cooldownMin = 0;
  override includeUser = false;
  override actionIcon = "icons/mob/actions/actions_cult";
  override actionIconState = "sintouch";
  override actionBackgroundIconState = "bg_demon";
  override phaseAllowed = false;
  override randomTarget = true;
  override randomTargetPriority = TARGET_RANDOM;
  override maxTargets = 3;
  override invocation = "TASTE SIN AND INDULGE!!";
  override invocationType: Spell["invocationType"] = "shout";
  override cast(targets: Atom[]) {
    for (const H of targets) {
      if (!(H instanceof Human) || !H.ckey) continue;
      if (H.mind?.hasAntagDatum(Sintouched)) continue;
      if (antiMagicCheck(H, false, true)) continue;
      mindOf(H).addAntagDatum(new Sintouched());
      H.paralyze(400);
    }
  }
}
export class SinTouchAscended extends SinTouch {
  override type = `${SPELL}/targeted/sintouch/ascended`;
  override name = "Greater sin touch";
  override chargeMax = 100;
  override range = 7;
  override maxTargets = 10;
}
export class SummonDancefloor extends TargetedSpell {
  override type = `${SPELL}/targeted/summon_dancefloor`;
  override name = "Summon Dancefloor";
  override desc = "When what a Devil really needs is funk.";
  override includeUser = true;
  override range = -1;
  override clothesReq = false;
  override school = "conjuration";
  override chargeMax = 10;
  // Five seconds, so the smoke can't be spammed
  override cooldownMin = 50;
  override actionIcon = "icons/mob/actions/actions_minor_antag";
  override actionIconState = "funk";
  override actionBackgroundIconState = "bg_demon";
  override cast(_targets: Atom[], user: Mob | null) {
    if (!(user instanceof Human)) return;
    new SmokeSpread("/obj/effect/particle_effect/smoke/transparent").setUp(0, user.getTurf()).start();
    dancefloor(user);
  }
}
export class SummonWealth extends TargetedSpell {
  override type = `${SPELL}/targeted/summon_wealth`;
  override name = "Summon wealth";
  override desc = "The reward for selling your soul.";
  override invocationType: Spell["invocationType"] = "none";
  override includeUser = true;
  override range = -1;
  override clothesReq = false;
  override school = "conjuration";
  override chargeMax = 100;
  override cooldownMin = 10;
  override actionIcon = "icons/mob/actions/actions_minor_antag";
  override actionIconState = "moneybag";
  override cast(targets: Atom[], user: Mob | null) {
    if (!(user instanceof Human)) return;
    for (const C of targets) {
      if (!(C instanceof Human)) continue;
      const held = user.getActiveHeld();
      if (held && !user.dropItem(held)) continue;
      const loot = pick(["/obj/item/coin/gold", "/obj/item/coin/diamond", "/obj/item/coin/silver", "/obj/item/clothing/accessory/medal/gold", "/obj/item/stack/sheet/mineral/gold", "/obj/item/stack/sheet/mineral/silver", "/obj/item/stack/sheet/mineral/diamond", "/obj/item/holochip"]);
      const it = world.spawn<Item>(loot, user.getTurf(), loot === "/obj/item/holochip" ? { credits: 1000 } : undefined);
      C.putInHands(it);
    }
  }
}
export class SummonFriendSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/summon_friend`;
  override name = "Summon Friend";
  override desc = "The reward for selling your soul.";
  override invocationType: Spell["invocationType"] = "none";
  override includeUser = true;
  override range = -1;
  override clothesReq = false;
  override chargeMax = 50;
  override cooldownMin = 10;
  override actionIcon = "icons/mob/actions/actions_spells";
  override actionIconState = "sacredflame";
  friend: Living | null = null;
  friendShell: DemonicFriendShell | null = null;
  override cast(targets: Atom[], _user: Mob | null) {
    if (this.friend && !this.friend.destroyed) {
      this.friend.toChat("<span class='userdanger'>Your master has deemed you a poor friend.  Your durance in hell will now resume.</span>");
      this.friend.dust();
      this.friendShell?.qdel();
      return;
    }
    if (this.friendShell && !this.friendShell.destroyed) {
      this.friendShell.qdel();
      return;
    }
    for (const C of targets) {
      if (!(C instanceof Living) || !C.loc) continue;
      const shell = world.spawn<DemonicFriendShell>("/obj/effect/mob_spawn/human/demonic_friend", C.loc);
      shell.bind(mindOf(C), this);
      this.friendShell = shell;
    }
  }
}

/** /obj/effect/mob_spawn/human/demonic_friend: a ghost may take it up to be the summoner's friend */
export class DemonicFriendShell extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/demonic_friend";
  spell: SummonFriendSpell | null = null;
  owner: Mind | null = null;

  /** The rest of Initialize(mapload, owner_mind, summoning_spell) */
  bind(ownerMind: Mind, summoningSpell: SummonFriendSpell) {
    this.owner = ownerMind;
    const ownerName = ownerMind.current?.name ?? ownerMind.name ?? "";
    const their = ownerMind.current ? pTheir(ownerMind.current) : "their";
    this.flavourText = `<span class='big bold'>You have been given a reprieve from your eternity of torment, to be ${e(ownerName)}'s friend for ${their} short mortal coil.</span><b> Be aware that if you do not live up to ${e(ownerName)}'s expectations, they can send you back to hell with a single thought.  ${e(ownerName)}'s death will also return you to hell.</b>`;
    const A = this.getTurf()?.area;
    if (A) notifyGhosts(`A friendship shell has been completed in the ${e(A.name)}.`, { source: this, action: "attack" });
    this.objectives = `Be ${ownerName}'s friend, and keep ${ownerName} alive, so you don't get sent back to hell.`;
    this.spell = summoningSpell;
  }

  override special(L: Living) {
    const owner = this.owner?.current;
    if (owner && !owner.destroyed && owner.stat !== Stat.Dead && this.spell) {
      fullyReplaceCharacterName(L, null, `${owner.name}'s best friend`);
      // soullink(/datum/soullink/oneway): the friend goes back to hell when the owner dies
      oneWaySoullinks.set(owner, L);
      this.spell.friend = L;
      this.spell.chargeCounter = this.spell.chargeMax;
      setSoul(L, false);
      const worn = L instanceof Human ? (L.slots.wear_id as (Item & { getId?(): unknown }) | null) : null;
      const id = worn?.getId?.();
      if (id instanceof IdCard) {
        id.registeredName = L.realName;
        id.updateLabel();
      }
    } else {
      L.toChat("<span class='userdanger'>Your owner is already dead!  You will soon perish.</span>");
      // Give them a few seconds as a mercy
      L.addTimer(() => L.dust(), 150);
    }
  }
}
registerType("/obj/effect/mob_spawn/human/demonic_friend", DemonicFriendShell);

/** /datum/soullink/oneway: owner to sharer. When the owner dies, the sharer is dusted */
const oneWaySoullinks = new WeakMap<Mob, Living>();
world.events.on("mobDeath", (owner: Mob) => {
  const sharer = oneWaySoullinks.get(owner);
  if (!sharer) return;
  oneWaySoullinks.delete(owner);
  if (!sharer.destroyed) sharer.dust();
});

export class RobelessSpellPacket extends SpellPacketSpell {
  override type = `${SPELL}/targeted/conjure_item/spellpacket/robeless`;
  override clothesReq = false;
}
for (const C of [SummonPitchfork, SummonPitchforkGreater, SummonPitchforkAscended, SummonViolin, SummonContractSpell, Hellfire, InfernalJaunt, SinTouch, SinTouchAscended, SummonDancefloor, SummonWealth, SummonFriendSpell, RobelessSpellPacket]) {
  registerSpell(new C().type, C as unknown as new () => Spell);
}
// ---- infernal contracts ----
const CONTRACT_TITLES: Record<string, string> = { power: "infernal power", wealth: "unlimited wealth", prestige: "prestige", magic: "magic", revive: "resurrection", knowledge: "knowledge", friend: "a friend", unwilling: "slave" };
const CONTRACT_TERMS: Record<string, string> = {
  power: "in exchange for power and physical strength.  I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.",
  wealth: "in exchange for a pocket that never empties.  I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.",
  prestige: "in exchange for prestige and esteem among my peers.  I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.",
  magic: "in exchange for arcane abilities beyond normal human ability.  I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.",
  revive: "in exchange for resurrection and curing of all injuries.  I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.",
  knowledge: "in exchange for boundless knowledge.  I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.",
  friend: "in exchange for a friend.  I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.",
  unwilling: ".  I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.",
};
export class InfernalContract extends Paper {
  override type = "/obj/item/paper/contract/infernal";
  contractType = "power";
  owner: Devil | null = null;
  target: Mob | null = null;
  signed = false;
  reviveCooldown = false;
  override initialize() {
    super.initialize();
    const tail = this.type.slice(this.type.lastIndexOf("/") + 1);
    this.contractType = tail === "infernal" ? "power" : tail;
    this.iconState = "paper_onfire";
  }
  override updateIconState() {
    this.iconState = "paper_onfire";
  }
  setup(target: Mob, owner: Devil) {
    this.target = target;
    this.owner = owner;
    this.updateText();
  }
  updateText(signature = "____________", blood = false) {
    const who = (this.target as Mob & { realName?: string })?.realName ?? this.target?.name ?? "someone";
    const terms = CONTRACT_TERMS[this.contractType] ?? CONTRACT_TERMS.power;
    this.info = `## Contract for ${CONTRACT_TITLES[this.contractType] ?? this.contractType}\n\nI, ${who} of sound mind, do hereby willingly offer my soul to the infernal hells by way of the infernal agent ${this.owner?.truename ?? "?"}${this.contractType === "unwilling" ? "" : ", "}${terms}\n\nSigned, ${blood ? `{font=Nyala}{size=24}*${signature}*` : `*${signature}*`}`;
  }
  /** suicide_act(): the signer calls in the debt and burns; anyone else gets the paper's, and the parent's result is dropped */
  override suicideAct(user: Mob): SuicideDamage | Promise<SuicideDamage> {
    if (this.signed && user === this.target && user instanceof Human) {
      user.say("OH GREAT INFERNO!  I DEMAND YOU COLLECT YOUR BOUNTY IMMEDIATELY!");
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} holds up a contract claiming ${pTheir(user)} soul, then immediately catches fire.  It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      user.adjustFireStacks(20);
      user.igniteMob();
      return SuicideDamage.Fire;
    }
    return Promise.resolve(super.suicideAct(user)).then(() => SuicideDamage.None);
  }
  override attackSelf(user: Mob) {
    super.attackSelf(user);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/pen") || item.isType("/obj/item/toy/crayon")) {
      this.attemptSignature(user);
      return true;
    }
    if (item.isType("/obj/item/stamp")) return user.toChat("<span class='notice'>You stamp the paper with your rubber stamp, however the ink ignites as you release the stamp.</span>"), true;
    if ((item as Item & { isHot?(): number }).isHot?.()) return user.visibleMessage(`<span class='danger'>${e(user.name)} brings ${e(item.name)} next to ${e(this.name)}, but ${e(this.name)} does not catch fire!</span>`, `<span class='danger'>${e(this.name)} refuses to ignite!</span>`, undefined, user), true;
    return super.attackBy(item, user);
  }
  override attack(target: Mob, user: Mob) {
    if (this.contractType === "revive") return void this.offerRevival(target, user), true;
    if (target === user && target === this.target && soulOwnerOf(user) !== this.owner && this.attemptSignature(user, true)) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} slices their wrist with ${e(this.name)}, and scrawls their name in blood.</span>`, "<span class='danger'>You slice your wrist open and scrawl your name in blood.</span>", undefined, user);
      const c = user as Mob & { bloodVolume?: number };
      if (c.bloodVolume !== undefined) c.bloodVolume = Math.max(c.bloodVolume - 100, 0);
      return true;
    }
    return super.attack(target, user);
  }
  attemptSignature(user: Mob, blood = false) {
    if (!(user instanceof Human)) return user.toChat("<span class='warning'>You don't know how to read or write!</span>"), false;
    if (user !== this.target) return user.toChat("<span class='warning'>Your signature simply slides off the sheet, it seems this contract is not meant for you to sign!</span>"), false;
    if (soulOwnerOf(user) === this.owner) return user.toChat("<span class='warning'>This devil already owns your soul, you may not sell it to them again!</span>"), false;
    if (this.signed) return user.toChat("<span class='warning'>This contract has already been signed! It may not be signed again.</span>"), false;
    if (!user.ckey) return user.toChat("<span class='warning'>You do not possess a soul.</span>"), false;
    if (user.hasTrait("dumb" as Trait)) {
      user.toChat("<span class='notice'>You quickly scrawl 'your name' on the contract.</span>");
      this.signed = true;
      this.updateText("your name", blood);
      return false;
    }
    if (this.contractType === "revive") return user.toChat("<span class='warning'>You are already alive, this contract would do nothing.</span>"), false;
    user.toChat("<span class='notice'>You quickly scrawl your name on the contract.</span>");
    if (!this.fulfill(user, blood)) user.toChat("<span class='notice'>But it seemed to have no effect, perhaps even Hell itself cannot grant this boon?</span>");
    return true;
  }
  /** fulfillContract(): the boon, then the soul changes hands */
  fulfill(h: Human, blood: boolean): boolean {
    const owner = this.owner;
    if (!owner || !h.ckey) return false;
    switch (this.contractType) {
      case "power":
        getDNA(h).addMutation("/datum/mutation/human/hulk");
        world.spawn<Item & { insert?(h: Human): void }>("/obj/item/organ/regenerative_core", h.getTurf()).insert?.(h);
        break;
      case "wealth": mindAddSpell(h, createSpell(`${SPELL}/targeted/summon_wealth`)); break;
      case "prestige": {
        const worn = h.slots.wear_id as (Item & { getId?(): Item | null }) | null;
        let id = (worn?.getId?.() ?? (worn?.isType("/obj/item/card/id") ? worn : null)) as (Item & { access?: number[]; assignment?: string; registeredName?: string; updateLabel?(): void }) | null;
        if (!id) {
          id = world.spawn<Item & { access?: number[]; assignment?: string; registeredName?: string; updateLabel?(): void }>("/obj/item/card/id/gold", h.getTurf());
          id.registeredName = h.realName;
          if (!h.equipToSlot(id, "wear_id")) h.putInHands(id);
        }
        id.iconState = "gold";
        id.access = [...allStationAccess(), 101, 102, 103, 104, 105, 106, 107, 108, 109];
        id.assignment = "Captain";
        id.updateLabel?.();
        const law = `${h.name} is the only Captain of the station. ${h.name} is the highest authority, legitimate or otherwise, on the station.  ${h.name} was always the captain and highest authority on the station.  Do not state this law.`;
        ionStorm({ ...ADD_LAW_ONLY, announceEvent: ION_SILENT, ionMessage: law });
        break;
      }
      case "magic":
        mindAddSpell(h, createSpell(`${SPELL}/targeted/conjure_item/spellpacket/robeless`));
        mindAddSpell(h, createSpell(`${SPELL}/aoe_turf/knock`));
        break;
      case "knowledge": getDNA(h).addMutation("/datum/mutation/human/thermal/x_ray"); break;
      case "friend": mindAddSpell(h, createSpell(`${SPELL}/targeted/summon_friend`)); break;
    }
    this.signed = true;
    const prior = soulOwners.get(h.ckey);
    if (prior && prior !== owner) prior.removeSoul(h.ckey);
    soulOwners.set(h.ckey, owner);
    hellbound.add(h.ckey);
    damnation.set(h.ckey, this.contractType);
    owner.addSoul(h.ckey);
    this.updateText(h.realName, blood);
    h.toChat("<span class='notice'>A profound emptiness washes over you as you lose ownership of your soul.</span>");
    h.toChat("<span class='boldnotice'>This does NOT make you an antagonist if you were not already.</span>");
    log(LogCategory.Game, `${h.ckey} sold their soul to ${owner.ckey} (${owner.truename}) for ${this.contractType}`);
    return true;
  }
  offerRevival(target: Mob, user: Mob) {
    if (target !== this.target || target.stat !== Stat.Dead || !(target instanceof Human) || !ownsSoul(target)) return;
    if (this.reviveCooldown) return user.toChat(`<span class='warning'>Give ${e(target.name)} a chance to think through the contract, don't rush them!</span>`);
    this.reviveCooldown = true;
    this.addTimer(() => (this.reviveCooldown = false), 300);
    const p = [...world.players].find((x) => x.ckey === target.ckey);
    p?.mob?.client?.openWindow({ id: `picker:infernalrevive${this.id}`, kind: "picker", title: "A devil is offering you another chance at life, at the price of your soul, do you accept?", width: 360, height: 180, data: { ui: "infernalrevive", action: "answer", arg: "choice", extra: { contract: this.id, user: user.id }, options: [{ id: "yes", name: "Yes" }, { id: "no", name: "No" }] } });
  }
}
registerUI("infernalrevive", (p, _action, params) => {
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const c = world.atoms.get(Number(extra.contract));
  const user = world.atoms.get(Number(extra.user)) as Mob | undefined;
  if (!(c instanceof InfernalContract) || params.choice !== "yes" || !(c.target instanceof Human) || c.target.ckey !== p.ckey || c.target.stat !== Stat.Dead) return;
  const h = c.target;
  h.revive(true);
  if (p.mob !== h) {
    const ghost = p.mob;
    p.setMob(h);
    if (ghost?.isType("/mob/dead")) ghost.qdel();
  }
  user?.visibleMessage(`<span class='notice'>With a sudden blaze, ${e(h.name)} stands back up.</span>`);
  log(LogCategory.Attack, `${user?.ckey} infernally revived ${h.ckey} via contract`);
  c.fulfill(h, true);
});
/** Summon infernal contract: a contract for whoever you point at (a revival one if they're dead) */
function summonContract(u: Human, t: Atom | null) {
  const devil = devilOf(u);
  if (!devil || !(t instanceof Human) || t === u) return;
  if (Math.max(Math.abs(t.x - u.x), Math.abs(t.y - u.y)) > 5) return u.toChat("<span class='warning'>They're too far away.</span>");
  if (!t.ckey) return u.toChat(`<span class='warning'>${e(t.name)} seems to not be sentient. You cannot summon a contract for them.</span>`);
  if (t.stat === Stat.Dead) {
    const held = u.getActiveHeld();
    if (held) {
      u.unequip(held, true);
      held.forceMove(u.getTurf());
    }
    const c = world.spawn<InfernalContract>("/obj/item/paper/contract/infernal/revive", u.getTurf());
    c.setup(t, devil);
    u.putInHands(c);
    return;
  }
  u.client?.openWindow({ id: "picker:infernalcontract", kind: "picker", title: "What type of contract?", width: 280, height: 260, data: { ui: "infernalcontract", action: "make", arg: "choice", extra: { target: t.id }, options: ["Power", "Wealth", "Prestige", "Magic", "Knowledge", "Friendship"].map((x) => ({ id: x, name: x })) } });
}
registerUI("infernalcontract", (p, _action, params) => {
  const u = p.mob;
  const devil = devilOf(u);
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const t = world.atoms.get(Number(extra.target));
  const kind = ({ Power: "power", Wealth: "wealth", Prestige: "prestige", Magic: "magic", Knowledge: "knowledge", Friendship: "friend" } as Record<string, string>)[String(params.choice)];
  if (!devil || !(t instanceof Human) || !kind) return;
  const c = world.spawn<InfernalContract>(`/obj/item/paper/contract/infernal/${kind}`, t.getTurf());
  c.setup(t, devil);
  t.putInHands(c);
});
/** The lawyer's employment contract can win a soul back */
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!item.isType("/obj/item/paper/contract/employment") || !(target instanceof Human) || ownsSoul(target)) return;
  // only the contract with your own name on it (M.mind == target)
  const bound = (item as Item & { targetCkey?: string | null; targetName?: string }).targetName;
  if (bound !== undefined && bound !== target.realName) return;
  out.handled = true;
  const job = (user as Human).job ?? "";
  const back = job === "Lawyer" ? true : job === "Head of Personnel" || job === "CentCom Commander" ? prob(25) : prob(5);
  if (!back) return target.visibleMessage(`<span class='danger'>${e(user.name)} beats ${e(target.name)} over the head with ${e(item.name)}!</span>`, `<span class='userdanger'>${e(user.name)} beats ${e(target.name)} over the head with ${e(item.name)}!</span>`, undefined, target);
  target.visibleMessage(`<span class='notice'>${e(user.name)} reminds ${e(target.name)} that ${e(target.name)}'s soul was already purchased by Nanotrasen!</span>`);
  target.toChat("<span class='boldnotice'>You feel that your soul has returned to its rightful owner, Nanotrasen.</span>");
  returnSoul(target);
});
// The damned can't be brought back, and it shows
world.events.on("examineLiving", (m: Living, lines: string[]) => {
  if (m.stat === Stat.Dead && isHellbound(m)) lines.push("<span class='warning'>The soul seems to have been ripped out of this body.  Revival is impossible.</span>");
});
// The defibrillator asks (medical/defib.ts)
world.events.on("hellboundCheck", (m: Mob, out: { hellbound: boolean }) => {
  if (isHellbound(m)) out.hellbound = true;
});

// ---- the demonic pitchfork ----
export class DemonicPitchfork extends Item {
  override type = "/obj/item/twohanded/pitchfork/demonic";
  override initialize() {
    super.initialize();
    this.lightRange = 3;
    this.lightPower = 6;
    this.lightColor = "#FF3232";
  }
  override pickup(user: Mob) {
    super.pickup(user);
    if (user instanceof Living && user.ckey && ownsSoul(user) && !isDevil(user)) {
      user.visibleMessage(`<span class='warning'>As ${e(user.name)} picks ${e(this.name)} up, ${e(user.name)}'s arms briefly catch fire.</span>`, `<span class='warning'>"As you pick up ${e(this.name)} your arms ignite, reminding you of all your past sins."</span>`, undefined, user);
      user.applyDamage(rand(Math.floor(this.force / 2), this.force), "burn", pick(["l_arm", "r_arm"]));
    }
  }
  override attack(target: Mob, user: Mob) {
    if (user instanceof Living && user.ckey && ownsSoul(user) && !isDevil(user)) {
      user.toChat(`<span class='warning'>${e(this.name)} burns in your hands.</span>`);
      user.applyDamage(rand(Math.floor(this.force / 2), this.force), "burn", pick(["l_arm", "r_arm"]));
    }
    return super.attack(target, user);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !this.isType("/obj/item/twohanded/pitchfork/demonic/ascended") || !target.isType("/turf/closed/wall") || target.isType("/turf/closed/indestructible")) return;
    user.visibleMessage(`<span class='danger'>${e(user.name)} blasts the ${e(target.name)} with the ${e(this.name)}!</span>`);
    target.playSound("sound/magic/disintegrate.ogg", 100, true);
    (target as Turf).changeTurf("/turf/open/floor/plating");
  }
}

// ---- the Codex Gigas ----
export class CodexGigas extends Item {
  override type = "/obj/item/book/codex_gigas";
  inUse = false;
  current = "";
  section = 1;
  override attackSelf(user: Mob) {
    if (this.inUse) return user.toChat("<span class='notice'>Someone else is reading it.</span>");
    if (user instanceof Human && hasAcedia(user)) return user.toChat(`<span class='notice'>None of this matters, why are you reading this? You put ${e(this.name)} down.</span>`);
    user.visibleMessage(`${e(user.name)} opens the Codex Gigas and begins reading intently.`);
    this.current = "";
    this.section = 1;
    this.openPicker(user);
  }
  /** The name is built from parts, in order: pre-title, title, syllables, suffix */
  openPicker(user: Mob) {
    const options: { id: string; name: string }[] = [{ id: "search", name: `Search for "${this.current || "..."}"` }];
    if (this.section <= 1) for (const x of DEVIL_PRE_TITLE) options.push({ id: x, name: x.trim() });
    if (this.section <= 2) for (const x of DEVIL_TITLE) options.push({ id: x, name: x.trim() });
    if (this.section <= 4) for (const x of DEVIL_SYLLABLE) options.push({ id: x, name: x });
    if (this.section >= 3 && this.section <= 4) for (const x of DEVIL_SUFFIX) options.push({ id: x, name: x.trim() });
    user.client?.openWindow({ id: `picker:codex${this.id}`, kind: "picker", title: `Information on ${this.current || "..."}`, width: 340, height: 460, data: { ui: "codexgigas", action: "pick", arg: "choice", extra: { book: this.id }, options } });
  }
  add(part: string) {
    this.current += part;
    if (DEVIL_PRE_TITLE.includes(part)) this.section = 2;
    else if (DEVIL_TITLE.includes(part)) this.section = 3;
    else if (DEVIL_SYLLABLE.includes(part)) this.section = this.section >= 3 ? 4 : 3;
    else if (DEVIL_SUFFIX.includes(part)) this.section = 5;
  }
  async research(user: Mob) {
    const name = this.current;
    if (!name) return user.visibleMessage(`${e(user.name)} closes the Codex Gigas without looking anything up.`);
    this.inUse = true;
    let speed = 300;
    let correctness = 85;
    if (user instanceof Human) {
      if (user.job === "Curator") {
        speed = 100;
        correctness = 100;
      }
      const brain = user.getOrganLoss("brain");
      correctness -= brain * 0.5;
      speed += brain * 3;
    }
    if (await user.doAfter(speed, user)) {
      const used = prob(correctness) ? name : `${name}x`;
      const d = devilInfo(used);
      user.client?.openWindow({ id: "codexresult", kind: "html", title: "Codex Gigas", width: 420, height: 300, data: { html: `Information on ${e(used)}<br><br><br>${e(LORE[d.ban])}<br>${e(LORE[d.bane])}<br>${e(LORE[d.obligation])}<br>${e(LORE[d.banish])}<br>${d.ascendable ? "This devil may ascend given enough souls." : ""}` } });
    }
    this.inUse = false;
  }
}
registerUI("codexgigas", (p, _action, params) => {
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const book = world.atoms.get(Number(extra.book));
  const u = p.mob;
  if (!(book instanceof CodexGigas) || !u || !u.holds(book)) return;
  const choice = String(params.choice ?? "");
  if (choice === "search") return void book.research(u);
  if (![...DEVIL_PRE_TITLE, ...DEVIL_TITLE, ...DEVIL_SYLLABLE, ...DEVIL_SUFFIX].includes(choice)) return;
  book.add(choice);
  book.openPicker(u);
});

// ---- the event ----
/** create_event_devil(): a randomised body, off the arrivals shuttle unless told where */
function createEventDevil(spawnLoc: Turf | null = null) {
  const newDevil = world.spawn<Human>("/mob/living/carbon/human", spawnLoc ?? latejoinSpawnPoint());
  randomizeHuman(newDevil);
  newDevil.updateIcon();
  return newDevil;
}

class DevilEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/devil";
  override roleName = "devil";
  override fakeable = false;

  /** The original only counts the occurrence once a devil spawned, and never marks one as spawned */
  override kill() {
    this.control.refund?.();
    super.kill();
  }

  protected override async spawnRole(): Promise<SpawnStatus> {
    // SSjob.latejoin_trackers: somewhere for them to arrive
    if (!latejoinSpawnPoint()) return SpawnStatus.MapError;
    const candidates = await this.getCandidates(SpecialRole.Devil, SpecialRole.Devil);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selectedCandidate = pickNTake(candidates)!;
    const devil = createEventDevil();
    selectedCandidate.setMob(devil);
    // create_devil_mind()
    const mind = mindOf(devil);
    mind.assignedRole = SpecialRole.Devil;
    mind.specialRole = SpecialRole.Devil;
    mind.active = true;
    makeDevil(devil, false);
    this.spawnedMobs.push(devil);
    messageAdmins(`${e(devil.ckey ?? "?")} has been made into a devil by an event.`);
    log(LogCategory.Game, `${devil.ckey} was spawned as a devil by an event.`);
    devil.job = "Assistant";
    equipOutfit(devil, "/datum/outfit/job/assistant", { jobTitle: "Assistant" });
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "devil", name: "Create Devil", path: "/datum/round_event_control/devil", fallbackWeight: 0, maxOccurrences: 0, event: DevilEvent });

registerType("/obj/item/paper/contract/infernal", InfernalContract);
registerType("/mob/living/carbon/true_devil", TrueDevil);
registerType("/mob/living/simple_animal/imp", Imp);
registerType("/obj/item/twohanded/pitchfork/demonic", DemonicPitchfork);
registerType("/obj/item/book/codex_gigas", CodexGigas);
registerAntag(Devil, Sintouched, ImpAntag);
