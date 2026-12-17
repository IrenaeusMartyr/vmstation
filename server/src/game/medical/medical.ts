// Medical: health analyzers, sleepers and the DNA scanner. Ported from game/objects/items/devices/scanners.dm,
// machinery/sleeper.dm and machinery/dna_scanner.dm
import { checkNapViolations } from "../economy";
import { addFingerprint } from "../forensics";
import { Item } from "../../engine/item";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { resolvedVars } from "../../engine/typetree";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN, MAINT } from "../machinery/machinery";
import { Living, HEALTH_THRESHOLD_DEAD } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { getOrgan, organs, Brain, type Organ, DEFIB_TIME_LIMIT } from "./organs";
import { traumasOf, TRAUMA_RESILIENCE_SURGERY, TRAUMA_RESILIENCE_LOBOTOMY, TRAUMA_RESILIENCE_MAGIC, TRAUMA_RESILIENCE_ABSOLUTE } from "./traumas";
import { undergoingCardiacArrest } from "./internal_organs/heart";
import { diseasesOf, HIDDEN_SCANNER } from "../disease/disease";
import { getDNA, hasDNA } from "../genetics/dna";
import { HULK } from "../genetics/mutation";
import { GENETIC_MUTATION } from "../genetics/mutations";
import { T0C } from "../atmos/gas";
import { Trait } from "../../engine/traits";
import { BLOOD_VOLUME_NORMAL, BLOOD_VOLUME_SAFE, BLOOD_VOLUME_OKAY } from "../mobs/human";
import { Carbon, Human } from "../mobs/human";
import { getDamagedBodyparts } from "../mobs/bodyparts";
import { Observer } from "../mobs/observer";
import { reagentName, REAGENTS } from "../reagents/holder";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, pickNTake, displayTimeText, rand, englishList, capitalize } from "../util";
import type { Player } from "../../net/player";
import { Mob, Stat, CLICK_CD_BREAKOUT } from "../../engine/mob";

// ---- health analyzer ----
/** chemscan(): a health analyzer's reagent scan, also run by a medibot's examine */
export function chemscan(user: Mob, M: Atom) {
  if (!(M instanceof Carbon)) return;
  if (M.reagents.list.length) {
    user.toChat("<span class='notice'>Subject contains the following reagents:</span>");
    for (const R of M.reagents.list) user.toChat(`<span class='notice'>${Math.round(R.volume * 1000) / 1000} units of ${escapeHtml(reagentName(R.type))}${R.overdosed ? "</span> - <span class='boldannounce'>OVERDOSING</span>" : ".</span>"}`);
  } else user.toChat("<span class='notice'>Subject contains no reagents.</span>");
  const addictions = M.reagents.addictionList;
  if (addictions.length) {
    user.toChat("<span class='boldannounce'>Subject is addicted to the following reagents:</span>");
    for (const A of addictions) user.toChat(`<span class='danger'>${escapeHtml(A.name)}</span>`);
  } else user.toChat("<span class='notice'>Subject is not addicted to any reagents.</span>");
}

/** A number as DM's [] would print it: six significant figures */
const dmNum = (x: number) => String(Number(x.toPrecision(6)));

