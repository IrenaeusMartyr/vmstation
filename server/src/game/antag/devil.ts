// Devils. Ported from modules/antagonists/devil (devil.dm, devil_helpers.dm, true_devil, imp, sintouched),
// game/gamemodes/devil (both modes and the objectives), modules/spells/spell_types/devil.dm and devil_boons.dm,
// modules/paperwork/contract.dm (the infernal contracts), modules/library/lib_codex_gigas.dm and events/devil.dm.
// A devil buys souls with contracts; each soul makes it stronger (a blood lizard at 3, a true devil at 7, an arch
// devil at 12 if it may ascend), it rises again when killed unless the crew completes its banishment, and its
// true name in the Codex Gigas tells the crew what it fears.
import { ionStorm, ADD_LAW_ONLY, ION_SILENT } from "../events/ion_storm";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Living } from "../mobs/living";
import { Human, randomizeHuman } from "../mobs/human";
import { messageAdmins } from "../announce";
import { setSoul } from "../spells/wizard_spells2";
import { Observer, notifyGhosts } from "../mobs/observer";
import { MobSpawn } from "../mob_spawn";
import { fullyReplaceCharacterName } from "../mobs/naming";
import { IdCard } from "../items/items";
import { HostileAnimal } from "../mobs/simple";
import { Paper } from "../items/paperwork";
import { AntagDatum, allAntags, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { Objective } from "./objective";
import { Spell, TargetedSpell, registerSpell, createSpell, mindAddSpell, mindRemoveSpell, spellsOf, TARGET_RANDOM } from "../spells/spell";
import { ConjureItem, FireballSpell, SpellPacketSpell } from "../spells/wizard_spells";
import { SmokeSpread } from "../effects/smoke";
import { antiMagicCheck } from "../combat/anti_magic";
import { registerEvent } from "../events/events";
import { registerUI } from "../ui";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { landmarks, equipOutfit, spawnPointFor } from "../jobs";
import { getDNA } from "../genetics/dna";
import { allStationAccess } from "../access";
import { SSshuttle } from "../shuttle/emergency";
import { log, LogCategory } from "../../log";
import { pick, pickNTake, prob, pTheir, rand, shuffle } from "../util";
import { mindOf, type Mind } from "../mind";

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
enum Form { Basic, BloodLizard, True, Arch }

/** The codex's knowledge: real devils and the made-up ones the codex invents for wrong names (GLOB.allDevils) */
interface DevilInfo { truename: string; ban: string; bane: string; obligation: string; banish: string; ascendable: boolean }
const allDevils = new Map<string, DevilInfo>();
export function devilInfo(name: string): DevilInfo {
  const key = name.toLowerCase();
  let d = allDevils.get(key);
  if (!d) allDevils.set(key, (d = { truename: name, ban: pick(BANS), bane: pick(BANES), obligation: pick(OBLIGATIONS), banish: pick(BANISHES), ascendable: prob(25) }));
  return d;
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
  truename = randomDevilName();

  override antagListingName(): string {
    return `${super.antagListingName()}(${escapeHtml(this.truename)})`;
  }
  obligation = pick(OBLIGATIONS);
  ban = pick(BANS);
  bane = pick(BANES);
  banish = pick(BANISHES);
  souls = new Set<string>();
  reviveNumber = 0;
  form = Form.Basic;
  ascendable = false;
  /** The current body may be a true devil wearing the human inside */
  get mob(): Living | null {
    const current = this.current;
    return current instanceof Living ? current : null;
  }
  disruptedUntil = 0;
  get soulValue() {
    return this.souls.size - this.reviveNumber;
  }
  override onGain() {
    allDevils.set(this.truename.toLowerCase(), this);
    const h = this.body!;
    if (h.job === "Clown") {
      h.toChat("<span class='notice'>Your infernal nature has allowed you to overcome your clownishness.</span>");
      h.traits.delete(Trait.Clumsy);
    }
    h.grantAllLanguages();
    this.giveSpells();
    world.events.emit("devilGained", h, this);
    super.onGain();
  }
  override greet() {
    const m = this.mob;
    if (!m) return;
    m.toChat(`<span class='warning'><b>You remember your link to the infernal.  You are ${e(this.truename)}, an agent of hell, a devil.  And you were sent to the plane of creation for a reason.  A greater purpose.  Convince the crew to sin, and embroil yourself in their deepest fears.</b></span>`);
    m.toChat("<span class='warning'><b>However, your infernal form is not without weaknesses.</b></span>");
    m.toChat("You may not use violence to coerce someone into selling their soul.");
    m.toChat("You may not directly and knowingly physically harm a devil, other than yourself.");
    for (const k of [this.bane, this.ban, this.obligation, this.banish]) m.toChat(e(LAW[k]));
    m.toChat("<span class='warning'>Remember, the crew can research your weaknesses if they find out your devil name.</span><br>");
    this.objectives.forEach((o, i) => m.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanationText)}`));
  }
  override roundendReport() {
    const parts = [super.roundendReport(), `The devil's true name is: ${e(this.truename)}`, "The devil's bans were:"];
    for (const k of [this.ban, this.bane, this.obligation, this.banish]) parts.push(`&nbsp;&nbsp;&nbsp;&nbsp;${e(LORE[k])}`);
    return parts.join("<br>");
  }
  // ---- spells for each form ----
  giveSpells() {
    const m = this.mob;
    if (!(m instanceof Human)) return;
    for (const s of DEVIL_SPELLS) mindRemoveSpell(m, s);
    const give = (path: string) => mindAddSpell(m, createSpell(path));
    give(`${SPELL}/targeted/summon_contract`);
    if (this.obligation === "fiddle") give(`${SPELL}/targeted/conjure_item/violin`);
    else if (this.obligation === "danceoff") give(`${SPELL}/targeted/summon_dancefloor`);
    const v = this.soulValue;
    if (v >= ARCH_THRESHOLD && this.ascendable) [`${SPELL}/targeted/conjure_item/summon_pitchfork/ascended`, `${SPELL}/targeted/sintouch/ascended`].forEach(give);
    else if (v >= TRUE_THRESHOLD) [`${SPELL}/targeted/conjure_item/summon_pitchfork/greater`, `${SPELL}/aimed/fireball/hellish`, `${SPELL}/targeted/infernal_jaunt`, `${SPELL}/targeted/sintouch`].forEach(give);
    else if (v >= BLOOD_THRESHOLD) [`${SPELL}/targeted/conjure_item/summon_pitchfork`, `${SPELL}/aimed/fireball/hellish`, `${SPELL}/targeted/infernal_jaunt`].forEach(give);
    else if (v >= 0) [`${SPELL}/aimed/fireball/hellish`, `${SPELL}/targeted/conjure_item/summon_pitchfork`].forEach(give);
  }
  addSoul(ckey: string) {
    if (this.souls.has(ckey)) return;
    this.souls.add(ckey);
    const m = this.mob;
    if (m) {
      (m as Living & { nutrition?: number }).nutrition = 550;
      m.toChat("<span class='warning'>You feel satiated as you received a new soul.</span>");
    }
    switch (this.soulValue) {
      case 0:
        m?.toChat("<span class='warning'>Your hellish powers have been restored.</span>");
        this.giveSpells();
        break;
      case BLOOD_THRESHOLD: void this.becomeBloodLizard(); break;
      case TRUE_THRESHOLD: void this.becomeTrueDevil(); break;
      case ARCH_THRESHOLD: void this.becomeArchDevil(); break;
    }
  }
  removeSoul(ckey: string) {
    if (!this.souls.delete(ckey)) return;
    this.checkRegression();
    this.mob?.toChat("<span class='warning'>You feel as though a soul has slipped from your grasp.</span>");
  }
  checkRegression() {
    if (this.form === Form.Arch) return;
    if (this.form === Form.True && this.soulValue < TRUE_THRESHOLD) this.regressBloodLizard();
    if (this.form === Form.BloodLizard && this.soulValue < BLOOD_THRESHOLD) this.regressHumanoid();
    if (this.soulValue < 0) {
      this.giveSpells();
      this.mob?.toChat("<span class='warning'>As punishment for your failures, all of your powers except contract creation have been revoked.</span>");
    }
  }
  regressHumanoid() {
    const m = this.mob;
    m?.toChat("<span class='warning'>Your powers weaken, have more contracts be signed to regain power.</span>");
    if (m instanceof Human) {
      m.setSpecies("human");
      m.mutantColor = null;
    }
    this.form = Form.Basic;
    this.giveSpells();
  }
  regressBloodLizard() {
    const d = this.mob;
    if (!(d instanceof TrueDevil) || !d.oldform) return;
    d.toChat("<span class='warning'>Your powers weaken, have more contracts be signed to regain power.</span>");
    const old = d.oldform;
    old.forceMove(d.getTurf());
    this.owner?.transferTo(old);
    d.oldform = null;
    d.qdel();
    this.form = Form.BloodLizard;
    this.giveSpells();
  }
  async becomeBloodLizard() {
    this.mob?.toChat("<span class='warning'>You feel as though your humanoid form is about to shed.  You will soon turn into a blood lizard.</span>");
    await wait(50);
    const m = this.mob;
    if (m instanceof Human) {
      m.setSpecies("lizard");
      m.underwear = m.undershirt = m.socks = "Nude";
      m.mutantColor = "#551111";
      m.updateIcon();
    } else if (m) m.color = "#501010";
    this.form = Form.BloodLizard;
    this.giveSpells();
  }
  async becomeTrueDevil() {
    this.mob?.toChat("<span class='warning'>You feel as though your current form is about to shed.  You will soon turn into a true devil.</span>");
    await wait(50);
    const old = this.mob;
    if (!(old instanceof Human) || old instanceof TrueDevil) return;
    const t = old.getTurf();
    if (!t) return;
    const d = world.spawn<TrueDevil>("/mob/living/carbon/true_devil", t);
    d.oldform = old;
    d.devil = this;
    old.forceMove(d);
    this.owner?.transferTo(d);
    d.name = d.realName = this.truename;
    this.form = Form.True;
    this.giveSpells();
  }
  async becomeArchDevil() {
    if (!this.ascendable) return;
    const d = this.mob;
    if (!(d instanceof TrueDevil)) return;
    d.toChat("<span class='warning'>You feel as though your form is about to ascend.</span>");
    await wait(50);
    if (d.destroyed) return;
    d.visibleMessage(`<span class='warning'>${e(d.name)}'s skin begins to erupt with spikes.</span>`, "<span class='warning'>Your flesh begins creating a shield around yourself.</span>", undefined, d);
    await wait(100);
    if (d.destroyed) return;
    d.visibleMessage(`<span class='warning'>The horns on ${e(d.name)}'s head slowly grow and elongate.</span>`, "<span class='warning'>Your body continues to mutate. Your telepathic abilities grow.</span>", undefined, d);
    await wait(90);
    if (d.destroyed) return;
    d.visibleMessage(`<span class='warning'>${e(d.name)}'s body begins to violently stretch and contort.</span>`, "<span class='warning'>You begin to rend apart the final barriers to ultimate power.</span>", undefined, d);
    await wait(40);
    d.toChat("<i><b>Yes!</b></i>");
    await wait(10);
    d.toChat("<i><b><span class='big'>YES!!</span></b></i>");
    await wait(10);
    d.toChat("<i><b><span class='reallybig'>YE--</span></b></i>");
    for (const p of world.players) {
      p.mob?.toChat("<font size=5><span class='danger'><b>\"SLOTH, WRATH, GLUTTONY, ACEDIA, ENVY, GREED, PRIDE! FIRES OF HELL AWAKEN!!\"</b></span></font>");
      p.sendSound({ file: "sound/hallucinations/veryfar_noise.ogg", volume: 100 });
    }
    this.giveSpells();
    d.convertToArchdevil();
    unjaunt(d);
    const area = d.getTurf()?.area;
    for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>An arch devil has ascended in ${e(area?.name ?? "somewhere")}. Reach out to the devil to be given a new shell for your soul.</span>`);
    await wait(50);
    if (!devilAscended) SSshuttle.call("An arch devil has ascended.", "the infernal");
    devilAscended++;
    this.form = Form.Arch;
  }
  // ---- death and resurrection ----
  async beginResurrectionCheck(body: Living) {
    if (this.soulValue <= 0) return this.mob?.toChat("<span class='userdanger'>Your hellish powers are too weak to resurrect yourself.</span>");
    this.mob?.toChat("<span class='userdanger'>Your body has been damaged to the point that you may no longer use it.  At the cost of some of your power, you will return to life soon.  Remain in your body.</span>");
    await wait(DEVIL_RESURRECT_TIME);
    if (body.stat !== Stat.Dead && !body.destroyed) return this.mob?.toChat("<span class='danger'> You seem to have resurrected without your hellish powers.</span>");
    if (this.soulValue <= 0) return this.mob?.toChat("<span class='userdanger'>Unfortunately, the power that stemmed from your contracts has been extinguished.  You no longer have enough power to resurrect.</span>");
    if (this.checkBanishment(body)) return this.mob?.toChat("<span class='userdanger'>Unfortunately, the mortals have finished a ritual that prevents your resurrection.</span>");
    this.mob?.toChat("<span class='userdanger'>WE LIVE AGAIN!</span>");
    this.hellishResurrection(body);
  }
  checkBanishment(body: Living) {
    const reagents = (body as Living & { reagents?: { has(p: string): boolean } }).reagents;
    const here = body.getTurf();
    switch (this.banish) {
      case "water": return !!reagents?.has("/datum/reagent/water/holywater");
      case "coffin": return !!body.loc?.isType("/obj/structure/closet/crate/coffin");
      case "formaldehyde": return !!reagents?.has("/datum/reagent/toxin/formaldehyde");
      case "runes": return !!here?.contents.some((c) => c.isType("/obj/effect/decal/cleanable/crayon") && c.name === "rune");
      case "candles": {
        if (!here) return false;
        let n = 0;
        for (const t of world.turfsInRange(here, 1)) for (const c of t.contents) if (c.isType("/obj/item/candle") && (c as Atom & { lit?: boolean }).lit) n++;
        return n >= 4;
      }
      case "destruction": return body.destroyed;
      case "funeral":
        if (body instanceof Human && body.slots.w_uniform?.isType("/obj/item/clothing/under/misc/burial")) return true;
        return !!here?.contents.some((c) => c.isType("/obj/item/clothing/under/misc/burial"));
    }
    return false;
  }
  hellishResurrection(body: Living) {
    log(LogCategory.Admin, `${this.ckey} (true name is: ${this.truename}) is resurrecting using hellish energy.`);
    if (this.soulValue < ARCH_THRESHOLD || !this.ascendable) this.reviveNumber += LOSS_PER_DEATH;
    if (!body.destroyed) {
      body.revive(true);
      unjaunt(body);
      if (body instanceof TrueDevil && body.oldform) body.oldform.revive(true);
    }
    if (body.destroyed || body.stat === Stat.Dead) this.createNewBody();
    this.checkRegression();
  }
  createNewBody() {
    const spot = pick(landmarks("/obj/effect/landmark/blobstart"))?.getTurf();
    const player = [...world.players].find((p) => p.ckey === this.ckey);
    if (!spot || !player) return void log(LogCategory.Admin, `${this.ckey}'s devil resurrection failed.`);
    const h = world.spawn<Human>("/mob/living/carbon/human", spot);
    h.realName = h.name = this.body?.realName ?? this.truename;
    for (const [path, slot] of [["/obj/item/clothing/under/rank/civilian/lawyer/black", "w_uniform"], ["/obj/item/clothing/shoes/laceup", "shoes"], ["/obj/item/pen", "l_store"]] as const) h.equipToSlot(world.spawn<Item>(path, spot), slot, true);
    h.putInHands(world.spawn<Item>("/obj/item/storage/briefcase", spot));
    const old = player.mob;
    this.owner?.transferTo(h, true);
    if (old?.isType("/mob/dead")) old.qdel();
    h.grantAllLanguages();
    if (this.soulValue >= BLOOD_THRESHOLD) {
      h.setSpecies("lizard");
      h.mutantColor = "#551111";
      this.form = Form.BloodLizard;
      if (this.soulValue >= TRUE_THRESHOLD) {
        void this.becomeTrueDevil().then(() => {
          if (this.soulValue >= ARCH_THRESHOLD && this.ascendable && this.mob instanceof TrueDevil) this.mob.convertToArchdevil();
        });
      }
    } else this.form = Form.Basic;
    this.giveSpells();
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
// A devil's body falls; it may rise again
world.events.on("mobDeath", (m: Mob) => {
  const d = devilOf(m);
  if (d && m instanceof Living && d.mob === m) void d.beginResurrectionCheck(m);
});

// ---- banes ----
// check_devil_bane_multiplier(): white clothes, toolboxes and the harvest hit harder
world.events.on("meleeHit", (target: Mob, item: Item, user: Mob, zone: string) => {
  const d = devilOf(target);
  if (!d || !(target instanceof Living)) return;
  const out = { damage: item.force };
  if (d.bane === "whiteclothes" && user instanceof Human) {
    const u = user.slots.w_uniform;
    const mult = !u ? 0 : u.isType("/obj/item/clothing/under/color/white") ? 2 : u.isType("/obj/item/clothing/under/suit/white") ? 0.5 : ["/obj/item/clothing/under/rank/civilian/bartender", "/obj/item/clothing/under/rank/civilian/chef", "/obj/item/clothing/under/rank/engineering/chief_engineer", "/obj/item/clothing/under/rank/rnd/scientist", "/obj/item/clothing/under/rank/medical", "/obj/item/clothing/under/rank/security/detective", "/obj/item/clothing/under/misc/burial"].some((p) => u.isType(p)) ? 1 : 0;
    if (mult) {
      target.visibleMessage(`<span class='warning'>${e(target.name)} seems to have been harmed by the purity of ${e(user.name)}'s clothes.</span>`, "<span class='notice'>Unsullied white clothing is disrupting your form.</span>", undefined, target);
      out.damage *= mult + 1;
    }
  } else if (d.bane === "toolbox" && item.isType("/obj/item/storage/toolbox")) {
    target.visibleMessage(`<span class='warning'>The ${e(item.name)} seems unusually robust this time.</span>`, `<span class='notice'>The ${e(item.name)} is your unmaking!</span>`, undefined, target);
    out.damage *= 2.5;
  } else if (d.bane === "harvest" && item.isType("/obj/item/reagent_containers/food/snacks/grown")) {
    target.visibleMessage("<span class='warning'>The spirits of the harvest aid in the exorcism.</span>", "<span class='notice'>The harvest spirits are harming you.</span>", undefined, target);
    (target as Living).paralyze(40);
    item.qdel();
    out.damage *= 2;
  }
  // The weapon already hit once; the bane adds the rest
  if (out.damage > item.force) target.applyDamage(out.damage - item.force, item.damtype === "fire" ? "burn" : "brute", zone);
});
// Iron poisons, silver burns, salt disrupts spells
world.events.on("metabolize", (m: Mob) => {
  const d = devilOf(m);
  if (!d || !(m instanceof Human)) return;
  if (d.bane === "iron" && m.reagents.has("/datum/reagent/iron")) m.adjustToxLoss(2);
  if (d.bane === "silver" && m.reagents.has("/datum/reagent/silver")) m.adjustFireLoss(3);
  if (d.bane === "salt" && m.reagents.has("/datum/reagent/consumable/sodiumchloride")) disruptSpells(m, 500);
});
// carbon/flash_act(): bright light puts a light-bane devil's spells back on cooldown (disrupt_spells(-500), or 0 when
// the eyes were just protected enough)
world.events.on("eyesFlashed", (m: Mob, _damage: number, delay: number) => {
  if (hasBane(m, "light") && m instanceof Human) disruptSpells(m, delay);
});
/** disrupt_spells(): every spell back to cooldown */
export function disruptSpells(h: Human, ds: number) {
  for (const S of spellsOf(h).mind) {
    S.chargeCounter = ds;
    S.updateButtonIcon();
    queueMicrotask(() => S.startRecharge());
  }
  h.toChat("<span class='warning'>You feel your infernal powers sputter out!</span>");
}

// ---- the true devil ----
export class TrueDevil extends Human {
  /** flash_act(): flashes don't stop a true devil, unless light is its bane */
  override flashAct(intensity = 1, overrideBlindnessCheck = false, affectSilicon = false, visual = false): boolean {
    if (hasBane(this, "light")) {
      disruptSpells(this, -500);
      return super.flashAct(intensity, overrideBlindnessCheck, affectSilicon, visual);
    }
    return false;
  }
  /** soundbang_act() and get_ear_protection() */
  override soundbangAct() {
    return 0;
  }
  override getEarProtection() {
    return 2;
  }
  override type = "/mob/living/carbon/true_devil";
  oldform: Human | null = null;
  devil: Devil | null = null;
  ascended = false;
  override initialize() {
    super.initialize();
    this.maxHealth = 350;
    this.health = 350;
    this.icon = "icons/mob/32x64";
    this.iconState = "true_devil";
    this.traits.add(Trait.ResistHeat);
    this.traits.add(Trait.NoFire);
    this.grantAllLanguages();
  }
  override buildOverlays(): Overlay[] {
    return [];
  }
  override updateIconState() {
    this.icon = "icons/mob/32x64";
    this.iconState = this.ascended ? "arch_devil" : "true_devil";
  }
  convertToArchdevil() {
    this.maxHealth = 500;
    this.ascended = true;
    this.revive(true);
    this.updateIcon();
  }
  override examine(user: Mob) {
    const out = [`<span class='info'>*---------*<br>This is <b>${e(this.name)}</b>!`];
    for (const it of this.held) if (it) out.push(`It is holding ${e(it.name)}.`);
    if (!this.client && this.stat !== Stat.Dead) out.push("The devil seems to be in deep contemplation.");
    if (this.stat === Stat.Dead) out.push("<span class='deadsay'>The hellfire seems to have been extinguished, for now at least.</span>");
    else if (this.health < this.maxHealth / 10) out.push("<span class='warning'>You can see hellfire inside its gaping wounds.</span>");
    else if (this.health < this.maxHealth / 2) out.push("<span class='warning'>You can see hellfire inside its wounds.</span>");
    out.push("*---------*</span>");
    void user;
    return out;
  }
  /** Ghosts who sold their soul to it (or anyone, once it ascends) become imps */
  override attackGhost(user: Mob) {
    if (!(user instanceof Observer)) return false;
    if (!this.ascended && soulOwnerOf(user) !== this.devil) return false;
    const t = this.getTurf();
    if (!t) return true;
    const imp = world.spawn<Living>("/mob/living/simple_animal/imp", t);
    const p = [...world.players].find((pl) => pl.mob === user);
    p?.setMob(imp);
    user.qdel();
    imp.toChat("<span class='big bold'>You are an imp,</span><b> a mischievous creature from hell. You are the lowest rank on the hellish totem pole  Though you are not obligated to help, perhaps by aiding a higher ranking devil, you might just get a promotion.  However, you are incapable of intentionally harming a fellow devil.</b>");
    imp.toChat("<b>Objective #1</b>: Try to get a promotion to a higher devilic rank.");
    return true;
  }
}
world.events.on("resist", (m: Mob, out: { handled: boolean }) => {
  if (!(m instanceof TrueDevil) || !m.handcuffed) return;
  out.handled = true;
  const cuffs = m.handcuffed;
  m.unequip(cuffs, true);
  cuffs.forceMove(m.getTurf());
  m.visibleMessage(`<span class='warning'>${e(m.name)} easily breaks out of their handcuffs!</span>`, "<span class='notice'>With just a thought your handcuffs fall off.</span>", undefined, m);
});
export class Imp extends HostileAnimal {
  override type = "/mob/living/simple_animal/imp";
  override initialize() {
    super.initialize();
    this.faction = ["hell"];
    this.atmosRequirements = null;
    this.minbodytemp = 250;
    this.maxbodytemp = Infinity;
    this.delOnDeath = 1;
    this.bloodcrawl = 2;
  }
}

// ---- the sintouched ----
const SINS: Record<string, string> = {
  gluttony: "Everything is so delicious. Go eat everything.",
  greed: "You want MORE, more money, more wealth, more riches.  Go get it, but don't hurt people for it.",
  sloth: "You just get tired randomly.  Go take a nap at a time that would inconvenience other people.",
  wrath: "What have your coworkers ever done for you? Don't offer to help them in any matter, and refuse if asked.",
  envy: "Why should you be stuck with your rank? Show everyone you can do other jobs too, and don't let anyone stop you, least of all because you aren't trained for it.",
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
    this.objectives.forEach((o, i) => this.body?.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanationText)}`));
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
const jaunters = new WeakSet<Living>();
function unjaunt(m: Living) {
  if (!jaunters.delete(m)) return;
  m.invisibility = 0;
  m.density = true;
  m.traits.delete(Trait.Jaunting);
}
function nearSigner(m: Living) {
  if (m.getTurf()?.area.isType("/area/shuttle")) return true;
  for (const x of world.mobsInView(m, 2)) if (x !== m && x instanceof Living && x.ckey && ownsSoul(x) && Math.max(Math.abs(x.x - m.x), Math.abs(x.y - m.y)) <= 2) return true;
  return false;
}
async function infernalJaunt(u: Human) {
  if (jaunters.has(u)) {
    if (!nearSigner(u)) return u.toChat("<span class='warning'>You can only re-appear near a potential signer.</span>");
    u.toChat("<span class='warning'>You are now phasing in.</span>");
    if (!(await u.doAfter(150, u, { needHands: false, ignoreMove: true })) || !nearSigner(u)) return u.toChat("<span class='warning'>You are no longer near a potential signer.</span>");
    unjaunt(u);
    u.visibleMessage(`<span class='warning'><B>${e(u.name)} appears in a fiery blaze!</B></span>`);
    u.playSound("sound/magic/exit_blood.ogg", 100, true, -1);
    return;
  }
  u.toChat("<span class='warning'>You begin to phase back into sinful flames.</span>");
  if (!(await u.doAfter(150, u, { needHands: false }))) return u.toChat("<span class='warning'>You must remain still while exiting.</span>");
  u.visibleMessage(`<span class='warning'>${e(u.name)} disappears in a flashfire!</span>`);
  u.playSound("sound/magic/enter_blood.ogg", 100, true, -1);
  (u as Human & { extinguish?(): void }).extinguish?.();
  jaunters.add(u);
  u.invisibility = 60;
  u.density = false;
  u.traits.add(Trait.Jaunting);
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
    if (!(user instanceof Human)) return void this.revertCast(user);
    void infernalJaunt(user).then(() => this.startRecharge());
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
world.events.on("defibCheck", (m: Living, out: { reason: string | null }) => {
  if (isHellbound(m)) out.reason = "Resuscitation failed - Patient's soul has been claimed. Further attempts futile.";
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
      const brain = (user as Human & { brainLoss?: number }).brainLoss ?? 0;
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
  const newDevil = world.spawn<Human>("/mob/living/carbon/human", spawnLoc ?? spawnPointFor("Assistant", true));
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
    if (!spawnPointFor("Assistant", true)) return SpawnStatus.MapError;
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
registerAntag(Devil, Sintouched);
