// Modular computers. Ported from modules/modular_computers/computers: the shared computer (item/computer.dm and
// its components, power, UI and damage files), laptops, tablets, the processor that runs inside a console, the
// console machinery and every preset. The NTOS screen and each program draw into one browser window.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER } from "../machinery/machinery";
import { SSobj } from "../../controllers/subsystems";
import { openUI, updateUIs, closeAllFor, type UIHost } from "../ui";
import { Silicon } from "../mobs/silicon";
import { Observer } from "../mobs/observer";
import { stationTime } from "../util";
import { ntnet } from "./ntnet";
import { e, link, makeProgram, Program, PROGRAM_CONSOLE, PROGRAM_LAPTOP, PROGRAM_TABLET, PROGRAM_STATE_ACTIVE, PROGRAM_STATE_BACKGROUND, PROGRAM_STATE_KILLED } from "./programs";
import { Hardware, HardDrive, PortableDrive, ProcessorUnit, BatteryModule, Recharger, NetworkCard, CardSlot, AiSlot, Printer, MC_CPU, MC_HDD, MC_SDD, MC_CARD, MC_NET, MC_PRINT, MC_CELL, MC_CHARGE, MC_AI } from "./hardware";

const CELLRATE = 0.002;

export class ModularComputer extends Item implements UIHost {
  override type = "/obj/item/modular_computer";
  enabled = false;
  /** The screen is open (laptops close) */
  screenOn = true;
  activeProgram: Program | null = null;
  idleThreads: Program[] = [];
  hardwareFlag = 0;
  lastPowerUsage = 0;
  baseActivePowerUsage = 50;
  baseIdlePowerUsage = 5;
  iconStateUnpowered: string | null = null;
  iconStatePowered: string | null = null;
  iconStateMenu = "menu";
  /** Largest hardware weight class it fits: tablets 1, laptops 2, consoles 4 */
  maxHardwareSize = 0;
  steelSheetCost = 5;
  integrity = 100;
  failureThreshold = 50;
  components = new Map<string, Hardware>();
  /** What represents us in the world: ourselves, or the console we run inside */
  physical: Atom | null = null;
  hasLight = false;
  lightOn = false;
  compLightLuminosity = 3;
  compLightColor = "#FFFFFF";
  lastProcess = 0;
  uiKind = "tgui_page";
  uiSize: [number, number] = [500, 560];

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
    installItemPreset(this);
    this.updateIcon();
  }
  override destroy() {
    this.killProgram(true);
    SSobj.processing.delete(this);
    for (const h of [...this.components.values()]) {
      this.components.delete(h.deviceType);
      h.host = null;
      h.qdel();
    }
    closeAllFor(this);
    super.destroy();
  }
  physicalAtom(): Atom {
    return this.physical && !this.physical.destroyed ? this.physical : this;
  }
  allComponents() {
    return [...this.components.values()];
  }
  hardDrive() {
    return (this.components.get(MC_HDD) as HardDrive | undefined) ?? null;
  }
  portableDrive() {
    return (this.components.get(MC_SDD) as PortableDrive | undefined) ?? null;
  }
  battery() {
    return (this.components.get(MC_CELL) as BatteryModule | undefined) ?? null;
  }
  recharger() {
    return (this.components.get(MC_CHARGE) as Recharger | undefined) ?? null;
  }
  networkCard() {
    return (this.components.get(MC_NET) as NetworkCard | undefined) ?? null;
  }
  cardSlot() {
    return (this.components.get(MC_CARD) as CardSlot | undefined) ?? null;
  }
  aiSlot() {
    return (this.components.get(MC_AI) as AiSlot | undefined) ?? null;
  }
  printer() {
    return (this.components.get(MC_PRINT) as Printer | undefined) ?? null;
  }
  cpu() {
    return (this.components.get(MC_CPU) as ProcessorUnit | undefined) ?? null;
  }
  findHardwareByName(name: string) {
    return this.allComponents().find((h) => h.name === name) ?? null;
  }
  get broken() {
    return this.integrity <= this.failureThreshold;
  }

  // ---- components ----
  canInstallComponent(h: Hardware, user: Mob | null) {
    if (!h.canInstall(this, user)) return false;
    if (h.wClass > this.maxHardwareSize) return user?.toChat(`<span class='warning'>This component is too large for ${e(this.name)}!</span>`), false;
    const there = this.components.get(h.deviceType);
    if (there) return user?.toChat(`<span class='warning'>This computer's hardware slot is already occupied by ${e(there.name)}.</span>`), false;
    return true;
  }
  installComponent(h: Hardware, user: Mob | null = null) {
    if (!this.canInstallComponent(h, user)) return false;
    if (user && !user.transferItemTo(h, this)) return false;
    this.components.set(h.deviceType, h);
    user?.toChat(`<span class='notice'>You install ${e(h.name)} into ${e(this.name)}.</span>`);
    h.host = this;
    h.forceMove(this);
    h.onInstall(this, user);
    return true;
  }
  uninstallComponent(h: Hardware, user: Mob | null = null) {
    if (h.host !== this) return false;
    this.components.delete(h.deviceType);
    user?.toChat(`<span class='notice'>You remove ${e(h.name)} from ${e(this.name)}.</span>`);
    if (!h.destroyed) h.forceMove(this.physicalAtom().getTurf());
    h.host = null;
    h.onRemove(this, user);
    if (this.enabled && !this.usePower()) this.shutdownComputer();
    this.updateIcon();
    return true;
  }

  // ---- power ----
  /** Charger first, then the battery */
  usePower(amount = 0) {
    if (this.checkPowerOverride()) return true;
    const r = this.recharger();
    if (r?.checkFunctionality() && r.usePower(amount)) return true;
    const cell = this.battery()?.cell;
    if (cell?.charge) {
      if (cell.use(amount * CELLRATE)) return true;
      // Drain what's left anyway
      cell.use(Math.min(amount * CELLRATE, cell.charge));
    }
    return false;
  }
  checkPowerOverride() {
    return false;
  }
  givePower(amount: number) {
    return this.battery()?.cell?.give(amount) ?? 0;
  }
  powerFailure() {
    if (!this.enabled) return;
    this.activeProgram?.eventPowerFailure(false);
    for (const p of this.idleThreads) p.eventPowerFailure(true);
    this.shutdownComputer(false);
  }
  handlePower() {
    this.recharger()?.process();
    let usage = this.screenOn ? this.baseActivePowerUsage : this.baseIdlePowerUsage;
    for (const h of this.components.values()) if (h.enabled) usage += h.powerUsage;
    if (this.usePower(usage)) {
      this.lastPowerUsage = usage;
      return true;
    }
    this.powerFailure();
    return false;
  }

  // ---- running ----
  getNtnetStatus(feature = 0) {
    return this.networkCard()?.getSignal(feature) ?? 0;
  }
  addLog(text: string) {
    if (!this.getNtnetStatus()) return false;
    ntnet.addLog(text, this.networkCard());
    return true;
  }
  process() {
    // The original ran every two seconds
    if (Date.now() - this.lastProcess < 1900) return;
    this.lastProcess = Date.now();
    if (!this.enabled) {
      this.lastPowerUsage = 0;
      return;
    }
    if (this.broken) return void this.shutdownComputer();
    const a = this.activeProgram;
    if (a?.requiresNtnet && !this.getNtnetStatus(a.requiresNtnetFeature)) a.eventNetworkFailure(false);
    for (const p of this.idleThreads) if (p.requiresNtnet && !this.getNtnetStatus(p.requiresNtnetFeature)) p.eventNetworkFailure(true);
    if (this.activeProgram) {
      if (this.activeProgram.programState !== PROGRAM_STATE_KILLED) {
        this.activeProgram.processTick();
        this.activeProgram.ntnetStatus = this.getNtnetStatus();
      } else this.activeProgram = null;
    }
    for (const p of [...this.idleThreads]) {
      if (p.programState !== PROGRAM_STATE_KILLED) {
        p.processTick();
        p.ntnetStatus = this.getNtnetStatus();
      } else this.idleThreads = this.idleThreads.filter((x) => x !== p);
    }
    this.handlePower();
    updateUIs(this.uiHost());
  }
  turnOn(user: Mob) {
    const synth = user instanceof Silicon;
    if (this.broken) {
      user.toChat(synth ? `<span class='warning'>You send an activation signal to ${e(this.name)}, but it responds with an error code. It must be damaged.</span>` : "<span class='warning'>You press the power button, but the computer fails to boot up, displaying variety of errors before shutting down again.</span>");
      return;
    }
    // A recharger switches on with the computer, so it can run without a battery
    const r = this.recharger();
    if (r) r.enabled = true;
    if (this.cpu() && this.usePower()) {
      user.toChat(synth ? `<span class='notice'>You send an activation signal to ${e(this.name)}, turning it on.</span>` : `<span class='notice'>You press the power button and start up ${e(this.name)}.</span>`);
      this.enabled = true;
      this.updateIcon();
      this.openScreen(user);
    } else user.toChat(synth ? `<span class='warning'>You send an activation signal to ${e(this.name)} but it does not respond.</span>` : `<span class='warning'>You press the power button but ${e(this.name)} does not respond.</span>`);
  }
  shutdownComputer(loud = true) {
    this.killProgram(true);
    for (const p of this.idleThreads) p.killProgram(true);
    this.idleThreads = [];
    if (loud) this.physicalAtom().visibleMessage(`<span class='notice'>${e(this.name)} shuts down.</span>`);
    this.enabled = false;
    this.updateIcon();
    closeAllFor(this.uiHost());
  }
  killProgram(forced = false) {
    if (this.activeProgram) {
      this.activeProgram.killProgram(forced);
      this.activeProgram = null;
    }
    this.updateIcon();
  }
  runProgram(user: Mob, name: string) {
    const p = this.hardDrive()?.findFileByName(name);
    if (!(p instanceof Program)) return user.toChat(`<span class='danger'>${e(this.name)}'s screen shows "I/O ERROR - Unable to run program" warning.</span>`);
    p.computer = this;
    if (!p.isSupportedByHardware(this.hardwareFlag, true, user)) return;
    // Already running: bring it to the front
    if (this.idleThreads.includes(p)) {
      p.programState = PROGRAM_STATE_ACTIVE;
      this.activeProgram = p;
      this.idleThreads = this.idleThreads.filter((x) => x !== p);
      return void this.updateIcon();
    }
    const cpu = this.cpu();
    if (!cpu || this.idleThreads.length > cpu.maxIdlePrograms) return user.toChat(`<span class='danger'>${e(this.name)} displays a "Maximal CPU load reached. Unable to run another program." error.</span>`);
    if (p.requiresNtnet && !this.getNtnetStatus(p.requiresNtnetFeature)) return user.toChat(`<span class='danger'>${e(this.name)}'s screen shows "Unable to connect to NTNet. Please retry. If problem persists contact your system administrator." warning.</span>`);
    if (p.runProgram(user)) {
      this.activeProgram = p;
      this.updateIcon();
    }
  }
  minimize() {
    if (!this.activeProgram || !this.cpu()) return;
    this.idleThreads.push(this.activeProgram);
    this.activeProgram.programState = PROGRAM_STATE_BACKGROUND;
    this.activeProgram = null;
    this.updateIcon();
  }

  // ---- interaction ----
  /** Where the window belongs: the console for a processor, otherwise us */
  uiHost(): UIHost & Atom {
    const p = this.physicalAtom();
    return ((p as unknown as UIHost).uiData ? p : this) as UIHost & Atom;
  }
  openScreen(user: Mob) {
    if (!this.enabled || !this.usePower()) return;
    // Silicons don't need the screen, they talk to it wirelessly
    if (!this.screenOn && !(user instanceof Silicon)) return;
    if (!this.activeProgram && !this.hardDrive()?.storedFiles.length) return user.toChat(`<span class='danger'>${e(this.name)} beeps three times, its screen displaying a "DISK ERROR" warning.</span>`);
    openUI(user, this.uiHost());
  }
  interact(user: Mob) {
    if (this.enabled) this.openScreen(user);
    else this.turnOn(user);
  }
  override attackSelf(user: Mob) {
    this.interact(user);
  }
  override attackAI(user: Mob) {
    this.interact(user);
    return true;
  }
  uiCanUse(user: Mob) {
    if (user instanceof Silicon || user instanceof Observer) return true;
    const p = this.physicalAtom();
    return (user.adjacent(p) || p.loc === user) && !user.incapacitated();
  }
  header() {
    const cell = this.battery()?.cell;
    const batt = cell ? `${Math.round((cell.charge / cell.maxcharge) * 100)} %` : "N/C";
    const signal = ["No signal", "Low signal", "High signal", "Wired"][this.getNtnetStatus()] ?? "No signal";
    const bg = this.idleThreads.map((p) => e(p.filedesc)).join(", ");
    let h = `<div class='statusDisplay'><small>${stationTime(world.time)} | Battery: ${batt}${this.recharger()?.enabled ? " (charging)" : ""} | NTNet: ${signal}${bg ? ` | Background: ${bg}` : ""}</small><br>`;
    if (this.activeProgram) h += `${link("PC_exit", "Exit program")} ${link("PC_minimize", "Minimize")} `;
    h += link("PC_shutdown", "Shutdown");
    return `${h}</div>`;
  }
  uiData(user: Mob) {
    if (!this.enabled) return { html: "<i>The screen is dark.</i>" };
    if (this.activeProgram && this.activeProgram.programState === PROGRAM_STATE_ACTIVE) return { html: `${this.header()}<h2>${e(this.activeProgram.filedesc)}</h2>${this.activeProgram.ui(user)}` };
    let html = `${this.header()}<h2>NTOS Main menu</h2>`;
    for (const f of this.hardDrive()?.storedFiles ?? []) {
      if (!(f instanceof Program)) continue;
      const running = this.idleThreads.includes(f);
      html += `<div class='statusDisplay'>${link("PC_runprogram", `<b>${e(f.filedesc)}</b>`, { name: f.filename })}${running ? ` <i>(running)</i> ${link("PC_killprogram", "Kill", { name: f.filename })}` : ""}</div>`;
    }
    if (this.hasLight) {
      html += `<br>${link("PC_toggle_light", this.lightOn ? "Flashlight: on" : "Flashlight: off")} `;
      html += link("PC_light_color", `Color <span style='color:${e(this.compLightColor)}'>&#9632;</span>`, {}, " data-prompt='Choose a new color for the flashlight (#RRGGBB).'");
    }
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "PC_exit":
        this.killProgram();
        return true;
      case "PC_shutdown":
        this.shutdownComputer();
        return true;
      case "PC_minimize":
        this.minimize();
        return true;
      case "PC_killprogram": {
        const p = this.hardDrive()?.findFileByName(String(params.name));
        if (!(p instanceof Program) || p.programState === PROGRAM_STATE_KILLED) return true;
        p.killProgram(true);
        this.idleThreads = this.idleThreads.filter((x) => x !== p);
        user.toChat(`<span class='notice'>Program ${e(p.filename)}.${p.filetype} with PID ${100 + Math.floor(Math.random() * 900)} has been killed.</span>`);
        return true;
      }
      case "PC_runprogram":
        this.runProgram(user, String(params.name));
        return true;
      case "PC_toggle_light":
        if (!this.hasLight) return false;
        this.lightOn = !this.lightOn;
        this.applyLight();
        return true;
      case "PC_light_color": {
        const c = String(params.value ?? "").trim();
        if (!/^#[0-9a-fA-F]{6}$/.test(c)) return true;
        const n = parseInt(c.slice(1), 16);
        // Colors too dark are rejected
        if (((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255) < 200) return user.toChat("<span class='warning'>That color is too dark! Choose a lighter one.</span>"), true;
        this.compLightColor = c;
        this.applyLight();
        return true;
      }
    }
    // Everything else belongs to the program on screen
    if (this.activeProgram?.programState === PROGRAM_STATE_ACTIVE) return this.activeProgram.act(user, action, params);
    return false;
  }
  applyLight() {
    const p = this.physicalAtom();
    p.lightColor = this.compLightColor;
    p.lightRange = this.lightOn ? this.compLightLuminosity : 0;
  }
  override emagAct(user: Mob) {
    if (this.emagged) return user.toChat(`<span class='warning'>${e(this.name)} was already emagged.</span>`), false;
    this.emagged = true;
    user.toChat(`<span class='notice'>You emag ${e(this.name)}. Its screen briefly shows a "OVERRIDE ACCEPTED: New software downloads available." message.</span>`);
    return true;
  }
  override altClick(user: Mob) {
    if (user instanceof Silicon || !user.adjacent(this.physicalAtom()) || user.incapacitated()) return false;
    const disk = this.portableDrive();
    if (disk) {
      if (this.uninstallComponent(disk, user)) user.putInHands(disk);
      return true;
    }
    if (this.cardSlot()?.tryEject(0, user)) return true;
    this.aiSlot()?.tryEject(0, user);
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    for (const h of this.components.values()) if (h.tryInsert(item, user)) return true;
    if (item instanceof Hardware) {
      this.installComponent(item, user);
      return true;
    }
    if (item.isTool("wrench")) {
      if (this.components.size) return user.toChat(`<span class='warning'>Remove all components from ${e(this.name)} before disassembling it.</span>`), true;
      world.spawn("/obj/item/stack/sheet/metal", this.physicalAtom().getTurf()!, { amount: this.steelSheetCost });
      this.physicalAtom().visibleMessage(`${e(this.name)} has been disassembled by ${e(user.name)}.`);
      this.relayQdel();
      this.qdel();
      return true;
    }
    if (item.isTool("welder")) {
      if (this.integrity >= this.maxIntegrityValue()) return user.toChat(`<span class='warning'>${e(this.name)} does not require repairs.</span>`), true;
      user.toChat(`<span class='notice'>You begin repairing damage to ${e(this.name)}...</span>`);
      if (await item.useTool(this.physicalAtom(), user, 20, 50)) {
        this.integrity = this.maxIntegrityValue();
        user.toChat(`<span class='notice'>You repair ${e(this.name)}.</span>`);
        this.updateIcon();
      }
      return true;
    }
    if (item.isTool("screwdriver")) {
      if (!this.components.size) return user.toChat("<span class='warning'>This device doesn't have any components installed.</span>"), true;
      // No list prompt: each screwdriver use takes out the last component that isn't a slot item
      const h = this.allComponents().reverse()[0];
      this.uninstallComponent(h, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  maxIntegrityValue() {
    return 100;
  }
  /** Damage spills onto components: bullets and lasers more than anything */
  takeComputerDamage(amount: number, flag: string | null = null) {
    this.integrity = Math.max(0, this.integrity - amount);
    let chance = Math.min(50, Math.max(amount * 0.1, 1 - this.integrity / this.maxIntegrityValue()));
    if (flag === "bullet") chance = amount * 0.5;
    if (flag === "laser") chance = amount * 0.66;
    for (const h of this.components.values()) if (Math.random() * 100 < chance) h.damage += Math.round(amount * 0.5);
    if (this.integrity <= 0) this.breakApart();
    this.updateIcon();
  }
  override exAct(severity: number) {
    this.takeComputerDamage([0, 100, 50, 20][severity] ?? 0);
  }
  override empAct(severity: number) {
    for (const h of this.components.values()) if (Math.random() < 0.5) h.damage += severity === 1 ? 30 : 15;
  }
  breakApart() {
    const t = this.physicalAtom().getTurf();
    this.physicalAtom().visibleMessage(`${e(this.name)} breaks apart!`);
    if (t) world.spawn("/obj/item/stack/sheet/metal", t, { amount: Math.max(1, Math.round(this.steelSheetCost / 2)) });
    for (const h of [...this.components.values()]) {
      this.uninstallComponent(h);
      if (Math.random() < 0.25) h.damage += 10 + Math.floor(Math.random() * 21);
    }
    this.relayQdel();
    this.qdel();
  }
  /** The processor passes deletion up to its console */
  relayQdel() {}
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.broken) user.toChat("<span class='danger'>It is heavily damaged!</span>");
    else if (this.integrity < this.maxIntegrityValue()) user.toChat("<span class='warning'>It is damaged.</span>");
    for (const line of partsExamine(this, user)) user.toChat(line);
    return out;
  }
  override updateIconState() {
    this.iconState = (this.enabled ? this.iconStatePowered : this.iconStateUnpowered) ?? this.iconState;
  }
  override buildOverlays() {
    const o: { icon: string; state: string }[] = [];
    if (this.enabled) o.push({ icon: this.icon, state: this.activeProgram?.programIconState ?? this.iconStateMenu });
    if (this.broken) o.push({ icon: this.icon, state: "bsod" }, { icon: this.icon, state: "broken" });
    return o;
  }
}

/** get_modular_computer_parts_examine */
export function partsExamine(c: ModularComputer, user: Mob) {
  const out: string[] = [];
  const near = user.adjacent(c.physicalAtom());
  const ai = c.aiSlot();
  if (ai) {
    if (ai.storedCard) {
      out.push(near ? `It has a slot installed for an intelliCard which contains: ${e(ai.storedCard.name)}` : "It has a slot installed for an intelliCard, which appears to be occupied.");
      out.push("<span class='info'>Alt-click to eject the intelliCard.</span>");
    } else out.push("It has a slot installed for an intelliCard.");
  }
  const cs = c.cardSlot();
  if (cs) {
    const a = cs.storedCard, b = cs.storedCard2;
    if (a || b) {
      out.push(near ? `It has two slots for identification cards installed${a && b ? ` which contain ${e(a.name)} and ${e(b.name)}` : `, one of which contains ${e((a ?? b)!.name)}`}.` : `It has two slots for identification cards installed, ${a && b ? "both of which appear" : "and one of them appears"} to be occupied.`);
      out.push(`<span class='info'>Alt-click to eject the identification card${a && b ? "s" : ""}.</span>`);
    } else out.push("It has two slots installed for identification cards.");
  }
  const p = c.printer();
  if (p) {
    out.push("It has a printer installed.");
    if (near) out.push(`The printer's paper levels are at: ${p.storedPaper}/${p.maxPaper}.`);
  }
  return out;
}

// ---- laptops ----
export class Laptop extends ModularComputer {
  override type = "/obj/item/modular_computer/laptop";
  override hardwareFlag = PROGRAM_LAPTOP;
  override maxHardwareSize = 2;
  override screenOn = false;
  override iconStatePowered = "laptop";
  override iconStateUnpowered = "laptop-off";
  startOpen = true;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/modular_computer/laptop/buildable")) this.startOpen = false;
    if (this.startOpen && !this.screenOn) this.toggleOpen(null);
  }
  override updateIconState() {
    if (!this.screenOn) this.iconState = "laptop-closed";
    else super.updateIconState();
  }
  override buildOverlays() {
    return this.screenOn ? super.buildOverlays() : [];
  }
  toggleOpen(user: Mob | null) {
    user?.toChat(`<span class='notice'>You ${this.screenOn ? "close" : "open"} ${e(this.name)}.</span>`);
    // Open laptops are bulky and slow you down
    this.wClass = this.screenOn ? 3 : 4;
    this.slowdown = this.screenOn ? 0 : 1;
    this.screenOn = !this.screenOn;
    this.updateIcon();
  }
  tryToggleOpen(user: Mob) {
    if (user instanceof Silicon) return;
    // No opening it in a backpack
    if (!this.loc?.isTurf?.() && this.loc !== user) return;
    if (!user.adjacent(this) && this.loc !== user) return;
    this.toggleOpen(user);
  }
  override attackSelf(user: Mob) {
    if (!this.screenOn) this.tryToggleOpen(user);
    else super.attackSelf(user);
  }
  override attackHand(user: Mob) {
    if (this.screenOn && this.loc?.isTurf?.()) {
      this.attackSelf(user);
      return true;
    }
    return super.attackHand(user);
  }
  override altClick(user: Mob) {
    if (this.screenOn) {
      this.tryToggleOpen(user);
      return true;
    }
    return super.altClick(user);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.screenOn) user.toChat("<span class='notice'>Alt-click to close it.</span>");
    return out;
  }
}

