// Medical: health analyzers, defibs, sleepers, cloning. Ported from game/objects/items/devices/scanners.dm,
// defib.dm, machinery/sleeper.dm, machinery/cloning.dm + computer/cloning.dm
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

// ---- defibrillator ----
const DEFIB_TIME_LIMIT = 5 * 60 * 1000; // 5 minutes after death, then the brain is too far gone

export class Defibrillator extends Item {
  override type = "/obj/item/defibrillator";
  cell: Cell | null = null;
  paddles: Paddles | null = null;
  on = false;
  safety = true;
  cooldown = 0;
  cellType = "/obj/item/stock_parts/cell/high";

  override initialize() {
    super.initialize();
    if (this.type.includes("loaded") || this.type.includes("compact") || this.type.includes("combat")) {
      this.cell = create<Cell>(this.cellType);
      world.register(this.cell);
      this.cell.forceMove(this);
      this.cell.initialize();
    }
    this.paddles = create<Paddles>("/obj/item/twohanded/shockpaddles");
    world.register(this.paddles);
    this.paddles.unit = this;
    this.paddles.forceMove(this);
    this.paddles.initialize();
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.on) o.push({ icon: this.icon, state: `${this.iconState}-paddles`, layer: 0.1 });
    if (this.cell) {
      const pct = this.cell.percent();
      if (pct > 0) o.push({ icon: this.icon, state: `${this.iconState}-charge${Math.max(1, Math.round(pct / 25) * 25)}`, layer: 0.2 });
    } else o.push({ icon: this.icon, state: `${this.iconState}-nocell`, layer: 0.2 });
    if (!this.safety) o.push({ icon: this.icon, state: `${this.iconState}-emagged`, layer: 0.3 });
    return o;
  }

  /** Take out / put away the paddles */
  override attackSelf(user: Mob) {
    if (!this.paddles) return;
    if (this.paddles.loc === this) {
      if (!user.putInHands(this.paddles, false)) {
        user.toChat("<span class='warning'>You need a free hand to hold the paddles!</span>");
        return;
      }
      this.on = true;
    } else this.retractPaddles();
    this.updateIcon();
  }

  retractPaddles() {
    if (!this.paddles) return;
    this.paddles.holder?.unequip(this.paddles, true);
    this.paddles.forceMove(this);
    this.on = false;
    this.updateIcon();
  }

  override attackBy(item: Item, user: Mob) {
    // Swapping cells. NOTE: the original had a bug where a charger + a defib could farm infinite charge (issue list).
    // Here the cell is a real cell: it only holds what it holds, chargers just fill it to max
    if (item instanceof Cell) {
      if (this.cell) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} already has a cell.</span>`);
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this.cell = item;
      user.toChat("<span class='notice'>You install a cell in the defibrillator.</span>");
      this.updateIcon();
      return true;
    }
    if (item.isTool("screwdriver") && this.cell) {
      const c = this.cell;
      this.cell = null;
      c.forceMove(this.getTurf());
      user.putInHands(c);
      user.toChat("<span class='notice'>You remove the cell from the defibrillator.</span>");
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }

  override emagAct(user: Mob | null) {
    this.safety = !this.safety;
    this.playSound(this.safety ? "sound/machines/defib_saftyOn.ogg" : "sound/machines/defib_saftyOff.ogg", 50, false);
    user?.toChat(`<span class='warning'>You silently ${this.safety ? "enable" : "disable"} ${escapeHtml(this.name)}'s safety protocols with the cryptographic sequencer.</span>`);
    this.updateIcon();
    return true;
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.retractPaddles();
  }
}

export class Paddles extends Item {
  override type = "/obj/item/twohanded/shockpaddles";
  unit: Defibrillator | null = null;
  busy = false;

  override dropped(user: Mob) {
    super.dropped(user);
    // paddles snap back into the unit if you let go of them
    this.addTimer(() => this.unit?.retractPaddles(), 1);
  }