/** healthscan(): what a health analyzer (or a PDA's medical scanner, or a ghost) reports about someone */
export function healthScan(user: Mob, M: Living, mode = HealthScanMode.Limbs, advanced = false) {
  if (user instanceof Living && (user.incapacitated() || user.eyeBlind)) return;
  const say = (s: string) => user.toChat(s);
  // Damage specifics
  let oxyLoss = M.oxyLoss;
  const toxLoss = M.toxLoss;
  const fireLoss = M.getFireLoss();
  const bruteLoss = M.getBruteLoss();
  let mobStatus = M.stat === Stat.Dead ? "<span class='alert'><b>Deceased</b></span>" : `<b>${dmNum(Math.round((M.health / M.maxHealth) * 100) / 100 * 100)} % healthy</b>`;
  if (M.hasTrait(Trait.FakeDeath) && !advanced) {
    mobStatus = "<span class='alert'><b>Deceased</b></span>";
    // Random oxygen loss
    oxyLoss = Math.max(rand(1, 40), oxyLoss, 300 - (toxLoss + fireLoss + bruteLoss));
  }
  if (M instanceof Human && undergoingCardiacArrest(M) && M.stat !== Stat.Dead) say("<span class='danger'>Subject suffering from heart attack: Apply defibrillation or other electric shock immediately!</span>");
  say(`<span class='info'>Analyzing results for ${escapeHtml(M.name)}:\n\tOverall status: ${mobStatus}</span>`);

  // Damage descriptions
  if (bruteLoss > 10) say(`\t<span class='alert'>${bruteLoss > 50 ? "Severe" : "Minor"} tissue damage detected.</span>`);
  if (fireLoss > 10) say(`\t<span class='alert'>${fireLoss > 50 ? "Severe" : "Minor"} burn damage detected.</span>`);
  if (oxyLoss > 10) say(`\t<span class='info'><span class='alert'>${oxyLoss > 50 ? "Severe" : "Minor"} oxygen deprivation detected.</span>`);
  if (toxLoss > 10) say(`\t<span class='alert'>${toxLoss > 50 ? "Severe" : "Minor"} amount of toxin damage detected.</span>`);
  if (M.getStaminaLoss()) {
    say("\t<span class='alert'>Subject appears to be suffering from fatigue.</span>");
    if (advanced) say(`\t<span class='info'>Fatigue Level: ${dmNum(M.getStaminaLoss())}%.</span>`);
  }
  if (M.cloneLoss) {
    say(`\t<span class='alert'>Subject appears to have ${M.cloneLoss > 30 ? "Severe" : "Minor"} cellular damage.</span>`);
    if (advanced) say(`\t<span class='info'>Cellular Damage Level: ${dmNum(M.cloneLoss)}.</span>`);
  }
  if (!(M instanceof Carbon) || !getOrgan(M, "brain")) say("\t<span class='alert'>Subject lacks a brain.</span>");
  if (M instanceof Carbon) {
    const traumas = traumasOf(M);
    if (traumas.length) {
      const traumaText = traumas.map((B) => {
        let desc = "";
        switch (B.resilience) {
          case TRAUMA_RESILIENCE_SURGERY:
            desc += "severe ";
            break;
          case TRAUMA_RESILIENCE_LOBOTOMY:
            desc += "deep-rooted ";
            break;
          case TRAUMA_RESILIENCE_MAGIC:
          case TRAUMA_RESILIENCE_ABSOLUTE:
            desc += "permanent ";
            break;
        }
        return desc + B.scanDesc;
      });
      say(`\t<span class='alert'>Cerebral traumas detected: subject appears to be suffering from ${englishList(traumaText)}.</span>`);
    }
    if (M instanceof Human && M.quirks.length) say(`\t<span class='info'>Subject has the following physiological traits: ${M.quirks.join(", ")}.</span>`);
  }
  if (advanced) say(`\t<span class='info'>Brain Activity Level: ${dmNum((200 - (M instanceof Carbon ? M.getOrganLoss("brain") : 0)) / 2)}%.</span>`);
  if (M.radiation) {
    say("\t<span class='alert'>Subject is irradiated.</span>");
    if (advanced) say(`\t<span class='info'>Radiation Level: ${dmNum(M.radiation)}%.</span>`);
  }
  if (advanced && M instanceof Carbon && M.hallucination) say("\t<span class='info'>Subject is hallucinating.</span>");

  // Eyes and ears
  if (advanced && M instanceof Carbon) {
    const ears = getOrgan(M, "ears") as (Organ & { deaf: number }) | null;
    say("\t<span class='info'><b>==EAR STATUS==</b></span>");
    if (ears?.isType("/obj/item/organ/ears")) {
      let healthy = true;
      if (M.traits.hasFrom(Trait.Deaf, GENETIC_MUTATION)) {
        healthy = false;
        say("\t<span class='alert'>Subject is genetically deaf.</span>");
      } else if (M.hasTrait(Trait.Deaf)) {
        healthy = false;
        say("\t<span class='alert'>Subject is deaf.</span>");
      } else {
        if (ears.damage) {
          say(`\t<span class='alert'>Subject has ${ears.damage > ears.maxHealth ? "permanent " : "temporary "}hearing damage.</span>`);
          healthy = false;
        }
        if (ears.deaf) {
          say(`\t<span class='alert'>Subject is ${ears.damage > ears.maxHealth ? "permanently " : "temporarily "} deaf.</span>`);
          healthy = false;
        }
      }
      if (healthy) say("\t<span class='info'>Healthy.</span>");
    } else say("\t<span class='alert'>Subject does not have ears.</span>");
    const eyes = getOrgan(M, "eye_sight");
    say("\t<span class='info'><b>==EYE STATUS==</b></span>");
    if (eyes?.isType("/obj/item/organ/eyes")) {
      let healthy = true;
      if (M.hasTrait(Trait.Blind)) {
        say("\t<span class='alert'>Subject is blind.</span>");
        healthy = false;
      }
      if (M.hasTrait(Trait.Nearsight)) {
        say("\t<span class='alert'>Subject is nearsighted.</span>");
        healthy = false;
      }
      if (eyes.damage > 30) {
        say("\t<span class='alert'>Subject has severe eye damage.</span>");
        healthy = false;
      } else if (eyes.damage > 20) {
        say("\t<span class='alert'>Subject has significant eye damage.</span>");
        healthy = false;
      } else if (eyes.damage) {
        say("\t<span class='alert'>Subject has minor eye damage.</span>");
        healthy = false;
      }
      if (healthy) say("\t<span class='info'>Healthy.</span>");
    } else say("\t<span class='alert'>Subject does not have eyes.</span>");
  }

  // Body part damage report
  if (M instanceof Carbon && mode === HealthScanMode.Limbs) {
    const damaged = getDamagedBodyparts(M, true, true);
    if (damaged.length || oxyLoss > 0 || toxLoss > 0 || fireLoss > 0) {
      say(`<span class='info'>\tDamage: <span class='info'><font color='red'>Brute</font></span>-<font color='#FF8000'>Burn</font>-<font color='green'>Toxin</font>-<font color='blue'>Suffocation</font>\n\t\tSpecifics: <font color='red'>${dmNum(bruteLoss)}</font>-<font color='#FF8000'>${dmNum(fireLoss)}</font>-<font color='green'>${dmNum(toxLoss)}</font>-<font color='blue'>${dmNum(oxyLoss)}</font></span>`);
      for (const org of damaged) say(`\t\t<span class='info'>${escapeHtml(capitalize(org.name))}: ${org.bruteDam > 0 ? `<font color='red'>${dmNum(org.bruteDam)}</font></span>` : "<font color='red'>0</font>"}-${org.burnDam > 0 ? `<font color='#FF8000'>${dmNum(org.burnDam)}</font>` : "<font color='#FF8000'>0</font>"}`);
    }
  }

  // Organ damages report
  if (M instanceof Human) {
    const failed: string[] = [], major: string[] = [], minor: string[] = [];
    for (const organ of organs(M)) {
      // the brain's damage is kept on the mob
      const damage = organ instanceof Brain ? M.getOrganLoss("brain") : organ.damage;
      if (organ.failing) failed.push(organ.name);
      else if (damage > organ.highThreshold) major.push(organ.name);
      else if (damage > organ.lowThreshold) minor.push(organ.name);
    }
    // if we report one organ, we report all organs, even if the lists are empty, just for consistency
    if (failed.length || major.length || minor.length) {
      const line = (cls: string, label: string, names: string[]) => `\t<span class='${cls}'>${label}: ${names.join(", ")}</span>`;
      say(line("info", "Mildly Damaged Organs", minor));
      say(line("info", "Severely Damaged Organs", major));
      say(line("alert", "Non-Functional Organs", failed));
    }
    // Genetic damage
    if (advanced && hasDNA(M)) say(`\t<span class='info'>Genetic Stability: ${dmNum(getDNA(M).stability)}%.</span>`);
  }

  // Species and body temperature
  if (M instanceof Human) {
    const S = M.species;
    // a species' mutant organs never differ from their initial values, so only the hulk is a mutant
    const mutant = !!getDNA(M).checkMutation(HULK);
    say(`<span class='info'>Species: ${escapeHtml(S.name)}${mutant ? "-derived mutant" : ""}</span>`);
  }
  say(`<span class='info'>Body temperature: ${dmNum(Math.round((M.bodytemperature - T0C) * 10) / 10)} &deg;C (${dmNum(Math.round((M.bodytemperature * 1.8 - 459.67) * 10) / 10)} &deg;F)</span>`);

  // Time of death
  if (M.tod && (M.stat === Stat.Dead || (M.hasTrait(Trait.FakeDeath) && !advanced))) {
    say(`<span class='info'>Time of Death:</span> ${M.tod}`);
    const tdelta = Math.round((Date.now() - M.timeOfDeath) / 100);
    if (tdelta < DEFIB_TIME_LIMIT * 10) say(`<span class='danger'>Subject died ${displayTimeText(tdelta)} ago, defibrillation may be possible!</span>`);
  }

  for (const D of diseasesOf(M)) {
    if (D.visibilityFlags & HIDDEN_SCANNER) continue;
    say(`<span class='alert'><b>Warning: ${escapeHtml(D.form)} detected</b>\nName: ${escapeHtml(D.name)}.\nType: ${escapeHtml(D.spreadText)}.\nStage: ${D.stage}/${D.maxStages}.\nPossible Cure: ${escapeHtml(D.cureText)}</span>`);
  }

  // Blood Level
  if (M instanceof Carbon && hasDNA(M)) {
    const C = M;
    const bloodId = C.getBloodId();
    if (bloodId) {
      if (C instanceof Human && C.bleedRate) say("<span class='danger'>Subject is bleeding!</span>");
      const bloodPercent = Math.floor((C.bloodVolume / BLOOD_VOLUME_NORMAL) * 100);
      let bloodType = getDNA(C).bloodType;
      // special blood substance
      if (bloodId !== "/datum/reagent/blood") bloodType = REAGENTS.has(bloodId) ? reagentName(bloodId) : bloodId;
      if (C.bloodVolume <= BLOOD_VOLUME_SAFE && C.bloodVolume > BLOOD_VOLUME_OKAY) say(`<span class='danger'>LOW blood level ${bloodPercent} %, ${dmNum(C.bloodVolume)} cl,</span> <span class='info'>type: ${escapeHtml(bloodType)}</span>`);
      else if (C.bloodVolume <= BLOOD_VOLUME_OKAY) say(`<span class='danger'>CRITICAL blood level ${bloodPercent} %, ${dmNum(C.bloodVolume)} cl,</span> <span class='info'>type: ${escapeHtml(bloodType)}</span>`);
      else say(`<span class='info'>Blood level ${bloodPercent} %, ${dmNum(C.bloodVolume)} cl, type: ${escapeHtml(bloodType)}</span>`);
    }
    let cyberimpDetect = "";
    for (const CI of C instanceof Human ? organs(C) : []) {
      if (CI.isType("/obj/item/organ/cyberimp") && !(CI as Organ & { syndicateImplant: boolean }).syndicateImplant) cyberimpDetect += `${escapeHtml(C.name)} is modified with a ${escapeHtml(CI.name)}.<br>`;
    }
    if (cyberimpDetect) {
      say("<span class='notice'>Detected cybernetic modifications:</span>");
      say(`<span class='notice'>${cyberimpDetect}</span>`);
    }
  }
  // COMSIG_NANITE_SCAN
  world.events.emit("naniteScan", M, user, false);
}

