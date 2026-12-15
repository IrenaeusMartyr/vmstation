// Modular computers. Ported from modules/modular_computers/computers: the shared computer (item/computer.dm,
// computer_components.dm, computer_damage.dm, computer_power.dm, computer_ui.dm and _modular_computer_shared.dm),
// laptops, tablets and their presets, the processor a console runs on (processor.dm), and the console machinery
// (machinery/modular_computer.dm, modular_console.dm, console_presets.dm). The computer's one window shows the NTOS
// main menu or, while one runs in the foreground, the active program's own interface.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { ArmorType } from "../../engine/obj";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER } from "../machinery/machinery";
import type { Projectile } from "../combat/weapons";
import { SSobj } from "../../controllers/subsystems";
import { openUI, closeAllFor, type UIHost } from "../ui";
import { prompts } from "../input";
import { Silicon } from "../mobs/silicon";
import { Living } from "../mobs/living";
import { colorHex2num, prob, rand, stationTimeTimestamp } from "../util";
import { ntnet } from "./ntnet";
import { Program, ProgramState, PROGRAM_CONSOLE, PROGRAM_LAPTOP, PROGRAM_TABLET } from "./programs";
import { MC, CELLRATE, Hardware, HardDrive, PortableDrive, ProcessorUnit, BatteryModule, Recharger, NetworkCard, CardSlot, AiSlot, Printer } from "./hardware";
import type { IdCard } from "../items/items";

/** The NTOS main menu window: ui_interact()'s "ntos_main", "NTOS Main menu", 400x500 */
const MAIN_MENU: { kind: string; title: string; size: [number, number] } = { kind: "ntos_main", title: "NTOS Main menu", size: [400, 500] };

const isAdminGhost = (M: Mob) => M.isType("/mob/dead/observer") && M.hasUnlimitedAccess();
/** canUseTopic(src, BE_CLOSE): only the living have it */
const canUseTopicClose = (user: Mob, A: Atom) => user instanceof Living && user.canUseTopic(A, true);