  override async attack(target: Mob, user: Mob) {
    const unit = this.unit;
    if (!unit || this.busy || !(target instanceof Human)) return;
    if (Date.now() < unit.cooldown) {
      user.toChat(`<span class='warning'>${escapeHtml(unit.name)} is recharging!</span>`);
      return;
    }
    if (!unit.cell || unit.cell.charge < 1000) {
      user.toChat("<span class='warning'>The defibrillator is out of charge!</span>");
      this.playSound("sound/machines/defib_failed.ogg", 50, false);
      return;
    }
    // Harm intent with safeties off = zap the living. Tg called this the disarm/harm shock
    if (user.intent === Intent.Harm && !unit.safety && target.stat !== Stat.Dead) {
      this.busy = true;
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} begins to place the paddles on ${escapeHtml(target.name)}'s chest!</span>`);
      const ok = await user.doAfter(15, target, { needHands: false });
      this.busy = false;
      if (!ok || !unit.cell.use(1000)) return;
      target.paralyze(100);
      target.adjustFireLoss(15);
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} zaps ${escapeHtml(target.name)} with the paddles!</span>`);
      this.playSound("sound/machines/defib_zap.ogg", 50, true);
      log(LogCategory.Attack, `${user.ckey} zapped ${target.ckey ?? "npc"}/${target.name} with emagged defib paddles`);
      unit.cooldown = Date.now() + 5000;
      unit.addTimer(() => unit.playSound("sound/machines/defib_ready.ogg", 50, false), 50); // recharge(): ready again
      unit.updateIcon();
      return;
    }
    if (target.stat !== Stat.Dead) {
      user.toChat("<span class='warning'>The patient's heart is still beating! Defibrillating now could kill them.</span>");
      return;
    }
    const covered = target.slots.wear_suit && target.slots.wear_suit.bodyPartsCovered & 2 && (target.slots.wear_suit as any).thickMaterial;
    if (covered) {
      user.toChat("<span class='warning'>The patient's chest is obscured! Remove the suit first.</span>");
      return;
    }
    this.busy = true;
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} begins to place ${escapeHtml(this.name)} on ${escapeHtml(target.name)}'s chest.</span>`);
    this.playSound("sound/machines/defib_charge.ogg", 75, false);
    // Tell the ghost to get back in
    const ghost = findGhost(target);
    if (ghost) {
      ghost.toChat("<span class='ghostalert'>Your heart is being defibrillated. Return to your body if you want to be revived! (Ghost tab: Re-enter Corpse)</span>");
      ghost.notify("Defibrillation", "Your heart is being defibrillated! Re-enter your corpse.");
      ghost.sendSound({ file: "sound/effects/genetics", volume: 50 });
    }
    const ok = await user.doAfter(30, target, { needHands: false });
    this.busy = false;
    if (!ok || target.stat !== Stat.Dead || !unit.cell.use(1000)) return;
    unit.cooldown = Date.now() + 5000;
    unit.addTimer(() => unit.playSound("sound/machines/defib_ready.ogg", 50, false), 50); // recharge(): ready again
    unit.updateIcon();
    target.visibleMessage(`<span class='warning'>${escapeHtml(target.name)}'s body convulses a bit.</span>`);
    this.playSound("sound/machines/defib_zap.ogg", 50, true);
    const tooLong = Date.now() - target.timeOfDeath > DEFIB_TIME_LIMIT;
    const tooHurt = target.getBruteLoss() >= 180 || target.getFireLoss() >= 180;
    const noSoul = target.ckey && !target.client && !findGhost(target);
    const organCheck = { reason: null as string | null };
    world.events.emit("defibCheck", target, organCheck);
    if (tooLong || tooHurt || target.husked || target.suiciding || noSoul || organCheck.reason) {
      const why = organCheck.reason ? organCheck.reason : tooLong ? "Resuscitation failed - Heart tissue damage beyond point of no return." : tooHurt ? "Resuscitation failed - Severe tissue damage makes recovery of patient impossible via defibrillator. Further attempts futile." : noSoul ? "Resuscitation failed - Patient's brain is unresponsive. Further attempts may succeed." : "Resuscitation failed - Patient is unsuitable for resuscitation.";
      unit.say(why);
      this.playSound("sound/machines/defib_failed.ogg", 50, false);
      return;
    }
    // Heal enough to get them over the line, then jumpstart
    const overkill = -(target.health) + 1;
    if (overkill > 0) target.adjustOxyLoss(-Math.min(target.oxyLoss, overkill));
    target.adjustOxyLoss(-Math.max(0, target.oxyLoss - 50));
    target.updateHealth();
    if (target.health > -100) {
      if (ghost && ghost.mob instanceof Observer) ghost.mob.reenterCorpse();
      target.revive(false);
      target.emote("gasp", false);
      unit.say("Resuscitation successful.");
      this.playSound("sound/machines/defib_success.ogg", 50, false);
      log(LogCategory.Game, `${user.ckey} revived ${target.ckey ?? "npc"}/${target.name} with a defibrillator`);
    } else {
      unit.say("Resuscitation failed - Patient's body is too damaged. Further attempts futile.");
      this.playSound("sound/machines/defib_failed.ogg", 50, false);
    }
  }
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