/** A health analyzer's verbosity: whether its scans list the damage to each limb */
export enum HealthScanMode {
  Brief = 0,
  Limbs = 1,
}

export class HealthAnalyzer extends Item {
  override type = "/obj/item/healthanalyzer";
  mode = HealthScanMode.Limbs;
  /** scanmode: 0 checks physical health, 1 scans chemical contents */
  scanmode = 0;
  advanced = false;
  override attack(target: Mob, user: Mob) {
    // Clumsiness/brain damage check
    if (user instanceof Living && (user.hasTrait(Trait.Clumsy) || user.hasTrait(Trait.Dumb)) && prob(50)) {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} analyzes the floor's vitals!</span>`, "<span class='notice'>You stupidly try to analyze the floor's vitals!</span>");
      user.toChat("<span class='info'>Analyzing results for The floor:\n\tOverall status: <b>Healthy</b></span>");
      user.toChat("<span class='info'>Key: <font color='blue'>Suffocation</font>/<font color='green'>Toxin</font>/<font color='#FF8000'>Burn</font>/<font color='red'>Brute</font></span>");
      user.toChat("<span class='info'>\tDamage specifics: <font color='blue'>0</font>-<font color='green'>0</font>-<font color='#FF8000'>0</font>-<font color='red'>0</font></span>");
      user.toChat("<span class='info'>Body temperature: ???</span>");
      return;
    }
    if (!(target instanceof Living)) return;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} analyzes ${escapeHtml(target.name)}'s vitals.</span>`, `<span class='notice'>You analyze ${escapeHtml(target.name)}'s vitals.</span>`);
    if (this.scanmode === 0) healthScan(user, target, this.mode, this.advanced);
    else if (this.scanmode === 1) chemscan(user, target);
    addFingerprint(this, user);
  }
  /** set src in usr */
  private inInventoryOf(user: Mob) {
    for (let a: Atom | null = this.loc; a; a = a.loc) if (a === user) return true;
    return false;
  }
  /** verb/toggle_mode(): Switch Verbosity */
  contextVerbs(user: Mob) {
    return this.inInventoryOf(user) ? [{ name: "toggle_mode", label: "Switch Verbosity" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "toggle_mode" && this.inInventoryOf(user)) this.toggleMode(user);
  }
  override attackSelf(user: Mob) {
    if (!this.scanmode) {
      user.toChat("<span class='notice'>You switch the health analyzer to scan chemical contents.</span>");
      this.scanmode = 1;
    } else {
      user.toChat("<span class='notice'>You switch the health analyzer to check physical health.</span>");
      this.scanmode = 0;
    }
  }
  /** toggle_mode(): Switch Verbosity */
  toggleMode(user: Mob) {
    if (user.incapacitated()) return;
    this.mode = this.mode ? HealthScanMode.Brief : HealthScanMode.Limbs;
    user.toChat(this.mode === HealthScanMode.Limbs ? "The scanner now shows specific limb damage." : "The scanner no longer shows limb damage.");
  }
}

/** The ghost that used to be in this body, if they're still around */
export function findGhost(body: Mob): Player | null {
  for (const p of world.players) if (p.mob instanceof Observer && p.mob.body === body && p.mob.canReenter) return p;
  return null;
}

// ---- sleepers (machinery/Sleeper.dm) ----
const EPINEPHRINE = "/datum/reagent/medicine/epinephrine";
/** The occupant's stat as the sleeper's window words it, with its colour */
const SLEEPER_STAT: Record<Stat, [string, string]> = {
  [Stat.Conscious]: ["Conscious", "good"],
  [Stat.SoftCrit]: ["Conscious", "average"],
  [Stat.Unconscious]: ["Unconscious", "average"],
  [Stat.Dead]: ["Dead", "bad"],
};

/** /obj/machinery/sleeper: lie in it and the chems it has are injected from outside */
export class Sleeper extends Machinery implements UIHost {
  override type = "/obj/machinery/sleeper";
  override stateOpen = true;
  efficiency = 1;
  minHealth = -25;
  availableChems: string[] = [];
  controlsInside = false;
  /** possible_chems: each manipulator rating unlocks the next list */
  possibleChems: string[][] = [];
  /** chem_buttons: which chem each button really injects (scrambled by an emag) */
  private chemButtons = new Map<string, string>();
  /** scrambled_chems: whether the buttons are scrambled, for the warning */
  private scrambledChems = false;
  enterMessage = "<span class='notice'><b>You feel cool air surround you. You go numb as your senses turn inward.</b></span>";
  fairMarketPrice = 5;
  paymentDepartment = "MED";
  uiKind = "sleeper";
  uiSize: [number, number] = [375, 550];

  override initialize() {
    super.initialize();
    this.updateIcon();
    this.resetChemButtons();
  }

  /** RefreshParts(): matter bins for efficiency and how low the occupant's health may be, manipulators for which chems */
  refreshParts() {
    let E = 0;
    let I = 0;
    for (const P of Machinery.componentPartsOf(this)) {
      const rating = Number(resolvedVars(P.type).rating) || 1;
      if (P.isType("/obj/item/stock_parts/matter_bin")) E += rating;
      else if (P.isType("/obj/item/stock_parts/manipulator")) I += rating;
    }
    const v = resolvedVars(this.type);
    this.efficiency = Number(v.efficiency ?? 1) * E;
    this.minHealth = Number(v.minHealth ?? -25) * E;
    this.availableChems = [];
    for (let i = 0; i < I; i++) {
      // possible_chems[i] past the end of the list is a runtime that ends RefreshParts there
      const list = this.possibleChems[i];
      if (!list) return;
      for (const chem of list) if (!this.availableChems.includes(String(chem))) this.availableChems.push(String(chem));
    }
    this.resetChemButtons();
  }

  private get initialIconState(): string {
    return String(resolvedVars(this.type).iconState ?? "sleeper");
  }

  override updateIconState() {
    this.iconState = this.stateOpen ? `${this.initialIconState}-open` : this.initialIconState;
  }

  override wrenchAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultChangeDirectionWrench(user, I);
  }

  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultPryOpen(user, I) || this.defaultDeconstructionCrowbar(user, I);
  }

  /** default_pry_open() (wew): even powered, as long as it's shut */
  override defaultPryOpen(user: Mob | null, I: Item): boolean {
    const ok = !(this.stateOpen || this.panelOpen || this.flags1 & NODECONSTRUCT_1) && I.toolBehaviour === "crowbar";
    if (ok) {
      I.playToolSound(this, 50);
      this.visibleMessage(`<span class='notice'>${escapeHtml(user?.name ?? "")} pries open ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You pry open ${escapeHtml(this.name)}.</span>`);
      this.openMachine();
    }
    return ok;
  }

  override screwdriverAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (this.occupant) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is currently occupied!</span>`), true;
    if (this.stateOpen) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} must be closed to ${this.panelOpen ? "close" : "open"} its maintenance hatch!</span>`), true;
    return this.defaultDeconstructionScrewdriver(user, `${this.initialIconState}-o`, this.initialIconState, I);
  }

  /** container_resist(): out, and the door opens */
  containerResist(_user: Living) {
    this.visibleMessage(`<span class='notice'>${escapeHtml(this.occupant?.name ?? "")} emerges from ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You climb out of ${escapeHtml(this.name)}!</span>`);
    this.openMachine();
  }

  /** Exited(): leaving a shut sleeper opens it (without the base's clearing of the occupant) */
  override exited(thing: Movable, _newLoc: Atom | null) {
    if (!this.stateOpen && thing === this.occupant) this.containerResist(thing as Living);
  }

  relaymove(user: Mob) {
    if (!this.stateOpen) this.containerResist(user as Living);
  }

  override openMachine() {
    if (this.stateOpen || this.panelOpen) return;
    this.flick(`${this.initialIconState}-anim`);
    super.openMachine();
  }

  override closeMachine(user: Movable | null = null) {
    if ((user && !(user instanceof Mob)) || !this.stateOpen || this.panelOpen) return;
    this.flick(`${this.initialIconState}-anim`);
    super.closeMachine(user);
    const mobOccupant = this.occupant;
    if (mobOccupant instanceof Living && mobOccupant.stat !== Stat.Dead) mobOccupant.toChat(this.enterMessage);
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (this.isOperational() && this.occupant) this.openMachine();
  }

  /** MouseDrop_T(): carbons only, put in by someone standing with hands */
  override async mouseDrop(target: Atom, user: Mob) {
    if (user.stat || !this.adjacent(user) || !user.adjacent(target) || !(target instanceof Carbon) || !user.isAdvancedToolUser()) return false;
    if (user instanceof Living && user.lying) return false;
    this.closeMachine(target);
    return true;
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, !(user instanceof Silicon))) return false;
    if (this.stateOpen) this.closeMachine();
    else this.openMachine();
    return true;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>Alt-click ${escapeHtml(this.name)} to ${this.stateOpen ? "close" : "open"} it.</span>`);
    return out;
  }

  override process(_seconds: number) {
    this.checkNapViolations();
    return undefined;
  }

  /** check_nap_violations(): Anarcho-Capitalist mode bills the occupant, and throws them out if they can't pay */
  checkNapViolations() {
    return checkNapViolations(this, this.fairMarketPrice, this.paymentDepartment, () => this.openMachine());
  }

  /** ui_interact(): notcontained_state, unless it has controls inside */
  uiCanUse(user: Mob) {
    if (user instanceof Silicon) return true;
    if (user.loc === this && !this.controlsInside) return false;
    return (user.adjacent(this) || user.loc === this) && !user.incapacitated();
  }

  uiData() {
    const o = this.occupant instanceof Living ? this.occupant : null;
    const [stat, statstate] = o ? SLEEPER_STAT[o.stat] : ["", ""];
    return {
      occupied: o ? 1 : 0,
      open: this.stateOpen,
      chems: this.availableChems.map((chem) => ({ name: reagentName(chem), id: chem, allowed: this.chemAllowed(chem) })),
      occupant: o
        ? {
            name: o.name, stat, statstate, health: o.health, maxHealth: o.maxHealth, minHealth: HEALTH_THRESHOLD_DEAD,
            bruteLoss: o.getBruteLoss(), oxyLoss: o.oxyLoss, toxLoss: o.toxLoss, fireLoss: o.getFireLoss(), cloneLoss: o.getCloneLoss(),
            brainLoss: o instanceof Carbon ? o.getOrganLoss("brain") : 0,
            reagents: o instanceof Carbon ? o.reagents.list.map((r) => ({ name: reagentName(r.type), volume: r.volume })) : [],
          }
        : {},
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const mobOccupant = this.occupant instanceof Living ? this.occupant : null;
    this.checkNapViolations();
    if (action === "door") {
      if (this.stateOpen) this.closeMachine();
      else this.openMachine();
      return true;
    }
    if (action === "inject") {
      const chem = typeof params.chem === "string" ? params.chem : null;
      if (!this.isOperational() || !mobOccupant || chem === null) return false;
      if (mobOccupant.health < this.minHealth && chem !== EPINEPHRINE) return false;
      if (!this.injectChem(chem, user)) return false;
      if (this.scrambledChems && prob(5)) user.toChat("<span class='warning'>Chemical system re-route detected, results may not be as expected!</span>");
      return true;
    }
    return false;
  }

  override emagAct(user: Mob | null): boolean {
    this.scrambleChemButtons();
    user?.toChat("<span class='warning'>You scramble the sleeper's user interface!</span>");
    return true;
  }

  /** inject_chem(): ten units of whatever the button really injects; the intended chem is used for the checks */
  injectChem(chem: string, user: Mob | null): boolean {
    if (!this.availableChems.includes(chem) || !this.chemAllowed(chem) || !(this.occupant instanceof Carbon)) return false;
    this.occupant.reagents.add(this.chemButtons.get(chem) ?? chem, 10);
    if (user) log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} injected ${chem} into ${this.occupant.userkey ?? "npc"}/${this.occupant.name} via ${this.name}`);
    return true;
  }

  /** chem_allowed(): no more than twenty units times efficiency in them, and only epinephrine below the minimum health */
  chemAllowed(chem: string): boolean {
    const o = this.occupant;
    if (!(o instanceof Carbon)) return false;
    const amount = o.reagents.amount(chem) + 10 <= 20 * this.efficiency;
    const occHealth = o.health > this.minHealth || chem === EPINEPHRINE;
    return amount && occHealth;
  }

  resetChemButtons() {
    this.scrambledChems = false;
    for (const chem of this.availableChems) this.chemButtons.set(chem, chem);
  }

  /** scramble_chem_buttons(): no duplicates, so a button may still be right */
  scrambleChemButtons() {
    this.scrambledChems = true;
    const avChem = [...this.availableChems];
    for (const chem of this.availableChems) this.chemButtons.set(chem, pickNTake(avChem)!);
  }
}

/** /obj/machinery/sleeper/syndie/fullupgrade: a bluespace matter bin and a femto-manipulator from the start */
export class FullUpgradeSleeper extends Sleeper {
  override type = "/obj/machinery/sleeper/syndie/fullupgrade";
  override initialize() {
    super.initialize();
    Machinery.setComponentParts(this, ["/obj/item/stock_parts/matter_bin/bluespace", "/obj/item/stock_parts/manipulator/femto", "/obj/item/stack/sheet/glass", "/obj/item/stack/sheet/glass", "/obj/item/stack/cable_coil"].map((t) => world.spawn<Item>(t, null)));
    this.refreshParts();
  }
}

/** /obj/machinery/dna_scannernew (machinery/dna_scanner.dm): the genetics and cloning scanner */
export class DnaScanner extends Machinery {
  override type = "/obj/machinery/dna_scannernew";
  override occupantTypecache = ["/mob/living", "/obj/item/bodypart/head", "/obj/item/organ/brain"];
  /** The genetics console can lock it shut with someone inside */
  locked = false;
  /** The micro-laser rating: divides the radiation the console's pulses do */
  damageCoeff = 0;
  /** The scanning modules' total rating */
  scanLevel = 0;
  /** The matter bin rating: sharpens the console's pulses */
  precisionCoeff = 0;
  messageCooldown = 0;
  breakoutTime = 1200;
  /** RefreshParts() */
  refreshParts() {
    this.scanLevel = 0;
    this.damageCoeff = 0;
    this.precisionCoeff = 0;
    for (const p of Machinery.componentPartsOf(this)) {
      const rating = Number(resolvedVars(p.type).rating) || 1;
      if (p.isType("/obj/item/stock_parts/scanning_module")) this.scanLevel += rating;
      else if (p.isType("/obj/item/stock_parts/matter_bin")) this.precisionCoeff = rating;
      else if (p.isType("/obj/item/stock_parts/micro_laser")) this.damageCoeff = rating;
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.adjacent(this) || user instanceof Observer) out.push(`<span class='notice'>The status display reads: Radiation pulse accuracy increased by factor <b>${this.precisionCoeff ** 2}</b>.<br>Radiation pulse damage decreased by factor <b>${this.damageCoeff ** 2}</b>.</span>`);
    return out;
  }
  override updateIconState() {
    const base = "scanner";
    // No power, or maintenance
    if (this.stat & (NOPOWER | BROKEN)) return void (this.iconState = `${base}${this.stateOpen ? "_open" : ""}_unpowered`);
    if (this.stat & MAINT || this.panelOpen) return void (this.iconState = `${base}${this.stateOpen ? "_open" : ""}_maintenance`);
    // Running, and someone in there
    if (this.occupant) return void (this.iconState = `${base}_occupied`);
    this.iconState = `${base}${this.stateOpen ? "_open" : ""}`;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  /** toggle_open() */
  toggleOpen(user: Mob) {
    if (this.panelOpen) return void user.toChat("<span class='notice'>Close the maintenance panel first.</span>");
    if (this.stateOpen) return void this.closeMachine();
    if (this.locked) return void user.toChat("<span class='notice'>The bolts are locked down, securing the door shut.</span>");
    this.openMachine();
  }
  /** container_resist(): kicking the locked door open takes two minutes */
  containerResist(user: Living) {
    if (!this.locked) return void this.openMachine();
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.lastSpecial = Date.now() + CLICK_CD_BREAKOUT * 100;
    user.visibleMessage(`<span class='notice'>You see ${escapeHtml(user.name)} kicking against the door of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${escapeHtml(this.name)} and start pushing the door open... (this will take about ${displayTimeText(this.breakoutTime)}.)</span>`, `<span class='italics'>You hear a metallic creaking from ${escapeHtml(this.name)}.</span>`);
    void (async () => {
      if (!(await user.doAfter(this.breakoutTime, this))) return;
      if (user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen || !this.locked) return;
      this.locked = false;
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${escapeHtml(this.name)}!</span>`);
      this.openMachine();
    })();
  }
  /** close_machine(): DNA manipulators can't work on severed heads or brains */
  override closeMachine(user: Movable | null = null): boolean {
    if (!this.stateOpen) return false;
    super.closeMachine(user);
    if (this.occupant instanceof Carbon) world.events.emit("dnaScannerClosed", this);
    return true;
  }
  override openMachine(): boolean {
    if (this.stateOpen) return false;
    super.openMachine();
    return true;
  }
  relaymove(user: Mob) {
    if (user.stat || this.locked) {
      if (this.messageCooldown <= world.time) {
        this.messageCooldown = world.time + 50;
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s door won't budge!</span>`);
      }
      return;
    }
    this.openMachine();
  }
  /** attackby(): the panel with nobody inside, then prying it open, then taking it apart */
  override screwdriverAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (this.occupant || !this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, I)) return false;
    this.updateIcon();
    return true;
  }
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultPryOpen(user, I) || this.defaultDeconstructionCrowbar(user, I);
  }
  /** interact(): open or shut it */
  override attackHand(user: Mob) {
    this.toggleOpen(user);
    return true;
  }
  /** MouseDrop_T(): put someone in and shut the door */
  override async mouseDrop(target: Atom, user: Mob) {
    if (user.stat || (user instanceof Living && (user.lying || user.incapacitated())) || !this.adjacent(user) || !user.adjacent(target) || !(target instanceof Carbon) || !user.isAdvancedToolUser()) return false;
    this.closeMachine(target);
    return true;
  }
}

registerType("/obj/item/healthanalyzer", HealthAnalyzer);
/** /obj/machinery/sleeper/survival_pod: its cover closes over it */
class SurvivalPodSleeper extends Sleeper {
  override type = "/obj/machinery/sleeper/survival_pod";
  override updateIconState() {}
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (!this.stateOpen) o.push({ icon: this.icon, state: "sleeper_cover" });
    return o;
  }
}

registerType("/obj/machinery/sleeper", Sleeper);
registerType("/obj/machinery/sleeper/survival_pod", SurvivalPodSleeper);
registerType("/obj/machinery/sleeper/syndie/fullupgrade", FullUpgradeSleeper);
registerType("/obj/machinery/dna_scannernew", DnaScanner);