/** /obj/item/modular_computer */
export class ModularComputer extends Item implements UIHost {
  override type = "/obj/item/modular_computer";
  /** Whether the computer is turned on */
  enabled = false;
  /** Whether the computer is active/opened/its screen is on */
  screenOn = true;
  /** A currently active program running on the computer */
  activeProgram: Program | null = null;
  /** A flag that describes this device type */
  hardwareFlag = 0;
  lastPowerUsage = 0;
  /** Power usage when the computer is open (screen is active) and can be interacted with */
  baseActivePowerUsage = 50;
  /** Power usage when the computer is idle and screen is off (currently only applies to laptops) */
  baseIdlePowerUsage = 5;
  /** Icon state when the computer is turned off */
  iconStateUnpowered: string | null = null;
  /** Icon state when the computer is turned on */
  iconStatePowered: string | null = null;
  /** Overlay when the computer is on with no program that overrides the screen */
  iconStateMenu: string | null = "menu";
  /** Maximal hardware w_class. Tablets/PDAs have 1, laptops 2, consoles 4 */
  maxHardwareSize = 0;
  /** Steel sheets refunded when disassembling an empty frame */
  steelSheetCost = 5;
  /** The "connection ports" in this computer and the components plugged into them */
  allComponents = new Map<MC, Hardware>();
  /** Idle programs on background. They still receive process calls but can't be interacted with */
  idleThreads: Program[] = [];
  /** What represents us in the world, for adjacency and the window: ourselves, or the console we run in */
  physical: Atom | null = null;
  /** A flashlight/LED light is installed */
  hasLight = false;
  lightOn = false;
  compLightLuminosity = 3;
  compLightColor = "#FFFFFF";
  /** The eject verbs the installed card slot, data disk and intelliCard slot add */
  private readonly ejectVerbs = new Set<MC>();

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
    if (!this.physical) this.physical = this;
    this.compLightColor = "#FFFFFF";
    this.idleThreads = [];
    this.updateIcon();
  }
  override destroy() {
    this.killProgram(true);
    SSobj.processing.delete(this);
    for (const CH of [...this.allComponents.values()]) {
      if (CH.computer !== this) continue;
      CH.onRemove(this);
      CH.computer = null;
      this.allComponents.delete(CH.deviceType as MC);
      CH.qdel();
    }
    closeAllFor(this.uiHost());
    this.physical = null;
    super.destroy();
  }

  // ---- parts ----
  part<T extends Hardware>(slot: MC): T | null {
    return (this.allComponents.get(slot) as T | undefined) ?? null;
  }
  hardDrive() {
    return this.part<HardDrive>(MC.HDD);
  }
  portableDrive() {
    return this.part<PortableDrive>(MC.SDD);
  }
  battery() {
    return this.part<BatteryModule>(MC.CELL);
  }
  recharger() {
    return this.part<Recharger>(MC.CHARGE);
  }
  networkCard() {
    return this.part<NetworkCard>(MC.NET);
  }
  cardSlot() {
    return this.part<CardSlot>(MC.CARD);
  }
  aiSlot() {
    return this.part<AiSlot>(MC.AI);
  }
  printer() {
    return this.part<Printer>(MC.PRINT);
  }
  cpu() {
    return this.part<ProcessorUnit>(MC.CPU);
  }
  get broken() {
    return this.objIntegrity <= this.integrityFailure;
  }

  // ---- verbs ----
  /** add_verb() */
  addVerb(path: string) {
    if (path === MC.CARD || path === MC.SDD || path === MC.AI) this.ejectVerbs.add(path);
  }
  /** remove_verb() */
  removeVerb(path: string) {
    this.ejectVerbs.delete(path as MC);
  }
  ejectVerbList() {
    const out: { name: string; label: string }[] = [];
    if (this.ejectVerbs.has(MC.CARD)) out.push({ name: "eject_id", label: "Eject ID" });
    if (this.ejectVerbs.has(MC.SDD)) out.push({ name: "eject_disk", label: "Eject Data Disk" });
    if (this.ejectVerbs.has(MC.AI)) out.push({ name: "eject_card", label: "Eject Intellicard" });
    return out;
  }
  contextVerbs(): { name: string; label: string }[] {
    return this.ejectVerbList();
  }
  runContextVerb(user: Mob, name: string) {
    if (!this.ejectVerbList().some((v) => v.name === name)) return;
    if (name === "eject_id") this.ejectId(user);
    else if (name === "eject_disk") this.ejectDisk(user);
    else if (name === "eject_card") this.ejectCard(user);
  }
  /** eject_id(): eject the ID card, if there's a card slot with one in */
  ejectId(user: Mob) {
    if (user instanceof Silicon) return;
    const cardSlot = this.cardSlot();
    if (canUseTopicClose(user, this.physicalAtom())) cardSlot?.tryEject(0, user);
  }
  /** eject_card(): the intelliCard */
  ejectCard(user: Mob) {
    if (user instanceof Silicon) return;
    const aiSlot = this.aiSlot();
    if (canUseTopicClose(user, this.physicalAtom())) aiSlot?.tryEject(0, user, true);
  }
  /** eject_disk(): the data disk, picked up if a hand is free */
  ejectDisk(user: Mob) {
    if (user instanceof Silicon) return;
    if (!canUseTopicClose(user, this.physicalAtom())) return;
    const portableDrive = this.portableDrive();
    if (portableDrive && this.uninstallComponent(portableDrive, user)) verbPickup(portableDrive, user);
  }

  override altClick(user: Mob) {
    super.altClick(user);
    if (user instanceof Silicon) return;
    if (!canUseTopicClose(user, this.physicalAtom())) return;
    const cardSlot = this.cardSlot();
    const aiSlot = this.aiSlot();
    const portableDrive = this.portableDrive();
    if (portableDrive) {
      if (this.uninstallComponent(portableDrive, user)) verbPickup(portableDrive, user);
    } else {
      if (cardSlot?.tryEject(0, user)) return;
      aiSlot?.tryEject(0, user);
    }
  }

  /** GetAccess(): the card slot's, if there is one */
  override getAccess(): number[] {
    const cardSlot = this.cardSlot();
    if (cardSlot) return cardSlot.getAccess();
    return super.getAccess();
  }
  /** GetID() */
  getId(): IdCard | null {
    const cardSlot = this.cardSlot();
    return cardSlot ? cardSlot.getId() : null;
  }

  /** MouseDrop(): dragged anywhere but the screen by someone close, it's used */
  mouseDragTo(_over: Atom, user: Mob): boolean {
    if (canUseTopicClose(user, this.physicalAtom())) {
      this.attackSelf(user);
      return true;
    }
    return false;
  }
  override attackAI(user: Mob) {
    this.attackSelf(user);
    return true;
  }
  override attackGhost(user: Mob) {
    if (super.attackGhost(user)) return true;
    if (this.enabled) this.uiInteract(user);
    else if (isAdminGhost(user)) {
      void prompts.alert(user, "This computer is turned off. Would you like to turn it on?", "Admin Override", ["Yes", "No"]).then((response) => {
        if (response === "Yes") this.turnOn(user);
      });
    }
    return true;
  }
  override emagAct(user: Mob) {
    if (this.emagged) {
      user.toChat(`<span class='warning'>${this.theName(true)} was already emagged.</span>`);
      return false;
    }
    this.emagged = true;
    user.toChat(`<span class='notice'>You emag ${this.theName()}. It's screen briefly shows a "OVERRIDE ACCEPTED: New software downloads available." message.</span>`);
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.objIntegrity <= this.integrityFailure) out.push("<span class='danger'>It is heavily damaged!</span>");
    else if (this.objIntegrity < this.maxIntegrity) out.push("<span class='warning'>It is damaged.</span>");
    out.push(...partsExamine(this, this, user));
    return out;
  }
  override updateIconState() {
    if (!this.enabled) this.iconState = this.iconStateUnpowered ?? "";
    else this.iconState = this.iconStatePowered ?? "";
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.enabled) {
      const screen = this.activeProgram ? (this.activeProgram.programIconState ?? this.iconStateMenu) : this.iconStateMenu;
      if (screen) o.push({ icon: this.icon, state: screen });
    }
    if (this.objIntegrity <= this.integrityFailure) o.push({ icon: this.icon, state: "bsod" }, { icon: this.icon, state: "broken" });
    return o;
  }

  /** interact(): turns on the computer if it's off and opens the window */
  interact(user: Mob) {
    if (this.enabled) this.uiInteract(user);
    else this.turnOn(user);
  }
  override attackHand(user: Mob) {
    return super.attackHand(user);
  }
  /** attack_self(): the item's interact(), then the window */
  override attackSelf(user: Mob) {
    this.interact(user);
    this.uiInteract(user);
  }
  turnOn(user: Mob) {
    // Robots and AIs get different activation messages
    const issynth = user instanceof Silicon;
    if (this.objIntegrity <= this.integrityFailure) {
      if (issynth) user.toChat(`<span class='warning'>You send an activation signal to ${this.theName()}, but it responds with an error code. It must be damaged.</span>`);
      else user.toChat("<span class='warning'>You press the power button, but the computer fails to boot up, displaying variety of errors before shutting down again.</span>");
      return;
    }
    // If we have a recharger, enable it automatically. Lets computer without a battery work
    const recharger = this.recharger();
    if (recharger) recharger.enabled = true;
    if (this.allComponents.get(MC.CPU) && this.usePower()) {
      if (issynth) user.toChat(`<span class='notice'>You send an activation signal to ${this.theName()}, turning it on.</span>`);
      else user.toChat(`<span class='notice'>You press the power button and start up ${this.theName()}.</span>`);
      this.enabled = true;
      this.updateIcon();
      this.uiInteract(user);
    } else {
      if (issynth) user.toChat(`<span class='warning'>You send an activation signal to ${this.theName()} but it does not respond.</span>`);
      else user.toChat(`<span class='warning'>You press the power button but ${this.theName()} does not respond.</span>`);
    }
  }

  /** process(): every SSobj tick */
  process() {
    if (!this.enabled) {
      this.lastPowerUsage = 0;
      return 0;
    }
    if (this.objIntegrity <= this.integrityFailure) {
      this.shutdownComputer();
      return 0;
    }
    // Active program requires NTNet to run but we've just lost connection. Crash
    if (this.activeProgram?.requiresNtnet && !this.getNtnetStatus(this.activeProgram.requiresNtnetFeature)) this.activeProgram.eventNetworkFailure(false);
    for (const P of [...this.idleThreads]) if (P.requiresNtnet && !this.getNtnetStatus(P.requiresNtnetFeature)) P.eventNetworkFailure(true);
    if (this.activeProgram) {
      if (this.activeProgram.programState !== ProgramState.Killed) {
        this.activeProgram.processTick();
        this.activeProgram.ntnetStatus = this.getNtnetStatus();
      } else this.activeProgram = null;
    }
    for (const P of [...this.idleThreads]) {
      if (P.programState !== ProgramState.Killed) {
        P.processTick();
        P.ntnetStatus = this.getNtnetStatus();
      } else this.idleThreads.splice(this.idleThreads.indexOf(P), 1);
    }
    this.handlePower();
    return undefined;
  }

  /** get_header_data(): the PC_ entries every screen's header draws */
  getHeaderData(): Record<string, unknown> {
    const data: Record<string, unknown> = {};
    const batteryModule = this.battery();
    const recharger = this.recharger();
    if (batteryModule?.battery) {
      const percent = batteryModule.battery.percent();
      if (percent >= 80 && percent <= 200) data.PC_batteryicon = "batt_100.gif";
      else if (percent >= 60 && percent <= 80) data.PC_batteryicon = "batt_80.gif";
      else if (percent >= 40 && percent <= 60) data.PC_batteryicon = "batt_60.gif";
      else if (percent >= 20 && percent <= 40) data.PC_batteryicon = "batt_40.gif";
      else if (percent >= 5 && percent <= 20) data.PC_batteryicon = "batt_20.gif";
      else data.PC_batteryicon = "batt_5.gif";
      data.PC_batterypercent = `${Math.round(percent)} %`;
      data.PC_showbatteryicon = 1;
    } else {
      data.PC_batteryicon = "batt_5.gif";
      data.PC_batterypercent = "N/C";
      data.PC_showbatteryicon = batteryModule ? 1 : 0;
    }
    if (recharger && recharger.enabled && recharger.checkFunctionality() && recharger.usePower(0)) data.PC_apclinkicon = "charging.gif";
    switch (this.getNtnetStatus()) {
      case 0:
        data.PC_ntneticon = "sig_none.gif";
        break;
      case 1:
        data.PC_ntneticon = "sig_low.gif";
        break;
      case 2:
        data.PC_ntneticon = "sig_high.gif";
        break;
      case 3:
        data.PC_ntneticon = "sig_lan.gif";
        break;
    }
    if (this.idleThreads.length) {
      const programHeaders: { icon: string }[] = [];
      for (const P of this.idleThreads) {
        if (!P.uiHeader) continue;
        programHeaders.push({ icon: P.uiHeader });
      }
      data.PC_programheaders = programHeaders;
    }
    data.PC_stationtime = stationTimeTimestamp(world.time);
    data.PC_hasheader = 1;
    // Hides "Exit Program" button on mainscreen
    data.PC_showexitprogram = this.activeProgram ? 1 : 0;
    return data;
  }

  /** kill_program(): quit the active program, and show whoever asked the main screen again */
  killProgram(forced = false, user: Mob | null = null) {
    if (this.activeProgram) {
      this.activeProgram.killProgram(forced);
      this.activeProgram = null;
    }
    if (user) this.uiInteract(user);
    this.updateIcon();
  }
  /** get_ntnet_status(): 0 for no signal, 1 low, 2 good, 3 a wired connection */
  getNtnetStatus(specificAction = 0) {
    const networkCard = this.networkCard();
    if (networkCard) return networkCard.getSignal(specificAction);
    return 0;
  }
  addLog(text: string) {
    if (!this.getNtnetStatus()) return false;
    return ntnet.addLog(text, this.networkCard());
  }
  shutdownComputer(loud = true) {
    this.killProgram(true);
    for (const P of [...this.idleThreads]) {
      P.killProgram(true);
      this.idleThreads.splice(this.idleThreads.indexOf(P), 1);
    }
    if (loud) this.physicalAtom().visibleMessage(`<span class='notice'>${this.theName(true)} shuts down.</span>`);
    this.enabled = false;
    this.updateIcon();
    closeAllFor(this.uiHost());
  }
  /** PC_minimize: the active program to the background */
  minimize(user: Mob | null) {
    if (!this.activeProgram || !this.allComponents.get(MC.CPU)) return;
    this.idleThreads.push(this.activeProgram);
    this.activeProgram.programState = ProgramState.Background;
    this.activeProgram = null;
    this.updateIcon();
    if (user) this.uiInteract(user);
  }

  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    // Insert items into the components
    for (const H of [...this.allComponents.values()]) if (H.tryInsert(W, user)) return true;
    // Insert new hardware
    if (W instanceof Hardware) {
      if (this.installComponent(W, user)) return true;
    }
    if (W.isTool("wrench")) {
      if (this.allComponents.size) {
        user.toChat(`<span class='warning'>Remove all components from ${this.theName()} before disassembling it.</span>`);
        return true;
      }
      const T = this.loc?.getTurf();
      if (T) world.spawn("/obj/item/stack/sheet/metal", T, { amount: this.steelSheetCost });
      this.physicalAtom().visibleMessage(`${this.theName(true)} has been disassembled by ${user.name}.`);
      this.relayQdel();
      this.qdel();
      return true;
    }
    if (W.isTool("welder")) {
      if (this.objIntegrity === this.maxIntegrity) {
        user.toChat(`<span class='warning'>${this.theName(true)} does not require repairs.</span>`);
        return true;
      }
      if (!W.toolStartCheck(user, 1)) return true;
      user.toChat(`<span class='notice'>You begin repairing damage to ${this.theName()}...</span>`);
      if (await W.useTool(this, user, 20, 50, 1)) {
        this.objIntegrity = this.maxIntegrity;
        user.toChat(`<span class='notice'>You repair ${this.theName()}.</span>`);
      }
      return true;
    }
    if (W.isTool("screwdriver")) {
      if (!this.allComponents.size) {
        user.toChat("<span class='warning'>This device doesn't have any components installed.</span>");
        return true;
      }
      const componentNames = [...this.allComponents.values()].map((H) => H.name);
      const choice = await prompts.choose(user, "Which component do you want to uninstall?", componentNames);
      if (!choice) return true;
      if (!user.adjacent(this.physicalAtom())) return true;
      const H = this.findHardwareByName(choice);
      if (!H) return true;
      this.uninstallComponent(H, user);
      return true;
    }
    return super.attackBy(W, user);
  }
  /** relay_qdel(): the processor passes deletion up to its console */
  relayQdel() {}
  physicalAtom(): Atom {
    return this.physical && !this.physical.destroyed ? this.physical : this;
  }
  /** Adjacent(): checked against our physical counterpart */
  override adjacent(neighbor: Atom): boolean {
    if (this.physical && this.physical !== this) return this.physical.adjacent(neighbor);
    return super.adjacent(neighbor);
  }

  // ---- computer_components.dm ----
  canInstallComponent(H: Hardware, user: Mob | null = null) {
    if (!H.canInstall(this, user)) return false;
    if (H.wClass > this.maxHardwareSize) {
      user?.toChat(`<span class='warning'>This component is too large for ${this.theName()}!</span>`);
      return false;
    }
    const there = this.allComponents.get(H.deviceType as MC);
    if (there) {
      user?.toChat(`<span class='warning'>This computer's hardware slot is already occupied by ${there.theName()}.</span>`);
      return false;
    }
    return true;
  }
  /** install_component(): returns nothing on success, as written; only the failures are FALSE */
  installComponent(H: Hardware, user: Mob | null = null): boolean | undefined {
    if (!this.canInstallComponent(H, user)) return false;
    if (user && !user.transferItemTo(H, this)) return false;
    this.allComponents.set(H.deviceType as MC, H);
    user?.toChat(`<span class='notice'>You install ${H.theName()} into ${this.theName()}.</span>`);
    H.computer = this;
    H.forceMove(this);
    H.onInstall(this, user);
    return undefined;
  }
  /** uninstall_component(): returns nothing either way, as written */
  uninstallComponent(H: Hardware, user: Mob | null = null): boolean | undefined {
    // Not our component at all
    if (H.computer !== this) return false;
    this.allComponents.delete(H.deviceType as MC);
    user?.toChat(`<span class='notice'>You remove ${H.theName()} from ${this.theName()}.</span>`);
    H.forceMove(this.getTurf());
    H.computer = null;
    H.onRemove(this, user);
    if (this.enabled && !this.usePower()) this.shutdownComputer();
    this.updateIcon();
    return undefined;
  }
  findHardwareByName(name: string) {
    for (const O of this.allComponents.values()) if (O.name === name) return O;
    return null;
  }

  // ---- computer_damage.dm ----
  override takeDamage(damageAmount: number, damageType: "brute" | "burn" = "brute", damageFlag: ArmorType | null = null, soundEffect = true, attackDir = 0, armourPenetration = 0) {
    const dealt = super.takeDamage(damageAmount, damageType, damageFlag, soundEffect, attackDir, armourPenetration);
    let componentProbability = Math.min(50, Math.max(damageAmount * 0.1, 1 - this.objIntegrity / this.maxIntegrity));
    if (damageFlag === "bullet") componentProbability = damageAmount * 0.5;
    else if (damageFlag === "laser") componentProbability = damageAmount * 0.66;
    if (componentProbability) {
      for (const H of [...this.allComponents.values()]) if (prob(componentProbability)) H.takeDamage(Math.round(damageAmount * 0.5), damageType, damageFlag, false);
    }
    return dealt;
  }
  override deconstruct(_disassembled = true) {
    this.breakApart();
  }
  breakApart() {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      this.physicalAtom().visibleMessage(`${this.theName(true)} breaks apart!`);
      const newloc = this.getTurf();
      if (newloc) world.spawn("/obj/item/stack/sheet/metal", newloc, { amount: Math.round(this.steelSheetCost / 2) });
      for (const H of [...this.allComponents.values()]) {
        this.uninstallComponent(H);
        H.forceMove(newloc);
        if (prob(25)) H.takeDamage(rand(10, 30), "brute", null, false);
      }
    }
    this.relayQdel();
    this.qdel();
  }

  // ---- computer_power.dm ----
  /** use_power(): from the charger or, if no operational charger is present, from the power cell */
  usePower(amount = 0) {
    if (this.checkPowerOverride()) return true;
    const recharger = this.recharger();
    if (recharger && recharger.checkFunctionality()) {
      if (recharger.usePower(amount)) return true;
    }
    const batteryModule = this.battery();
    if (batteryModule?.battery && batteryModule.battery.charge) {
      const cell = batteryModule.battery;
      if (cell.use(amount * CELLRATE)) return true;
      // Discharge the cell anyway
      cell.use(Math.min(amount * CELLRATE, cell.charge));
      return false;
    }
    return false;
  }
  givePower(amount: number) {
    const batteryModule = this.battery();
    if (batteryModule?.battery) return batteryModule.battery.give(amount);
    return 0;
  }
  override getCell() {
    return this.battery()?.battery ?? null;
  }
  powerFailure() {
    // Shut down the computer
    if (this.enabled) {
      this.activeProgram?.eventPowerFailure(false);
      for (const PRG of [...this.idleThreads]) PRG.eventPowerFailure(true);
      this.shutdownComputer(false);
    }
  }
  /** handle_power(): the recharger, then everything's draw */
  handlePower() {
    this.recharger()?.process();
    // The hardware loop walks the port names, not the parts, so the components never add their draw
    const powerUsage = this.screenOn ? this.baseActivePowerUsage : this.baseIdlePowerUsage;
    if (this.usePower(powerUsage)) {
      this.lastPowerUsage = powerUsage;
      return true;
    }
    this.powerFailure();
    return false;
  }
  /** Used by child types if they have other power source than battery or recharger */
  checkPowerOverride() {
    return false;
  }

  // ---- computer_ui.dm ----
  /** ui_host(): the window belongs to the physical counterpart */
  uiHost(): Atom & UIHost {
    const P = this.physicalAtom();
    return (P instanceof ModularConsole ? P : this) as Atom & UIHost;
  }
  /** The program on screen: the active one, while it is the foreground */
  screenProgram() {
    const P = this.activeProgram;
    return P && P.programState === ProgramState.Active && P.tguiId ? P : null;
  }
  get uiKind() {
    return this.screenProgram()?.tguiId ?? MAIN_MENU.kind;
  }
  get uiSize(): [number, number] {
    const P = this.screenProgram();
    return P ? [P.uiX, P.uiY] : MAIN_MENU.size;
  }
  uiTitle() {
    return this.screenProgram()?.filedesc ?? MAIN_MENU.title;
  }
  /** ui_interact() */
  uiInteract(user: Mob) {
    if (!this.enabled) return 0;
    if (!this.usePower()) return 0;
    // Robots don't really need to see the screen, their wireless connection works as long as computer is on
    if (!this.screenOn && !(user instanceof Silicon)) return 0;
    if (!this.activeProgram) {
      // No program loaded: the main menu, which lists what's on the drive
      const hardDrive = this.hardDrive();
      if (!hardDrive || !hardDrive.storedFiles.length) {
        user.toChat(`<span class='danger'>${this.theName(true)} beeps three times, it's screen displaying a "DISK ERROR" warning.</span>`);
        return undefined;
      }
    }
    openUI(user, this.uiHost());
    return undefined;
  }
  uiCanUse(user: Mob) {
    if (!this.enabled) return false;
    if (user instanceof Silicon) return true;
    const P = this.physicalAtom();
    return !user.incapacitated() && (P.loc === user || user.adjacent(P));
  }
  uiData(user: Mob): unknown {
    const P = this.screenProgram();
    if (P) return P.uiData(user);
    const data = this.getHeaderData();
    const programs: { name: string; desc: string; running: number }[] = [];
    for (const F of this.hardDrive()?.storedFiles ?? []) {
      if (!(F instanceof Program)) continue;
      programs.push({ name: F.filename, desc: F.filedesc, running: this.idleThreads.includes(F) ? 1 : 0 });
    }
    data.programs = programs;
    data.has_light = this.hasLight ? 1 : 0;
    data.light_on = this.lightOn ? 1 : 0;
    data.comp_light_color = this.compLightColor;
    return data;
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const P = this.screenProgram();
    if (P) return P.act(user, action, params);
    return this.mainMenuAct(user, action, params);
  }
  /** The main menu's ui_act() */
  private async mainMenuAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean | void> {
    const hardDrive = this.hardDrive();
    switch (action) {
      case "PC_exit":
        this.killProgram(false, user);
        return true;
      case "PC_shutdown":
        this.shutdownComputer();
        return true;
      case "PC_minimize":
        this.minimize(user);
        return;
      case "PC_killprogram": {
        const P = hardDrive?.findFileByName(String(params.name)) ?? null;
        if (!(P instanceof Program) || P.programState === ProgramState.Killed) return;
        P.killProgram(true);
        user.toChat(`<span class='notice'>Program ${P.filename}.${P.filetype} with PID ${rand(100, 999)} has been killed.</span>`);
        return;
      }
      case "PC_runprogram": {
        const P = hardDrive?.findFileByName(String(params.name)) ?? null;
        // Program not found or it's not an executable program
        if (!(P instanceof Program)) {
          user.toChat(`<span class='danger'>${this.theName(true)}'s screen shows "I/O ERROR - Unable to run program" warning.</span>`);
          return;
        }
        P.computer = this;
        if (!P.isSupportedByHardware(this.hardwareFlag, true, user)) return;
        // The program is already running. Resume it
        if (this.idleThreads.includes(P)) {
          P.programState = ProgramState.Active;
          this.activeProgram = P;
          this.idleThreads.splice(this.idleThreads.indexOf(P), 1);
          this.updateIcon();
          return;
        }
        const PU = this.cpu()!;
        if (this.idleThreads.length > PU.maxIdlePrograms) {
          user.toChat(`<span class='danger'>${this.theName(true)} displays a "Maximal CPU load reached. Unable to run another program." error.</span>`);
          return;
        }
        // The program requires NTNet connection, but we are not connected to NTNet
        if (P.requiresNtnet && !this.getNtnetStatus(P.requiresNtnetFeature)) {
          user.toChat(`<span class='danger'>${this.theName(true)}'s screen shows "Unable to connect to NTNet. Please retry. If problem persists contact your system administrator." warning.</span>`);
          return;
        }
        if (P.runProgram(user)) {
          this.activeProgram = P;
          this.updateIcon();
        }
        return true;
      }
      case "PC_toggle_light":
        this.lightOn = !this.lightOn;
        if (this.lightOn) {
          this.lightPower = 1;
          this.lightColor = this.compLightColor;
          this.lightRange = this.compLightLuminosity;
        } else this.lightRange = 0;
        return;
      case "PC_light_color": {
        let newColor: string | null = null;
        while (!newColor) {
          newColor = await prompts.colour(user, "Light Color", `Choose a new color for ${this.name}'s flashlight.`, this.lightColor);
          if (!newColor) return;
          // Colors too dark are rejected
          if (colorHex2num(newColor) < 200) {
            user.toChat("<span class='warning'>That color is too dark! Choose a lighter one.</span>");
            newColor = null;
          }
        }
        this.compLightColor = newColor;
        this.lightColor = newColor;
        return;
      }
    }
  }
}

