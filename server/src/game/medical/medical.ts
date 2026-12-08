// Medical: health analyzers, sleepers and the DNA scanner. Ported from game/objects/items/devices/scanners.dm,
// machinery/sleeper.dm and machinery/dna_scanner.dm
import { checkNapViolations } from "../economy";
import { addQuirk } from "../quirks";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { getDamagedBodyparts } from "../mobs/bodyparts";
import { Observer } from "../mobs/observer";
import { Cell } from "../combat/weapons";
import { reagentName, Reagents } from "../reagents/holder";
import { station } from "../research/research";
import type { UIHost } from "../ui";
import { openUI, updateUIs, registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob } from "../util";
import type { Player } from "../../net/player";
import { Stat, Intent } from "../../engine/mob";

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

// ---- occupant machines (sleepers, scanners, pods) ----
export class OccupantMachine extends Machinery {
  override type = "/obj/machinery/sleeper";
  stateOpen = true;
  override occupant: Living | null = null;

  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Living) || !this.stateOpen || this.occupant) return false;
    if (!user.adjacent(this) || !user.adjacent(dropped) || user.incapacitated()) return true;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts putting ${escapeHtml(dropped.name)} into ${escapeHtml(this.name)}.</span>`);
    if (!(await user.doAfter(dropped === user ? 10 : 20, dropped, { needHands: false }))) return true;
    this.closeWith(dropped);
    return true;
  }
  closeWith(m: Living | null) {
    if (m) {
      m.stopPulling();
      m.pulledBy?.stopPulling();
      m.forceMove(this);
      this.occupant = m;
    }
    this.stateOpen = false;
    this.density = true;
    this.updateIcon();
  }
  open() {
    const t = this.getTurf();
    for (const c of [...this.contents]) if (c instanceof Living) c.forceMove(t);
    this.occupant = null;
    this.stateOpen = true;
    this.density = false;
    this.updateIcon();
  }
  relaymove(user: Mob) {
    if (user === this.occupant && !this.stateOpen) this.open();
  }
  containerResist(user: Living) {
    if (user === this.occupant) this.open();
  }
  override attackHand(user: Mob) {
    if ((this as unknown as UIHost).uiKind) return super.attackHand(user);
    if (this.stateOpen && !this.occupant) this.closeWith(null);
    else this.open();
    return true;
  }
}

export class Sleeper extends OccupantMachine implements UIHost {
  override type = "/obj/machinery/sleeper";
  possibleChems: string[][] = [];
  available: string[] = [];
  efficiency = 1;
  minHealth = -25;
  uiKind = "sleeper";
  /** process(): Anarcho-Capitalist mode bills the occupant (fair_market_price 5, to medical) */
  override process(seconds: number) {
    const r = undefined;
    checkNapViolations(this, 5, "MED", () => this.open());
    return r;
  }
  uiSize: [number, number] = [380, 440];
  override initialize() {
    super.initialize();
    this.available = (this.possibleChems ?? []).flat().map((x) => String(x));
    if (!this.available.length) this.available = ["/datum/reagent/medicine/epinephrine", "/datum/reagent/medicine/morphine", "/datum/reagent/medicine/salbutamol", "/datum/reagent/medicine/bicaridine", "/datum/reagent/medicine/kelotane"];
    this.updateIcon();
  }
  override updateIconState() {
    const base = this.iconState.replace(/-open$/, "");
    this.iconState = this.stateOpen ? `${base}-open` : base;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated() && user !== this.occupant;
  }
  uiData() {
    const o = this.occupant;
    return {
      open: this.stateOpen,
      occupant: o ? { name: o.name, stat: o.stat, health: Math.round(o.health), maxHealth: o.maxHealth, brute: Math.round(o.getBruteLoss()), burn: Math.round(o.getFireLoss()), tox: Math.round(o.toxLoss), oxy: Math.round(o.oxyLoss), reagents: o instanceof Carbon ? o.reagents.list.map((r) => ({ name: reagentName(r.type), volume: Math.round(r.volume * 10) / 10 })) : [] } : null,
      chems: this.available.map((p) => ({ id: p, name: reagentName(p), allowed: !o || o.health > this.minHealth || p.endsWith("epinephrine") })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "door") {
      if (this.stateOpen) this.closeWith(null);
      else this.open();
      return true;
    }
    if (action === "inject") {
      const o = this.occupant;
      const id = String(params.chem);
      if (!(o instanceof Carbon) || !this.available.includes(id) || this.stat & (NOPOWER | BROKEN)) return false;
      if (o.health <= this.minHealth && !id.endsWith("epinephrine")) return false;
      if (o.reagents.amount(id) + 10 > 20 * this.efficiency) return false;
      o.reagents.add(id, 10);
      log(LogCategory.Attack, `${user.ckey} injected ${o.ckey ?? "npc"}/${o.name} with 10u ${reagentName(id)} via sleeper`);
      return true;
    }
    return false;
  }
}

/** The machine's component parts, set by the genetics module (machinery/construction.ts can't be imported here) */
export const scannerHooks = { componentParts: (_m: Machinery): Item[] => [] };

/** /obj/machinery/dna_scannernew (machinery/dna_scanner.dm): the genetics and cloning scanner */
export class DnaScanner extends OccupantMachine {
  override type = "/obj/machinery/dna_scannernew";
  /** The genetics console can lock it shut with someone inside */
  locked = false;
  /** The micro-laser rating: divides the radiation the console's pulses do */
  damageCoeff = 1;
  /** The scanning modules' total rating */
  scanLevel = 1;
  /** The matter bin rating: sharpens the console's pulses */
  precisionCoeff = 1;
  messageCooldown = 0;
  breakoutTime = 1200;
  override initialize() {
    super.initialize();
    this.refreshParts();
  }
  /** RefreshParts() */
  refreshParts() {
    const P = scannerHooks.componentParts(this);
    if (!P.length) return;
    this.scanLevel = 0;
    this.damageCoeff = 0;
    this.precisionCoeff = 0;
    const rating = (p: Item) => Number((p as Item & { rating?: number }).rating ?? 1);
    for (const p of P) {
      if (p.isType("/obj/item/stock_parts/scanning_module")) this.scanLevel += rating(p);
      else if (p.isType("/obj/item/stock_parts/matter_bin")) this.precisionCoeff = rating(p);
      else if (p.isType("/obj/item/stock_parts/micro_laser")) this.damageCoeff = rating(p);
    }
    this.damageCoeff ||= 1;
    this.precisionCoeff ||= 1;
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
    if (this.panelOpen) return void (this.iconState = `${base}${this.stateOpen ? "_open" : ""}_maintenance`);
    // Running, and someone in there
    if (this.occupant) return void (this.iconState = `${base}_occupied`);
    this.iconState = `${base}${this.stateOpen ? "_open" : ""}`;
  }
  /** toggle_open() */
  toggleOpen(user: Mob) {
    if (this.panelOpen) return void user.toChat("<span class='notice'>Close the maintenance panel first.</span>");
    if (this.stateOpen) return void this.closeMachine();
    if (this.locked) return void user.toChat("<span class='notice'>The bolts are locked down, securing the door shut.</span>");
    this.openMachine();
  }
  /** container_resist(): kicking the locked door open takes two minutes */
  override containerResist(user: Living) {
    if (!this.locked) return void this.openMachine();
    user.changeNextMove(20);
    user.visibleMessage(`<span class='notice'>You see ${escapeHtml(user.name)} kicking against the door of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${escapeHtml(this.name)} and start pushing the door open... (this will take about ${this.breakoutTime / 10} seconds.)</span>`, "<span class='italics'>You hear a metallic creaking from the scanner.</span>");
    void (async () => {
      if (!(await user.doAfter(this.breakoutTime, this, { needHands: false }))) return;
      if (user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen || !this.locked) return;
      this.locked = false;
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${escapeHtml(this.name)}!</span>`);
      this.openMachine();
    })();
  }
  /** close_machine(): DNA manipulators can't work on severed heads or brains */
  closeMachine(target: Living | null = null) {
    if (!this.stateOpen) return false;
    const who = target ?? (this.getTurf()?.contents.find((c): c is Living => c instanceof Living && !c.buckledTo) ?? null);
    this.closeWith(who);
    if (this.occupant instanceof Carbon) world.events.emit("dnaScannerClosed", this);
    return true;
  }
  openMachine() {
    if (this.stateOpen) return false;
    this.open();
    return true;
  }
  override relaymove(user: Mob) {
    if (user.stat || this.locked) {
      if (this.messageCooldown <= world.time) {
        this.messageCooldown = world.time + 50;
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s door won't budge!</span>`);
      }
      return;
    }
    this.openMachine();
  }
  /** interact(): open or shut it */
  override attackHand(user: Mob) {
    this.toggleOpen(user);
    return true;
  }
  /** MouseDrop_T(): put someone in and shut the door */
  override async mouseDrop(dropped: Atom, user: Mob) {
    if (user.stat || (user instanceof Living && (user.lying || user.incapacitated())) || !user.adjacent(this) || !user.adjacent(dropped) || !(dropped instanceof Carbon) || !user.hasHands()) return false;
    this.closeMachine(dropped);
    return true;
  }
}

registerType("/obj/item/healthanalyzer", HealthAnalyzer);
registerType("/obj/machinery/sleeper", Sleeper);
registerType("/obj/machinery/dna_scannernew", DnaScanner);
