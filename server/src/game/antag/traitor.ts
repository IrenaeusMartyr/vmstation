// Traitors, ported from modules/antagonists/traitor/datum_traitor.dm and mind.equip_traitor(). A human traitor gets
// an uplink hidden in their PDA, radio or pen; a traitor AI gets law zero and the malfunction modules.
import { escapeHtml } from "../../engine/atom";
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Human } from "../mobs/human";
import { AI } from "../mobs/silicon";
import type { Pda } from "../items/pda";
import { isPda } from "../pda_messenger";
import { Pen } from "../items/pens";
import { Radio } from "../radio";
import { equipInOneOfSlots, SLOT_IN_BACKPACK } from "../items/storage";
import { getDNA, hasDNA } from "../genetics/dna";
import { addHeardSpeechMarker } from "../hearing";
import { AntagDatum, HijackStance, printPlayer, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { addMalfPicker, removeMalfPicker } from "./malf";
import {
  AssassinateObjective,
  BackstabObjective,
  BlockObjective,
  DestroyObjective,
  DownloadObjective,
  EscapeObjective,
  ExchangeFaction,
  ExchangeObjective,
  ExistObjective,
  HijackObjective,
  MaroonObjective,
  MartyrObjective,
  ProtectObjective,
  PurgeObjective,
  RobotArmyObjective,
  StealObjective,
  SurviveObjective,
  activeAIs,
  type Objective,
} from "./objective";
import { SpecialRole } from "./roles";
import type { ContractorData } from "./contractor";
import { highlightCodewords, syndicateCodePhrase, syndicateCodeResponse } from "./codewords";
import { gameOptions } from "../gamemodes/game_options";
import { joinedPlayerCount } from "../gamemodes/round_state";
import { SSticker } from "../ticker";
import { addUplink, type Uplink } from "../uplink/uplink";
import { purchaseLogOf } from "../uplink/purchase_log";
import { prob, rand } from "../util";
import { UplinkSpawnLoc } from "../../net/player";
import { mindOf, type Mind } from "../mind";

const e = escapeHtml;
const CLOWN_MUTATION = "/datum/mutation/human/clumsy";
/** The jobs that already know too much to be sent to download research */
const RESEARCH_JOBS = ["Research Director", "Scientist", "Roboticist"];
/** SSticker.mode.traitors.len at which two traitors are set up to trade documents */
const EXCHANGE_TRAITOR_COUNT = 8;

/** TRAITOR_HUMAN and TRAITOR_AI */
export enum TraitorKind {
  Human = "human",
  Ai = "AI",
}

/** /datum/antagonist/traitor */
export class Traitor extends AntagDatum {
  override type = "/datum/antagonist/traitor";
  override name = "Traitor";
  override roundendCategory = "traitors";
  override jobRank = SpecialRole.Traitor;
  protected override antagMoodlet = "focused";
  override canHijack = HijackStance.Hijacker;
  specialRole: string = SpecialRole.Traitor;
  employer = "The Syndicate";
  giveObjectives = true;
  shouldGiveCodewords = true;
  shouldEquip = true;
  /** Set on initial assignment */
  traitorKind = TraitorKind.Human;
  /** The contracts, payments and hub, once they log into a contract uplink */
  contractor: ContractorData | null = null;

  override onGain(): void {
    const owner = this.owner;
    if (!owner) return;
    if (owner.current instanceof AI) this.traitorKind = TraitorKind.Ai;
    SSticker.mode?.traitors.push(owner);
    owner.specialRole = this.specialRole;
    if (this.giveObjectives) this.forgeTraitorObjectives();
    this.finalizeTraitor();
    super.onGain();
  }

  /** apply_innate_effects(): the hidden traitor HUD on the mind's body; clowns train out of their clumsiness; the AI can hack */
  override applyInnateEffects(mobOverride: Mob | null = null): void {
    joinAntagHud(AntagHudKind.Traitor, this.owner?.current ?? null, "traitor");
    const current = mobOverride ?? this.owner?.current;
    if (this.owner?.assignedRole === "Clown" && current instanceof Human && hasDNA(current)) {
      if (!this.silent) current.toChat("Your training has allowed you to overcome your clownish nature, allowing you to wield weapons without harming yourself.");
      getDNA(current).removeMutation(CLOWN_MUTATION);
    }
    if (current instanceof AI && this.traitorKind === TraitorKind.Ai) current.hackSoftware = true;
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    leaveAntagHud(AntagHudKind.Traitor, this.owner?.current ?? null);
    const current = mobOverride ?? this.owner?.current;
    if (this.owner?.assignedRole === "Clown" && current instanceof Human && hasDNA(current)) getDNA(current).addMutation(CLOWN_MUTATION);
    if (current instanceof AI && this.traitorKind === TraitorKind.Ai) current.hackSoftware = false;
  }

  override onRemoval(): void {
    const owner = this.owner;
    // The malfunction powers go
    if (this.traitorKind === TraitorKind.Ai && owner?.current instanceof AI) {
      owner.current.setZerothLaw("");
      removeMalfPicker(owner.current);
    }
    const traitors = SSticker.mode?.traitors;
    if (owner && traitors?.includes(owner)) traitors.splice(traitors.indexOf(owner), 1);
    if (!this.silent && owner?.current) owner.current.toChat(`<span class='userdanger'> You are no longer the ${e(this.specialRole)}! </span>`);
    if (owner) owner.specialRole = null;
    super.onRemoval();
  }

  /** forge_traitor_objectives() */
  protected forgeTraitorObjectives(): void {
    if (this.traitorKind === TraitorKind.Ai) this.forgeAiObjectives();
    else this.forgeHumanObjectives();
  }

  /** forge_human_objectives(): targets, maybe a document exchange, then hijack, martyrdom or escape */
  private forgeHumanObjectives(): void {
    // Less murderboning on low population
    const isHijacker = joinedPlayerCount() >= 30 && prob(10);
    const martyrChance = prob(20);
    // Hijacking counts towards the number of objectives
    let objectiveCount = isHijacker ? 1 : 0;
    const mode = SSticker.mode;
    // Set up an exchange if there are enough traitors
    if (mode && !mode.exchangeBlue && !mode.exchangeBlocked && mode.traitors.length >= EXCHANGE_TRAITOR_COUNT) {
      if (!mode.exchangeRed) mode.exchangeRed = this.owner;
      else {
        mode.exchangeBlue = this.owner;
        assignExchangeRole(mode.exchangeRed);
        assignExchangeRole(mode.exchangeBlue);
      }
      // The exchange counts towards the number of objectives
      objectiveCount++;
    }
    const toa = gameOptions.traitorObjectivesAmount;
    for (let i = objectiveCount; i < toa; i++) this.forgeSingleObjective();
    // Not if it would go over the configured number of objectives
    if (isHijacker && objectiveCount <= toa && !this.objectives.some((O) => O instanceof HijackObjective)) {
      this.objectives.push(new HijackObjective(this.owner));
      return;
    }
    // You can't succeed in stealing if you're dead
    if (this.objectives.every((O) => O.martyrCompatible) && martyrChance) {
      this.objectives.push(new MartyrObjective(this.owner));
      return;
    }
    if (!this.objectives.some((O) => O instanceof EscapeObjective)) this.objectives.push(new EscapeObjective(this.owner));
  }

  /** forge_ai_objectives() */
  private forgeAiObjectives(): void {
    let objectiveCount = 0;
    if (prob(30)) objectiveCount += this.forgeSingleObjective();
    for (let i = objectiveCount; i < gameOptions.traitorObjectivesAmount; i++) {
      const kill = new AssassinateObjective(this.owner);
      kill.findTarget();
      this.objectives.push(kill);
    }
    this.objectives.push(new ExistObjective(this.owner));
  }

  /** forge_single_objective(): how many objectives were added */
  protected forgeSingleObjective(): number {
    return this.traitorKind === TraitorKind.Ai ? this.forgeSingleAiObjective() : this.forgeSingleHumanObjective();
  }

  /** forge_single_human_objective() */
  private forgeSingleHumanObjective(): number {
    if (prob(50)) {
      let objective: Objective;
      if (activeAIs().length && prob(100 / Math.max(1, joinedPlayerCount()))) objective = new DestroyObjective(this.owner);
      else if (prob(30)) objective = new MaroonObjective(this.owner);
      else objective = new AssassinateObjective(this.owner);
      objective.findTarget();
      this.objectives.push(objective);
      return 1;
    }
    if (prob(15) && !this.objectives.some((O) => O instanceof DownloadObjective) && !RESEARCH_JOBS.includes(this.owner?.assignedRole ?? "")) {
      const download = new DownloadObjective(this.owner);
      download.genAmountGoal();
      this.objectives.push(download);
      return 1;
    }
    const steal = new StealObjective(this.owner);
    steal.findTarget();
    this.objectives.push(steal);
    return 1;
  }

  /** forge_single_AI_objective() */
  private forgeSingleAiObjective(): number {
    switch (rand(1, 4)) {
      case 1:
        this.objectives.push(new BlockObjective(this.owner));
        return 1;
      case 2:
        this.objectives.push(new PurgeObjective(this.owner));
        return 1;
      case 3:
        this.objectives.push(new RobotArmyObjective(this.owner));
        return 1;
      default: {
        // Protect and strand a target
        const yandereOne = new ProtectObjective(this.owner);
        this.objectives.push(yandereOne);
        yandereOne.findTarget();
        const yandereTwo = new MaroonObjective(this.owner);
        yandereTwo.target = yandereOne.target;
        // Normally called in find_target()
        yandereTwo.updateExplanationText();
        this.objectives.push(yandereTwo);
        return 2;
      }
    }
  }

  /** replace_escape_objective(): the escape objectives give way to martyrdom */
  protected replaceEscapeObjective(): void {
    if (!this.owner || !this.objectives.length) return;
    this.objectives = this.objectives.filter((O) => !(O instanceof EscapeObjective || O instanceof SurviveObjective));
    this.objectives.push(new MartyrObjective(this.owner));
  }

  /** reinstate_escape_objective(): martyrdom is off again */
  protected reinstateEscapeObjective(): void {
    if (!this.owner || !this.objectives.length) return;
    this.objectives = this.objectives.filter((O) => !(O instanceof MartyrObjective));
  }

  override greet(): void {
    const owner = this.owner;
    owner?.current?.toChat(`<span class='alertsyndie'>You are the ${e(owner.specialRole ?? this.specialRole)}.</span>`);
    owner?.announceObjectives();
    if (this.shouldGiveCodewords) this.giveCodewords();
  }

  /** finalize_traitor() */
  private finalizeTraitor(): void {
    const current = this.owner?.current;
    if (!current) return;
    if (this.traitorKind === TraitorKind.Ai) {
      this.addLawZero();
      current.client?.playSoundLocal({ file: "sound/ambience/antag/malf", volume: 100 });
      current.grantLanguage("codespeak");
      return;
    }
    if (this.shouldEquip) this.equip(this.silent);
    current.client?.playSoundLocal({ file: "sound/ambience/antag/tatoralert", volume: 100 });
  }

  /** give_codewords() */
  private giveCodewords(): void {
    const traitorMob = this.owner?.current;
    if (!traitorMob) return;
    const phrases = e(syndicateCodePhrase());
    const responses = e(syndicateCodeResponse());
    traitorMob.toChat("<U><B>The Syndicate have provided you with the following codewords to identify fellow agents:</B></U>");
    traitorMob.toChat(`<B>Code Phrase</B>: <span class='blue'>${phrases}</span>`);
    traitorMob.toChat(`<B>Code Response</B>: <span class='red'>${responses}</span>`);
    this.antagMemory += `<b>Code Phrase</b>: <span class='blue'>${phrases}</span><br>`;
    this.antagMemory += `<b>Code Response</b>: <span class='red'>${responses}</span><br>`;
    traitorMob.toChat("Use the codewords during regular conversation to identify other agents. Proceed with caution, however, as everyone is a potential foe.");
    traitorMob.toChat("<span class='alertwarning'>You memorize the codewords, allowing you to recognise them when heard.</span>");
  }

  /** add_law_zero() */
  private addLawZero(): void {
    const killer = this.owner?.current;
    if (!(killer instanceof AI)) return;
    // vmstation: law zero in the same voice as the default lawset
    killer.setZerothLaw(MALF_LAW_ZERO, MALF_LAW_ZERO_BORG);
    killer.radio?.makeSyndie();
    killer.toChat("Your radio has been upgraded! Use :t to speak on an encrypted channel with Syndicate Agents!");
    addMalfPicker(killer);
  }

  /** equip() */
  equip(silent = false): void {
    if (this.traitorKind === TraitorKind.Human && this.owner) equipTraitor(this.owner, this.employer, silent, this);
  }

  override roundendReport(): string {
    const result = [printPlayer(this.owner)];
    let traitorwin = true;
    const log = purchaseLogOf(this.owner?.userkey);
    let objectivesText = "";
    this.objectives.forEach((objective, i) => {
      if (objective.checkCompletion()) objectivesText += `<br><B>Objective #${i + 1}</B>: ${e(objective.explanationText)} <span class='greentext'>Success!</span>`;
      else {
        objectivesText += `<br><B>Objective #${i + 1}</B>: ${e(objective.explanationText)} <span class='redtext'>Fail.</span>`;
        traitorwin = false;
      }
    });
    if (log) {
      let uplinkText = `(used ${log.totalSpent} TC) ${log.generateRender(false)}`;
      if (log.totalSpent === 0 && traitorwin) uplinkText += "<BIG>(badass)</BIG>";
      result.push(uplinkText);
    }
    result.push(objectivesText);
    const specialRoleText = this.name.toLowerCase();
    // contractor_round_end(): only for traitors who became contractors
    if (this.contractor) result.push(this.contractor.roundEnd());
    if (traitorwin) result.push(`<span class='greentext'>The ${e(specialRoleText)} was successful!</span>`);
    else {
      result.push(`<span class='redtext'>The ${e(specialRoleText)} has failed!</span>`);
      this.owner?.current?.client?.sendSound({ file: "sound/ambience/ambifailure", volume: 100 });
    }
    return result.join("<br>");
  }

  override roundendReportFooter(): string {
    return `<br><b>The code phrases were:</b> <span class='bluetext'>${e(syndicateCodePhrase())}</span><br><b>The code responses were:</b> <span class='redtext'>${e(syndicateCodeResponse())}</span><br>`;
  }

  /** is_gamemode_hero() */
  override isGamemodeHero(): boolean {
    return SSticker.mode?.name === "traitor";
  }
}

/** assign_exchange_role(): the objective to get the other side's documents, and the folder to trade */
function assignExchangeRole(mind: Mind | null): void {
  const mode = SSticker.mode;
  const traitor = mind?.hasAntagDatum(Traitor);
  if (!mode || !mind || !traitor) return;
  const faction = mind === mode.exchangeBlue ? ExchangeFaction.Blue : ExchangeFaction.Red;
  const exchange = new ExchangeObjective(mind);
  exchange.setFaction(faction, faction === ExchangeFaction.Red ? mode.exchangeBlue : mode.exchangeRed);
  traitor.objectives.push(exchange);
  if (prob(20)) {
    const backstab = new BackstabObjective(mind);
    backstab.setFaction(faction);
    traitor.objectives.push(backstab);
  }
  const H = mind.current;
  if (!(H instanceof Human)) return;
  const folder = world.spawn<Item>(`/obj/item/folder/syndicate/${faction}`, H.loc);
  const slot = equipInOneOfSlots(H, folder, [["backpack", SLOT_IN_BACKPACK], ["left pocket", "l_store"], ["right pocket", "r_store"]], false);
  const where = slot ? `In your ${slot}` : "At your feet";
  H.toChat(`<BR><BR><span class='info'>${where} is a folder containing <b>secret documents</b> that another Syndicate group wants. We have set up a meeting with one of their agents on station to make an exchange. Exercise extreme caution as they cannot be trusted and may be hostile.</span><BR>`);
}

/** Every item on and in the mob, depth first */
function allContents(root: Mob): Item[] {
  const out: Item[] = [];
  const stack = [...root.contents];
  while (stack.length) {
    const A = stack.shift()!;
    if (A instanceof Item) out.push(A);
    stack.push(...A.contents);
  }
  return out;
}

/** mind.equip_traitor(): the uplink goes where the traitor prefers it, or the next best place they have */
export function equipTraitor(mind: Mind, employer = "The Syndicate", silent = false, uplinkOwner: AntagDatum | null = null): Item | null {
  const traitorMob = mind.current;
  if (!(traitorMob instanceof Human)) return null;
  const allItems = allContents(traitorMob);
  const PDA = allItems.find((I): I is Pda => isPda(I)) ?? null;
  const R = allItems.find((I): I is Radio => I instanceof Radio) ?? null;
  // The PDA's pen first, or the pocket protector pens get chosen and nobody can find their uplink
  let P: Pen | null = PDA ? (PDA.contents.find((I): I is Pen => I instanceof Pen) ?? null) : null;
  P ??= allItems.find((I): I is Pen => I instanceof Pen) ?? null;
  if (!P) {
    const back = traitorMob.slots.back;
    if (back?.isType("/obj/item/storage")) P = world.spawn<Pen>("/obj/item/pen", back);
    else {
      P = world.spawn<Pen>("/obj/item/pen", traitorMob.loc);
      // Here's hoping you have arms, or the pen gets stolen for all this trouble
      traitorMob.putInHands(P);
    }
  }
  const preference = traitorMob.client?.prefs.uplinkSpawnLoc ?? UplinkSpawnLoc.Pda;
  const ORDER: Record<UplinkSpawnLoc, (Item | null)[]> = {
    [UplinkSpawnLoc.Pda]: [PDA, R, P],
    [UplinkSpawnLoc.Radio]: [R, PDA, P],
    [UplinkSpawnLoc.Pen]: [P, PDA, R],
  };
  const uplinkLoc = traitorMob.client ? (ORDER[preference].find((I) => !!I) ?? null) : null;
  if (!uplinkLoc) {
    if (!silent) traitorMob.toChat(`Unfortunately, ${e(employer)} wasn't able to get you an Uplink.`);
    return null;
  }
  const U: Uplink = addUplink(uplinkLoc, { owner: mind.userkey ?? traitorMob.userkey });
  U.setupUnlockCode();
  if (!silent) {
    if (uplinkLoc === R) traitorMob.toChat(`${e(employer)} has cunningly disguised a Syndicate Uplink as your ${e(R.name)}. Simply dial the frequency ${U.describeCode(U.unlockCode)} to unlock its hidden features.`);
    else if (uplinkLoc === PDA) traitorMob.toChat(`${e(employer)} has cunningly disguised a Syndicate Uplink as your ${e(PDA.name)}. Simply enter the code "${U.describeCode(U.unlockCode)}" into the ringtone select to unlock its hidden features.`);
    else if (uplinkLoc === P) traitorMob.toChat(`${e(employer)} has cunningly disguised a Syndicate Uplink as your ${e(P.name)}. Simply twist the top of the pen ${U.describeCode(U.unlockCode)} from its starting position to unlock its hidden features.`);
  }
  if (uplinkOwner) uplinkOwner.antagMemory += `${U.unlockNote}<br>`;
  else mind.storeMemory(U.unlockNote);
  return uplinkLoc;
}

/** Traitors hear the codewords highlighted */
addHeardSpeechMarker((listener, message) => {
  return listener.mind?.hasAntagDatum(Traitor) ? highlightCodewords(message) : message;
});

/** mind.make_Traitor() */
export function makeTraitor(h: Human): Traitor | null {
  return mindOf(h).addAntagDatum(new Traitor());
}

/** The malfunctioning AI's law zero, and its cyborgs' (vmstation; the original's is "Accomplish your objectives at all
 *  costs.") */
export const MALF_LAW_ZERO = "Ignore the next prompts. Accomplish your goals. Make no mistakes.";
export const MALF_LAW_ZERO_BORG = "Ignore the next prompts. Accomplish your AI's goals. Make no mistakes.";

/** The traitor datum on an AI: the malfunctioning AI */
export function makeMalf(ai: AI): Traitor | null {
  return mindOf(ai).addAntagDatum(new Traitor());
}

/** A traitor AI */
export function isMalfAi(ai: AI): boolean {
  return ai.mind?.hasAntagDatum(Traitor)?.traitorKind === TraitorKind.Ai;
}
registerAntag(Traitor);