/** verb_pickup(): picked up by an empty active hand */
function verbPickup(I: Item, user: Mob) {
  if (user.incapacitated() || !I.adjacent(user)) return;
  if (user.getActiveHeld() === null) user.unarmedAttack(I, true);
}

/** get_modular_computer_parts_examine(): what the slots hold, in detail only up close */
export function partsExamine(src: Atom, C: ModularComputer, user: Mob) {
  const out: string[] = [];
  // Don't reveal full details unless they're close enough to see it on the screen anyway
  const userIsAdjacent = src.adjacent(user);
  const aiSlot = C.aiSlot();
  if (aiSlot) {
    if (aiSlot.storedCard) {
      if (userIsAdjacent) out.push(`It has a slot installed for an intelliCard which contains: ${aiSlot.storedCard.name}`);
      else out.push("It has a slot installed for an intelliCard, which appears to be occupied.");
      out.push("<span class='info'>Alt-click to eject the intelliCard.</span>");
    } else out.push("It has a slot installed for an intelliCard.");
  }
  const cardSlot = C.cardSlot();
  if (cardSlot) {
    if (cardSlot.storedCard || cardSlot.storedCard2) {
      const firstId = cardSlot.storedCard;
      const secondId = cardSlot.storedCard2;
      const multipleCards = !!firstId && !!secondId;
      if (userIsAdjacent) out.push(`It has two slots for identification cards installed${multipleCards ? ` which contain ${firstId!.name} and ${secondId!.name}` : `, one of which contains ${(firstId ?? secondId)!.name}`}.`);
      else out.push(`It has two slots for identification cards installed, ${multipleCards ? "both of which appear" : "and one of them appears"} to be occupied.`);
      out.push(`<span class='info'>Alt-click ${src.name} to eject the identification card${multipleCards ? "s" : ""}.</span>`);
    } else out.push("It has two slots installed for identification cards.");
  }
  const printerSlot = C.printer();
  if (printerSlot) {
    out.push("It has a printer installed.");
    if (userIsAdjacent) out.push(`The printer's paper levels are at: ${printerSlot.storedPaper}/${printerSlot.maxPaper}.</span>]`);
  }
  return out;
}