// ---- tablets ----
const FINISHES = ["red", "blue", "brown", "green", "black"];
export class Tablet extends ModularComputer {
  override type = "/obj/item/modular_computer/tablet";
  override hardwareFlag = PROGRAM_TABLET;
  override maxHardwareSize = 1;
  override steelSheetCost = 1;
  override hasLight = true;
  override compLightLuminosity = 2.3;
  finishColor: string | null = null;
  override initialize() {
    if (this.isType("/obj/item/modular_computer/tablet/syndicate_contract_uplink")) {
      this.finishColor = "red";
      this.iconStateMenu = "hostile";
      this.compLightLuminosity = 4.3;
    }
    if (!this.finishColor) this.finishColor = FINISHES[Math.floor(Math.random() * FINISHES.length)];
    this.iconStatePowered = this.iconStateUnpowered = `tablet-${this.finishColor}`;
    super.initialize();
  }
}

// ---- the processor inside a console ----
export class ComputerProcessor extends ModularComputer {
  override type = "/obj/item/modular_computer/processor";
  machine: ModularConsole | null = null;
  override initialize() {
    super.initialize();
    // The console processes us
    SSobj.processing.delete(this);
  }
  override relayQdel() {
    this.machine?.qdel();
  }
  override updateIcon() {
    super.updateIcon();
    this.machine?.updateIcon();
  }
  override shutdownComputer(loud = true) {
    if (!this.machine) return;
    super.shutdownComputer(loud);
    this.machine.updateIcon();
  }
  override maxIntegrityValue() {
    return this.machine?.maxIntegrity ?? 300;
  }
}