// ---- cloning ----
interface CloneRecord {
  id: number;
  name: string;
  ckey: string;
  ue: string;
  species: string;
  gender: string;
  appearance: Record<string, unknown>;
  quirks: string[];
}
let nextRecord = 1;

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

export class CloningConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/cloning";
  records: CloneRecord[] = [];
  autoprocess = false;
  status = "Ready.";
  uiKind = "cloning";
  uiSize: [number, number] = [460, 500];

  scanner(): DnaScanner | null {
    const t = this.getTurf();
    if (!t) return null;
    for (const n of world.turfsInRange(this, 1)) for (const c of n.contents) if (c instanceof DnaScanner) return c;
    return null;
  }
  pods(): ClonePod[] {
    const out: ClonePod[] = [];
    for (const n of world.turfsInRange(this, 3)) for (const c of n.contents) if (c instanceof ClonePod) out.push(c);
    return out;
  }

  uiData() {
    const s = this.scanner();
    return {
      status: this.status,
      scanner: s ? { occupant: s.occupant?.name ?? null } : null,
      pods: this.pods().map((p) => ({ busy: !!p.occupant, progress: p.progress() })),
      records: this.records.map((r) => ({ id: r.id, name: r.name })),
      autoprocess: this.autoprocess,
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "scan": {
        const occ = this.scanner()?.occupant;
        if (!(occ instanceof Human)) {
          this.status = "Error: No humanoid occupant.";
          return true;
        }
        const cloneCheck = { reason: null as string | null };
        world.events.emit("defibCheck", occ, cloneCheck);
        if (occ.husked || occ.suiciding || cloneCheck.reason) {
          this.status = "Error: Subject's brain is not responding. Further attempts unlikely to succeed.";
          return true;
        }
        if (!occ.ckey) {
          this.status = "Error: Mental interface failure.";
          return true;
        }
        this.records = this.records.filter((r) => r.ckey !== occ.ckey);
        this.records.push({ id: nextRecord++, name: occ.realName, ckey: occ.ckey, ue: occ.dnaUE, species: occ.speciesId, gender: occ.gender, quirks: [...occ.quirks], appearance: { skinTone: occ.skinTone, hairStyle: occ.hairStyle, hairColor: occ.hairColor, facialHairStyle: occ.facialHairStyle, facialHairColor: occ.facialHairColor, eyeColor: occ.eyeColor, age: occ.age, mutantColor: occ.mutantColor, features: { ...occ.features } } });
        this.status = `Subject successfully scanned: ${occ.realName}.`;
        log(LogCategory.Game, `${user.ckey} clone-scanned ${occ.ckey}/${occ.realName}`);
        return true;
      }
      case "clone": {
        const r = this.records.find((x) => x.id === Number(params.id));
        if (!r) return false;
        const pod = this.pods().find((p) => !p.occupant && !(p.stat & (NOPOWER | BROKEN)));
        if (!pod) {
          this.status = "No available cloning pod.";
          return true;
        }
        this.status = pod.growClone(r) ? `Cloning ${r.name}...` : `Unable to clone ${r.name}: their mind is elsewhere.`;
        if (this.status.startsWith("Cloning")) this.records = this.records.filter((x) => x !== r);
        return true;
      }
      case "delete":
        this.records = this.records.filter((x) => x.id !== Number(params.id));
        return true;
      case "autoprocess":
        this.autoprocess = !this.autoprocess;
        return true;
    }
    return false;
  }
}