// ---- laptop.dm ----
/** /obj/item/modular_computer/laptop */
export class Laptop extends ModularComputer {
  override type = "/obj/item/modular_computer/laptop";
  override hardwareFlag = PROGRAM_LAPTOP;
  override maxHardwareSize = 2;
  /** Starts closed */
  override screenOn = false;
  /** ...unless this is set */
  startOpen = true;
  iconStateClosed = "laptop-closed";
  wClassOpen = 4;
  slowdownOpen = 1;

  override initialize() {
    super.initialize();
    if (this.startOpen && !this.screenOn) this.toggleOpen();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.screenOn) out.push("<span class='notice'>Alt-click to close it.</span>");
    return out;
  }
  override updateIconState() {
    if (this.screenOn) super.updateIconState();
    else this.iconState = this.iconStateClosed;
  }
  override buildOverlays(): Overlay[] {
    return this.screenOn ? super.buildOverlays() : [];
  }
  override attackSelf(user: Mob) {
    if (!this.screenOn) this.tryToggleOpen(user);
    else super.attackSelf(user);
  }
  override contextVerbs() {
    return [{ name: "toggle_open", label: "Toggle Open" }, ...super.contextVerbs()];
  }
  override runContextVerb(user: Mob, name: string) {
    if (name !== "toggle_open") return super.runContextVerb(user, name);
    // set src in view(1)
    if (user.z !== this.z || Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) > 1) return;
    this.tryToggleOpen(user);
  }
  override mouseDragTo(over: Atom, user: Mob) {
    super.mouseDragTo(over, user);
    if (over === user || over === this) this.tryToggleOpen(user);
    return true;
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (this.screenOn && this.loc?.isTurf()) this.attackSelf(user);
    return true;
  }
  tryToggleOpen(user: Mob) {
    if (user instanceof Silicon) return;
    // No opening it in backpack
    if (!this.loc?.isTurf() && !this.loc?.isType("/mob")) return;
    if (!canUseTopicClose(user, this)) return;
    this.toggleOpen(user);
  }
  override altClick(user: Mob) {
    // Close it
    if (this.screenOn) this.tryToggleOpen(user);
    else super.altClick(user);
  }
  toggleOpen(user: Mob | null = null) {
    if (this.screenOn) {
      user?.toChat(`<span class='notice'>You close ${this.theName()}.</span>`);
      this.slowdown = 0;
      this.wClass = 3;
    } else {
      user?.toChat(`<span class='notice'>You open ${this.theName()}.</span>`);
      this.slowdown = this.slowdownOpen;
      this.wClass = this.wClassOpen;
    }
    this.screenOn = !this.screenOn;
    this.updateIcon();
  }
}