// ---- consoles ----
export class ModularConsole extends Machinery implements UIHost {
  override type = "/obj/machinery/modular_computer/console";
  cpu: ComputerProcessor | null = null;
  hardwareFlag = PROGRAM_CONSOLE;
  maxHardwareSize = 4;
  steelSheetCost = 10;
  lightStrength = 2;
  baseActivePowerUsage = 500;
  baseIdlePowerUsage = 100;
  /** Names the network card after the area and department */
  consoleDepartment = "";
  uiKind = "tgui_page";
  uiSize: [number, number] = [500, 560];
  override initialize() {
    super.initialize();
    const cpu = world.spawn<ComputerProcessor>("/obj/item/modular_computer/processor", this);
    cpu.machine = this;
    cpu.physical = this;
    cpu.hardwareFlag = this.hardwareFlag;
    cpu.maxHardwareSize = this.maxHardwareSize;
    cpu.steelSheetCost = this.steelSheetCost;
    cpu.integrity = 300;
    cpu.failureThreshold = 150;
    cpu.baseActivePowerUsage = this.baseActivePowerUsage;
    cpu.baseIdlePowerUsage = this.baseIdlePowerUsage;
    cpu.screenOn = true;
    this.cpu = cpu;
    if (!this.isType("/obj/machinery/modular_computer/console/buildable")) {
      const card = world.spawn<NetworkCard>("/obj/item/computer_hardware/network_card/wired", null);
      cpu.installComponent(card);
      cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/recharger/APC", null));
      // Consoles get the big drives
      cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/hard_drive/super", null));
      const area = this.getTurf()?.area?.name;
      const tag = area ? `${area}${this.consoleDepartment ? ` ${this.consoleDepartment}` : ""} Console` : this.consoleDepartment ? `${this.consoleDepartment} Console` : "Unknown Console";
      card.identificationString = tag.replace(/ /g, "_").replace(/-/g, "").replace(/__/g, "_");
    }
    this.installPreset();
    this.updateIcon();
  }
  /** Presets: hardware and programs by type */
  installPreset() {
    const preset = CONSOLE_PRESETS.find(([p]) => this.isType(p));
    const cpu = this.cpu!;
    if (!this.isType("/obj/machinery/modular_computer/console/preset")) return;
    cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/processor_unit", null));
    if (!preset) return;
    const [, opts] = preset;
    this.consoleDepartment = opts.department;
    const card = cpu.networkCard();
    if (card) {
      const area = this.getTurf()?.area?.name ?? "";
      card.identificationString = `${area} ${opts.department} Console`.trim().replace(/ /g, "_").replace(/-/g, "").replace(/__/g, "_");
    }
    if (opts.idSlot) cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/card_slot", null));
    if (opts.printer) cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/printer", null));
    if (opts.ai) cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/ai_slot", null));
    for (const p of opts.programs) {
      const prg = makeProgram(p);
      if (prg) cpu.hardDrive()?.storeFile(prg);
    }
  }
  override destroy() {
    const cpu = this.cpu;
    this.cpu = null;
    if (cpu && !cpu.destroyed) {
      cpu.machine = null;
      cpu.qdel();
    }
    super.destroy();
  }
  override process() {
    if (this.cpu) {
      this.cpu.name = this.name;
      this.cpu.lastProcess = 0;
      this.cpu.process();
    }
    return super.process(2);
  }
  override powerChange() {
    // A console with its own battery keeps going
    if (this.cpu?.usePower()) {
      this.stat &= ~NOPOWER;
      this.updateIcon();
      return;
    }
    super.powerChange();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = !this.cpu?.enabled && (this.stat & NOPOWER || !this.cpu?.usePower()) ? "console-off" : "console";
  }
  override buildOverlays() {
    const cpu = this.cpu;
    const o: { icon: string; state: string }[] = [];
    if (!cpu || !cpu.enabled) {
      if (!(this.stat & NOPOWER) && cpu?.usePower()) o.push({ icon: this.icon, state: "standby" });
      this.lightRange = 0;
    } else {
      this.lightRange = this.lightStrength;
      o.push({ icon: this.icon, state: cpu.activeProgram?.programIconState ?? "menu" });
    }
    if (cpu?.broken) o.push({ icon: this.icon, state: "bsod" }, { icon: this.icon, state: "broken" });
    return o;
  }
  override attackHand(user: Mob) {
    if (!this.cpu) return false;
    this.cpu.interact(user);
    return true;
  }
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }
  override attackBy(item: Item, user: Mob) {
    if (this.cpu) return this.cpu.attackBy(item, user) as unknown as boolean;
    return super.attackBy(item, user);
  }
  override altClick(user: Mob) {
    return this.cpu?.altClick(user) ?? false;
  }
  override emagAct(user: Mob) {
    return this.cpu ? this.cpu.emagAct(user) : true;
  }
  override exAct(severity: number) {
    this.cpu?.exAct(severity);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.cpu?.empAct(severity);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.cpu) for (const line of partsExamine(this.cpu, user)) user.toChat(line);
    return out;
  }
  uiCanUse(user: Mob) {
    return this.cpu?.uiCanUse(user) ?? false;
  }
  uiData(user: Mob) {
    return this.cpu?.uiData(user) ?? { html: "" };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    return this.cpu?.uiAct(user, action, params) ?? false;
  }
}