export class ClonePod extends Machinery {
  override type = "/obj/machinery/clonepod";
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    super.exAct(severity, target);
    if (this.destroyed || !this.occupant) return;
    const occupant = this.occupant;
    this.ejectClone(false);
    log(LogCategory.Game, `${occupant.ckey}/${occupant.name} ejected from ${this.name} at ${this.getTurf()?.area?.name} due to explosion.`);
  }
  override occupant: Human | null = null;
  started = 0;
  duration = 90_000; // ~1.5 minutes, the original varied with parts
  mess = false;
  /** Synthflesh tank for the science upgrade */
  reagents: Reagents = new Reagents(300, this);
  /** emagged pods brainwash the clones with whatever the emagger typed in. Rest in peace, free will */
  slaveLaws = "";
  slaveMaster = "";
  static readonly SYNTHFLESH = "/datum/reagent/medicine/synthflesh";
  upgraded() {
    return station.researched.has("synthflesh_cloning");
  }
  override attackBy(item: Item, user: Mob) {
    const r = (item as any).reagents as Reagents | undefined;
    if (r && this.upgraded() && r.has(ClonePod.SYNTHFLESH)) {
      const n = r.transferTo(this.reagents, r.amount(ClonePod.SYNTHFLESH));
      user.toChat(`<span class='notice'>You pour ${Math.round(n)}u into ${escapeHtml(this.name)}'s synthflesh tank. (${Math.round(this.reagents.amount(ClonePod.SYNTHFLESH))}u)</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.emagged || !user) return false;
    this.emagged = true;
    this.playSound("sound/effects/sparks4.ogg", 50, true);
    user.toChat("<span class='warning'>You short out the pod's neural imprinting safeties. Clones will obey whatever directive you give them.</span>");
    user.client?.openWindow({ id: `textinput:clonelaws${this.id}`, kind: "textinput", title: "Clone directive", width: 380, height: 220, data: { ui: "clonepod", action: "laws", arg: "text", extra: { pod: this.id }, prompt: "What must every clone from this pod obey? (leave empty to just obey you)", maxLength: 300 } });
    this.slaveMaster = user instanceof Human ? user.realName : user.name;
    log(LogCategory.Game, `${user.ckey} emagged a clonepod at ${this.x},${this.y}`);
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.upgraded()) l.push(`<span class='notice'>Synthflesh tank: ${Math.round(this.reagents.amount(ClonePod.SYNTHFLESH))}/100u needed per clone.</span>`);
    return l;
  }
  override updateIconState() {
    this.iconState = this.mess ? "pod_g" : this.occupant ? "pod_1" : "pod_0";
  }
  progress() {
    return this.occupant ? Math.min(100, Math.round(((Date.now() - this.started) / this.duration) * 100)) : 0;
  }
  growClone(r: CloneRecord): boolean {
    // The person has to be dead (or a ghost) and still around
    const player = [...world.players].find((p) => p.ckey === r.ckey);
    if (!player || (player.mob instanceof Living && player.mob.stat !== Stat.Dead)) return false;
    const h = create<Human>("/mob/living/carbon/human");
    world.register(h);
    h.realName = r.name;
    h.name = r.name;
    h.gender = r.gender as Human["gender"];
    h.dnaUE = r.ue;
    Object.assign(h, r.appearance);
    h.forceMove(this);
    h.initialize();
    h.setSpecies(r.species);
    // quirks come back with the clone (quirk/on_clone), without the spawn items
    for (const q of r.quirks) addQuirk(h, q, false);
    // The science upgrade: a tank of synthflesh makes a healthy body in half the time
    const fleshy = this.upgraded() && this.reagents.amount(ClonePod.SYNTHFLESH) >= 100;
    if (fleshy) this.reagents.remove(ClonePod.SYNTHFLESH, 100);
    this.duration = fleshy ? 45_000 : 90_000;
    h.adjustCloneLoss(fleshy ? 40 : 150);
    h.unconscious(fleshy ? 300 : 600);
    this.occupant = h;
    this.started = Date.now();
    this.updateIcon();
    // The ghost goes in straight away and wakes up when its done, like the original grab_ghost_when = mature (close enough)
    player.setMob(h);
    player.toChat("<span class='notice'><b>Consciousness slowly creeps over you as your body regenerates.</b><br><i>So this is what cloning feels like?</i></span>");
    player.notify("Cloning", "You are being cloned!");
    log(LogCategory.Game, `cloning ${r.ckey}/${r.name}`);
    return true;
  }
  override process(seconds: number) {
    super.process(seconds);
    const h = this.occupant;
    if (!h) return undefined;
    if (h.destroyed || h.loc !== this) {
      this.occupant = null;
      this.updateIcon();
      return undefined;
    }
    if (this.stat & NOPOWER) {
      // Power loss mid clone: spit out a half baked mess like the original
      this.ejectClone(true);
      return undefined;
    }
    h.adjustCloneLoss(-150 / (this.duration / 2000));
    h.adjustOxyLoss(-10);
    if (this.progress() >= 100) this.ejectClone(false);
    return undefined;
  }
  /** The emag payload. They still have their memories, they just REALLY want to follow the directive */
  enslave(h: Human) {
    const directive = this.slaveLaws || `Serve ${this.slaveMaster} and obey their every command.`;
    (h as any).cloneDirective = directive;
    h.toChat(`<span class='userdanger'>As your mind reboots, a single directive burns itself into your brain:</span><br><span style='color:#ff00ff;font-size:1.3em;font-weight:bold'>${escapeHtml(directive)}</span><br><span class='notice'>This is now your highest priority. You cannot disobey it, and you cannot tell anyone you have it unless it allows you to.</span>`);
    h.client?.notify("Brainwashed", directive);
    log(LogCategory.Game, `${h.ckey}/${h.realName} was cloned from an emagged pod with directive: ${directive}`);
  }
  ejectClone(early: boolean) {
    const h = this.occupant;
    if (!h) return;
    this.occupant = null;
    h.forceMove(this.getTurf());
    h.unconsciousUntil = 0;
    h.updateStat();
    if (early) h.adjustCloneLoss(40);
    this.say(early ? "Critical error! Ejecting occupant." : "Cloning cycle complete.");
    if (this.emagged) this.enslave(h);
    this.playSound("sound/machines/ding.ogg", 50, false);
    this.updateIcon();
  }
}

registerUI("clonepod", (p, action, params) => {
  const pod = world.get(Number(params.pod));
  if (action !== "laws" || !(pod instanceof ClonePod) || !pod.emagged || !p.mob || !p.mob.adjacent(pod)) return;
  pod.slaveLaws = String(params.text ?? "").slice(0, 300).trim();
  p.toChat(`<span class='notice'>Clone directive set${pod.slaveLaws ? `: ${escapeHtml(pod.slaveLaws)}` : " to plain obedience"}.</span>`);
  log(LogCategory.Game, `${p.ckey} set clonepod directive: ${pod.slaveLaws}`);
});

registerType("/obj/item/healthanalyzer", HealthAnalyzer);
registerType("/obj/item/defibrillator", Defibrillator);
registerType("/obj/item/twohanded/shockpaddles", Paddles);
registerType("/obj/machinery/sleeper", Sleeper);
registerType("/obj/machinery/dna_scannernew", DnaScanner);
registerType("/obj/machinery/computer/cloning", CloningConsole);
registerType("/obj/machinery/clonepod", ClonePod);
void prob;