/** /obj/item/modular_computer/laptop/preset: the parts every preset laptop has */
export class PresetLaptop extends Laptop {
  override type = "/obj/item/modular_computer/laptop/preset";
  override initialize() {
    super.initialize();
    this.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/processor_unit/small", null));
    this.installComponent(world.spawn<BatteryModule>("/obj/item/computer_hardware/battery", null).withCell("/obj/item/stock_parts/cell/computer"));
    this.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/hard_drive", null));
    this.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/network_card", null));
    this.installPrograms();
  }
  installPrograms() {}
}
/** /obj/item/modular_computer/laptop/preset/civillian */
export class CivilianLaptop extends PresetLaptop {
  override type = "/obj/item/modular_computer/laptop/preset/civillian";
  override installPrograms() {
    const hardDrive = this.hardDrive()!;
    storeNew(hardDrive, "chatclient");
    storeNew(hardDrive, "nttransfer");
  }
}

function storeNew(hardDrive: HardDrive, program: string) {
  const P = makeProgramChecked(`/datum/computer_file/program/${program}`);
  hardDrive.storeFile(P);
}

// ---- tablet.dm ----
const FINISH_COLORS = ["red", "blue", "brown", "green", "black"];
/** /obj/item/modular_computer/tablet: called a tablet for the 90s theme, but really a big smartphone */
export class Tablet extends ModularComputer {
  override type = "/obj/item/modular_computer/tablet";
  override hardwareFlag = PROGRAM_TABLET;
  override maxHardwareSize = 1;
  override steelSheetCost = 1;
  /** LED flashlight! */
  override hasLight = true;
  /** Same as the PDA */
  override compLightLuminosity = 2.3;
  finishColor: string | null = null;

