// Medical: health analyzers, sleepers and the DNA scanner. Ported from game/objects/items/devices/scanners.dm,
// machinery/sleeper.dm and machinery/dna_scanner.dm
import { checkNapViolations } from "../economy";
import { addQuirk } from "../quirks";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { resolvedVars } from "../../engine/typetree";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN, MAINT } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { Living, HEALTH_THRESHOLD_DEAD } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { getOrganLoss } from "./organs";
import { Carbon, Human } from "../mobs/human";
import { getDamagedBodyparts } from "../mobs/bodyparts";
import { Observer } from "../mobs/observer";
import { Cell } from "../combat/weapons";
import { reagentName, Reagents } from "../reagents/holder";
import { station } from "../research/research";
import type { UIHost } from "../ui";
import { openUI, updateUIs, registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, pickNTake, displayTimeText } from "../util";
import type { Player } from "../../net/player";
import { Mob, Stat, Intent, CLICK_CD_BREAKOUT } from "../../engine/mob";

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

export function healthScan(user: Mob, m: Living, advanced = false, mode = HealthScanMode.Limbs) {
  const pct = Math.round((m.health / m.maxHealth) * 100);
  const lines = [
    `<b>Analyzing results for ${escapeHtml(m.name)}:</b>`,
    `Overall status: ${m.stat === Stat.Dead ? "<span class='danger'>Deceased</span>" : `${pct}% healthy`}`,
    `Damage Specifics: <span style='color:#4fa0ff'>${Math.round(m.oxyLoss)}</span>-<span style='color:#46cd46'>${Math.round(m.toxLoss)}</span>-<span style='color:#ff8000'>${Math.round(m.getFireLoss())}</span>-<span style='color:#ff3333'>${Math.round(m.getBruteLoss())}</span> (oxy-tox-burn-brute)`,
  ];
  // Body part damage report
  if (m instanceof Carbon && mode === HealthScanMode.Limbs) {
    const damaged = getDamagedBodyparts(m, true, true);
    if (damaged.length || m.oxyLoss > 0 || m.toxLoss > 0 || m.getFireLoss() > 0) {
      for (const org of damaged) lines.push(`&nbsp;&nbsp;${escapeHtml(org.name.charAt(0).toUpperCase() + org.name.slice(1))}: <font color='red'>${Math.round(org.bruteDam)}</font>-<font color='#FF8000'>${Math.round(org.burnDam)}</font>`);
    }
  }
  if (m.cloneLoss) lines.push(`<span class='warning'>Subject appears to have ${m.cloneLoss > 30 ? "severe" : "minor"} cellular damage.</span>`);
  if (m.brainLoss) lines.push(`<span class='warning'>Subject has ${m.brainLoss > 100 ? "severe" : "minor"} brain damage.</span>`);
  lines.push(`Body temperature: ${(m.bodytemperature - 273.15).toFixed(1)} &deg;C`);
  world.events.emit("healthScan", m, lines);
  if (m.stat === Stat.Dead) lines.push(`<span class='danger'>Time of death: ${new Date(m.timeOfDeath).toLocaleTimeString()}</span>`);
  if (m instanceof Human && !m.noBlood()) {
    if (m.bleedRate) lines.push("<span class='danger'>Subject is bleeding!</span>");
    const blood = Math.round((m.bloodVolume / 560) * 100);
    lines.push(`Blood level: ${blood < 80 ? `<span class='danger'>${blood}%</span>` : `${blood}%`}, ${Math.round(m.bloodVolume)} cl, type: ${escapeHtml(m.bloodType)}`);
    if (m.quirks.length) lines.push(`<span class='notice'>Medical record notes: ${escapeHtml(m.quirks.join(", "))}</span>`);
  }
  if (m instanceof Carbon && m.reagents.list.length) {
    lines.push("Subject contains the following reagents:");
    for (const r of m.reagents.list) lines.push(`&nbsp;&nbsp;${r.volume.toFixed(1)} units of ${escapeHtml(reagentName(r.type))}${r.overdosed ? " <span class='danger'>- OVERDOSING</span>" : ""}`);
  }
  if (m.stat === Stat.Dead && m.ckey && !m.client && !findGhost(m)) lines.push("<span class='danger'>The patient's soul has departed. They cannot be revived.</span>");
  user.toChat(`<div class='examine'>${lines.join("<br>")}</div>`);
  void advanced;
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
    if (!(target instanceof Living)) return;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} analyzes ${escapeHtml(target.name)}'s vitals.</span>`, `<span class='notice'>You analyze ${escapeHtml(target.name)}'s vitals.</span>`);
    if (this.scanmode === 0) healthScan(user, target, this.advanced, this.mode);
    else chemscan(user, target);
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
    this.mode = this.mode === HealthScanMode.Limbs ? HealthScanMode.Brief : HealthScanMode.Limbs;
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
    this.minHealth = Number(v.min_health ?? -25) * E;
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
    return String(resolvedVars(this.type).icon_state ?? "sleeper");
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
  async mouseDrop(target: Atom, user: Mob) {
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
            brainLoss: o instanceof Carbon ? getOrganLoss(o, "brain") : 0,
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
    if (user) log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} injected ${chem} into ${this.occupant.ckey ?? "npc"}/${this.occupant.name} via ${this.name}`);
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
  async mouseDrop(target: Atom, user: Mob) {
    if (user.stat || (user instanceof Living && (user.lying || user.incapacitated())) || !this.adjacent(user) || !user.adjacent(target) || !(target instanceof Carbon) || !user.isAdvancedToolUser()) return false;
    this.closeMachine(target);
    return true;
  }
}

registerType("/obj/item/healthanalyzer", HealthAnalyzer);
registerType("/obj/machinery/sleeper", Sleeper);
registerType("/obj/machinery/sleeper/syndie/fullupgrade", FullUpgradeSleeper);
registerType("/obj/machinery/dna_scannernew", DnaScanner);