type ConsolePreset = { department: string; idSlot?: boolean; printer?: boolean; ai?: boolean; programs: string[] };
const P = (name: string) => `/datum/computer_file/program/${name}`;
const CONSOLE_PRESETS: [string, ConsolePreset][] = [
  ["/obj/machinery/modular_computer/console/preset/engineering", { department: "Engineering", programs: [P("power_monitor"), P("alarm_monitor"), P("supermatter_monitor")] }],
  ["/obj/machinery/modular_computer/console/preset/research", { department: "Research", ai: true, programs: [P("ntnetmonitor"), P("nttransfer"), P("chatclient"), P("aidiag")] }],
  ["/obj/machinery/modular_computer/console/preset/command", { department: "Command", idSlot: true, printer: true, programs: [P("chatclient"), P("card_mod")] }],
  ["/obj/machinery/modular_computer/console/preset/civilian", { department: "Civilian", programs: [P("chatclient"), P("nttransfer")] }],
];

/** Laptop and tablet presets: hardware, then programs */
const ITEM_PRESETS: [string, { parts: [string, string?][]; programs?: string[] }][] = [
  ["/obj/item/modular_computer/laptop/preset/civillian", { parts: [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer"], ["hard_drive"], ["network_card"]], programs: [P("chatclient"), P("nttransfer")] }],
  ["/obj/item/modular_computer/laptop/preset", { parts: [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer"], ["hard_drive"], ["network_card"]] }],
  ["/obj/item/modular_computer/tablet/preset/cheap", { parts: [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer/micro"], ["hard_drive/small"], ["network_card"]] }],
  ["/obj/item/modular_computer/tablet/preset/advanced", { parts: [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer"], ["hard_drive/small"], ["network_card"], ["card_slot"], ["printer/mini"]] }],
  ["/obj/item/modular_computer/tablet/preset/cargo", { parts: [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer"], ["hard_drive/small"], ["network_card"], ["printer/mini"]] }],
  ["/obj/item/modular_computer/tablet/syndicate_contract_uplink/preset/uplink", { parts: [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer"], ["hard_drive/small/syndicate"], ["network_card"], ["card_slot"], ["printer/mini"]], programs: [P("contract_uplink")] }],
];
function installItemPreset(a: ModularComputer) {
  if (a instanceof ComputerProcessor) return;
  const preset = ITEM_PRESETS.find(([p]) => a.isType(p));
  if (!preset) return;
  for (const [part, cell] of preset[1].parts) {
    const h = world.spawn<Hardware>(`/obj/item/computer_hardware/${part}`, null);
    if (cell && h instanceof BatteryModule) h.withCell(cell);
    a.installComponent(h);
  }
  for (const p of preset[1].programs ?? []) {
    const prg = makeProgram(p);
    if (prg) a.hardDrive()?.storeFile(prg);
  }
}

registerType("/obj/item/modular_computer", ModularComputer);
registerType("/obj/item/modular_computer/laptop", Laptop);
registerType("/obj/item/modular_computer/tablet", Tablet);
registerType("/obj/item/modular_computer/processor", ComputerProcessor);
registerType("/obj/machinery/modular_computer", ModularConsole);
void [PortableDrive, MC_SDD, MC_CARD, MC_NET, MC_PRINT, MC_CELL, MC_CHARGE, MC_AI, MC_CPU, PROGRAM_STATE_BACKGROUND];