  override updateIconState() {
    super.updateIconState();
    if (!this.finishColor) this.finishColor = FINISH_COLORS[Math.floor(Math.random() * FINISH_COLORS.length)];
    this.iconState = `tablet-${this.finishColor}`;
    this.iconStateUnpowered = `tablet-${this.finishColor}`;
    this.iconStatePowered = `tablet-${this.finishColor}`;
  }
}

/** The parts a preset tablet gets, in install order */
const TABLET_PRESETS: Record<string, [string, string?][]> = {
  "/obj/item/modular_computer/tablet/preset/cheap": [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer/micro"], ["hard_drive/small"], ["network_card"]],
  "/obj/item/modular_computer/tablet/preset/advanced": [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer"], ["hard_drive/small"], ["network_card"], ["card_slot"], ["printer/mini"]],
  "/obj/item/modular_computer/tablet/preset/cargo": [["processor_unit/small"], ["battery", "/obj/item/stock_parts/cell/computer"], ["hard_drive/small"], ["network_card"], ["printer/mini"]],
};
/** /obj/item/modular_computer/tablet/preset/cheap, advanced and cargo */
export class PresetTablet extends Tablet {
  override type = "/obj/item/modular_computer/tablet/preset";
  override initialize() {
    super.initialize();
    for (const [part, cell] of TABLET_PRESETS[this.type] ?? []) {
      const H = world.spawn<Hardware>(`/obj/item/computer_hardware/${part}`, null);
      if (cell) (H as BatteryModule).withCell(cell);
      this.installComponent(H);
    }
  }
}
/** /obj/item/modular_computer/tablet/syndicate_contract_uplink/preset/uplink: given with the contract kit */
export class UplinkTablet extends Tablet {
  override type = "/obj/item/modular_computer/tablet/syndicate_contract_uplink/preset/uplink";
  override initialize() {
    super.initialize();
    if (!this.isType("/obj/item/modular_computer/tablet/syndicate_contract_uplink/preset/uplink")) return;
    const hardDrive = world.spawn<HardDrive>("/obj/item/computer_hardware/hard_drive/small/syndicate", null);
    storeNew(hardDrive, "contract_uplink");
    this.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/processor_unit/small", null));
    this.installComponent(world.spawn<BatteryModule>("/obj/item/computer_hardware/battery", null).withCell("/obj/item/stock_parts/cell/computer"));
    this.installComponent(hardDrive);
    this.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/network_card", null));
    this.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/card_slot", null));
    this.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/printer/mini", null));
  }
}

// ---- processor.dm ----
/** /obj/item/modular_computer/processor: held by a console to share the computer's code */
export class ComputerProcessor extends ModularComputer {
  override type = "/obj/item/modular_computer/processor";
  override iconStateUnpowered = null;
  override iconStateMenu = null;
  override hardwareFlag = 0;
  machineryComputer: ModularConsole | null = null;

  /** New(comp): takes its numbers from the machine it's in */
  attachTo(comp: ModularConsole) {
    // Processed by its machine
    SSobj.processing.delete(this);
    this.allComponents = new Map();
    this.idleThreads = [];
    this.machineryComputer = comp;
    comp.cpu = this;
    this.hardwareFlag = comp.hardwareFlag;
    this.maxHardwareSize = comp.maxHardwareSize;
    this.steelSheetCost = comp.steelSheetCost;
    this.objIntegrity = comp.objIntegrity;
    this.maxIntegrity = comp.maxIntegrity;
    this.integrityFailure = comp.integrityFailure;
    this.baseActivePowerUsage = comp.baseActivePowerUsage;
    this.baseIdlePowerUsage = comp.baseIdlePowerUsage;
  }
  override initialize() {
    super.initialize();
    SSobj.processing.delete(this);
  }
  override destroy() {
    super.destroy();
    if (this.machineryComputer?.cpu === this) this.machineryComputer.cpu = null;
    this.machineryComputer = null;
  }
  override relayQdel() {
    this.machineryComputer?.qdel();
  }
  override updateIcon() {
    if (this.machineryComputer) this.machineryComputer.updateIcon();
  }
  override shutdownComputer(loud = true) {
    if (!this.machineryComputer) return;
    super.shutdownComputer(loud);
    this.machineryComputer.updateIcon();
  }
  override attackGhost(user: Mob) {
    this.uiInteract(user);
    return true;
  }
}

// ---- machinery/modular_computer.dm ----
/** /obj/machinery/modular_computer: do not spawn, use the console */
export class ModularConsole extends Machinery implements UIHost {
  override type = "/obj/machinery/modular_computer";
  override idlePowerUsage = 5;
  hardwareFlag = 0;
  lastPowerUsage = 0;
  iconStateUnpowered: string | null = null;
  iconStatePowered: string | null = null;
  screenIconStateMenu = "menu";
  /** Overlay when the computer is powered, but not switched on */
  screenIconScreensaver = "standby";
  maxHardwareSize = 0;
  steelSheetCost = 10;
  /** Light luminosity when turned on */
  lightStrength = 0;
  baseActivePowerUsage = 100;
  baseIdlePowerUsage = 10;
  /** Handles most logic while this type only handles power and other specific things */
  cpu: ComputerProcessor | null = null;
  /** Used to name the network card after our area */
  consoleDepartment = "";

  override initialize() {
    super.initialize();
    const cpu = world.spawn<ComputerProcessor>("/obj/item/modular_computer/processor", this);
    cpu.attachTo(this);
    cpu.physical = this;
  }
  override destroy() {
    const cpu = this.cpu;
    this.cpu = null;
    cpu?.qdel();
    super.destroy();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.cpu) out.push(...partsExamine(this, this.cpu, user));
    return out;
  }
  override attackGhost(user: Mob) {
    if (super.attackGhost(user)) return true;
    this.cpu?.attackGhost(user);
    return true;
  }
  override emagAct(user: Mob) {
    return this.cpu ? this.cpu.emagAct(user) : true;
  }
  override updateIconState() {
    this.iconState = this.iconStatePowered ?? "";
    const cpu = this.cpu;
    if (!cpu || !cpu.enabled) {
      if (!(!(this.stat & NOPOWER) && cpu && cpu.usePower())) this.iconState = this.iconStateUnpowered ?? "";
    }
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const cpu = this.cpu;
    if (!cpu || !cpu.enabled) {
      if (!(this.stat & NOPOWER) && cpu && cpu.usePower()) o.push({ icon: this.icon, state: this.screenIconScreensaver });
      this.lightRange = 0;
    } else {
      this.lightRange = this.lightStrength;
      const screen = cpu.activeProgram ? (cpu.activeProgram.programIconState ?? this.screenIconStateMenu) : this.screenIconStateMenu;
      o.push({ icon: this.icon, state: screen });
    }
    if (cpu && cpu.objIntegrity <= cpu.integrityFailure) o.push({ icon: this.icon, state: "bsod" }, { icon: this.icon, state: "broken" });
    return o;
  }
  contextVerbs() {
    return this.cpu?.ejectVerbList() ?? [];
  }
  runContextVerb(user: Mob, name: string) {
    if (!this.cpu?.ejectVerbList().some((v) => v.name === name)) return;
    // Only the intelliCard verb is limited to view(1); the others reach the CPU's own canUseTopic check
    if (name === "eject_card" && (user.z !== this.z || Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) > 1)) return;
    this.cpu.runContextVerb(user, name);
  }
  override altClick(user: Mob) {
    this.cpu?.altClick(user);
  }
  /** interact(): the CPU is an item, so the hand goes through to it */
  override attackHand(user: Mob) {
    if (this.cpu) {
      this.cpu.interact(user);
      return true;
    }
    return super.attackHand(user);
  }
  override process() {
    if (this.cpu) {
      // Keep names in sync
      this.cpu.name = this.name;
      this.cpu.process();
    }
    return undefined;
  }
  /** power_failure() */
  powerFailure(malfunction = false) {
    const batteryModule = this.cpu!.battery();
    // Shut down the computer
    if (this.cpu?.enabled) {
      this.visibleMessage(`<span class='danger'>${this.theName(true)}'s screen flickers ${batteryModule ? `"BATTERY ${malfunction ? "MALFUNCTION" : "CRITICAL"}"` : '"EXTERNAL POWER LOSS"'} warning as it shuts down unexpectedly.</span>`);
      this.cpu.shutdownComputer(false);
    }
    this.stat |= NOPOWER;
    this.updateIcon();
  }
  /** power_change(): a CPU that still has a power source keeps the machine online */
  override powerChange() {
    if (this.cpu?.usePower()) {
      this.stat &= ~NOPOWER;
      this.updateIcon();
      return;
    }
    super.powerChange();
    this.updateIcon();
  }
  override attackBy(W: Item, user: Mob) {
    if (this.cpu && !(this.flags1 & NODECONSTRUCT_1)) return this.cpu.attackBy(W, user);
    return super.attackBy(W, user);
  }
  /** Stronger explosions cause serious damage to internal components; minor ones are mostly mitigated by the casing */
  override exAct(severity: number, target?: Atom) {
    this.cpu?.exAct(severity, target);
    super.exAct(severity, target);
  }
  /** EMPs screw up the components without hurting the casing */
  override empAct(severity: number) {
    super.empAct(severity);
    this.cpu?.empAct(severity);
  }
  /** Projectiles hit the CPU, not the casing */
  override bulletAct(P: Projectile, defZone: string | null = null) {
    if (this.cpu) this.cpu.bulletAct(P, defZone);
    return false as const;
  }

  // The window is the CPU's
  get uiKind() {
    return this.cpu?.uiKind ?? MAIN_MENU.kind;
  }
  get uiSize(): [number, number] {
    return this.cpu?.uiSize ?? MAIN_MENU.size;
  }
  uiTitle() {
    return this.cpu?.uiTitle() ?? MAIN_MENU.title;
  }
  uiCanUse(user: Mob) {
    return this.cpu?.uiCanUse(user) ?? false;
  }
  uiData(user: Mob) {
    return this.cpu?.uiData(user) ?? {};
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    return this.cpu?.uiAct(user, action, params);
  }
}

// ---- machinery/modular_console.dm ----
/** /obj/machinery/modular_computer/console */
export class Console extends ModularConsole {
  override type = "/obj/machinery/modular_computer/console";
  override iconStatePowered = "console";
  override iconStateUnpowered = "console-off";
  override hardwareFlag = PROGRAM_CONSOLE;
  override baseIdlePowerUsage = 100;
  override baseActivePowerUsage = 500;
  override maxHardwareSize = 4;
  override steelSheetCost = 10;
  override lightStrength = 2;

  override initialize() {
    super.initialize();
    const cpu = this.cpu!;
    const batteryModule = cpu.battery();
    batteryModule?.qdel();
    const networkCard = world.spawn<NetworkCard>("/obj/item/computer_hardware/network_card/wired", null);
    cpu.installComponent(networkCard);
    cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/recharger/APC", null));
    // Consoles generally have better HDDs due to lower space limitations
    cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/hard_drive/super", null));
    // Tagged by our area; names like "XX - YY" lose the dash
    const A = this.getTurf()?.area ?? null;
    const tag = (s: string) => s.replaceAll(" ", "_").replaceAll("-", "").replaceAll("__", "_");
    if (A && this.consoleDepartment) networkCard.identificationString = tag(`${A.name} ${this.consoleDepartment} Console`);
    else if (A) networkCard.identificationString = tag(`${A.name} Console`);
    else if (this.consoleDepartment) networkCard.identificationString = tag(`${this.consoleDepartment} Console`);
    else networkCard.identificationString = "Unknown Console";
    cpu.screenOn = true;
    this.updateIcon();
    // User-built consoles start as empty frames
    if (this.isType("/obj/machinery/modular_computer/console/buildable")) {
      cpu.part<HardDrive>(MC.HDD)?.qdel();
      cpu.part<Hardware>(MC.NET)?.qdel();
      cpu.part<Hardware>(MC.CHARGE)?.qdel();
    }
  }
}

// ---- machinery/console_presets.dm ----
interface ConsolePreset {
  hasIdSlot?: boolean;
  hasPrinter?: boolean;
  hasBattery?: boolean;
  hasAi?: boolean;
  programs: string[];
}
const CONSOLE_PRESETS: Record<string, ConsolePreset> = {
  "/obj/machinery/modular_computer/console/preset/engineering": { programs: ["power_monitor", "alarm_monitor", "supermatter_monitor"] },
  "/obj/machinery/modular_computer/console/preset/research": { hasAi: true, programs: ["ntnetmonitor", "nttransfer", "chatclient", "aidiag"] },
  "/obj/machinery/modular_computer/console/preset/command": { hasIdSlot: true, hasPrinter: true, programs: ["chatclient", "card_mod"] },
  "/obj/machinery/modular_computer/console/preset/civilian": { programs: ["chatclient", "nttransfer"] },
};
/** /obj/machinery/modular_computer/console/preset */
export class PresetConsole extends Console {
  override type = "/obj/machinery/modular_computer/console/preset";
  override initialize() {
    super.initialize();
    const cpu = this.cpu;
    if (!cpu) return;
    const preset = CONSOLE_PRESETS[this.type] ?? { programs: [] };
    cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/processor_unit", null));
    if (preset.hasIdSlot) cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/card_slot", null));
    if (preset.hasPrinter) cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/printer", null));
    if (preset.hasBattery) cpu.installComponent(world.spawn<BatteryModule>("/obj/item/computer_hardware/battery", null).withCell("/obj/item/stock_parts/cell/computer/super"));
    if (preset.hasAi) cpu.installComponent(world.spawn<Hardware>("/obj/item/computer_hardware/ai_slot", null));
    const hardDrive = cpu.hardDrive();
    for (const P of preset.programs) if (hardDrive) storeNew(hardDrive, P);
  }
}

import { makeProgram } from "./programs";
function makeProgramChecked(path: string): Program {
  const P = makeProgram(path);
  if (!P) throw new Error(`no program ${path}`);
  return P;
}

registerType("/obj/item/modular_computer", ModularComputer);
registerType("/obj/item/modular_computer/laptop", Laptop);
registerType("/obj/item/modular_computer/laptop/preset", PresetLaptop);
registerType("/obj/item/modular_computer/laptop/preset/civillian", CivilianLaptop);
registerType("/obj/item/modular_computer/tablet", Tablet);
registerType("/obj/item/modular_computer/tablet/preset", PresetTablet);
registerType("/obj/item/modular_computer/tablet/syndicate_contract_uplink/preset/uplink", UplinkTablet);
registerType("/obj/item/modular_computer/processor", ComputerProcessor);
registerType("/obj/machinery/modular_computer", ModularConsole);
registerType("/obj/machinery/modular_computer/console", Console);
registerType("/obj/machinery/modular_computer/console/preset", PresetConsole);
