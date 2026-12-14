// Modular computer hardware. Ported from modules/modular_computers/hardware: the base component (diagnostics,
// cable repair), hard drives and data disks, processors, batteries and their cells, rechargers (APC, wired,
// lambda), network cards, ID card slots, the intelliCard slot and printers. Components take damage as objects do;
// their damage var, which the malfunction checks read, never changes.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { getCableNode } from "../power/power";
import type { Turf } from "../../engine/turf";
import type { Cell } from "../power/cell";
import { IdCard } from "../items/items";
import type { Paper } from "../items/paperwork";
import { isMiningLevel, isStationLevel } from "../levels";
import { stars } from "../speech";
import { prob } from "../util";
import { ntnet } from "./ntnet";
import { makeProgram, type ComputerFile } from "./programs";
import type { ModularComputer } from "./computer";

/** The computer's hardware slots: all_components keys */
export const enum MC {
  CPU = "CPU",
  HDD = "HDD",
  SDD = "SDD",
  CARD = "CARD",
  NET = "NET",
  PRINT = "PRINT",
  CELL = "CELL",
  CHARGE = "CHARGE",
  AI = "AI",
}
/** GLOB.CELLRATE: what a watt of usage takes off a cell */
export const CELLRATE = 0.002;

/** /obj/item/computer_hardware */
export class Hardware extends Item {
  override type = "/obj/item/computer_hardware";
  /** The computer that holds this hardware, if any */
  computer: ModularComputer | null = null;
  /** If the hardware uses extra power */
  powerUsage = 0;
  enabled = true;
  /** Can't be disabled, like the CPU */
  critical = false;
  /** False for removable media, which can't be installed directly */
  canInstallHere = true;
  /** Current damage level */
  damage = 0;
  maxDamage = 100;
  /** Past this it semi-randomly fails */
  damageMalfunction = 20;
  /** Past this it doesn't work at all */
  damageFailure = 50;
  /** Chance of malfunction when damaged */
  malfunctionProbability = 10;
  deviceType = "";

  override initialize() {
    super.initialize();
    this.pixelX = Math.floor(Math.random() * 17) - 8;
    this.pixelY = Math.floor(Math.random() * 17) - 8;
  }
  override destroy() {
    if (this.computer) this.computer.uninstallComponent(this);
    super.destroy();
  }
  override attackBy(I: Item, user: Mob) {
    // Cable coil works as a repair method, a little at a time
    if (I.isType("/obj/item/stack/cable_coil")) {
      const S = I as Item & { use(n: number): boolean };
      if (this.objIntegrity === this.maxIntegrity) {
        user.toChat(`<span class='warning'>${this.theName(true)} doesn't seem to require repairs.</span>`);
        return true;
      }
      if (S.use(1)) {
        user.toChat(`<span class='notice'>You patch up ${this.theName()} with a bit of ${I.theName()}.</span>`);
        this.objIntegrity = Math.min(this.objIntegrity + 10, this.maxIntegrity);
      }
      return true;
    }
    if (this.tryInsert(I, user)) return true;
    return super.attackBy(I, user);
  }
  override multitoolAct(user: Mob, _I: Item) {
    user.toChat("***** DIAGNOSTICS REPORT *****");
    this.diagnostics(user);
    user.toChat("******************************");
    return true;
  }
  /** Printed on a multitool click */
  diagnostics(user: Mob) {
    user.toChat(`Hardware Integrity Test... (Corruption: ${this.damage}/${this.maxDamage}) ${this.damage > this.damageFailure ? "FAIL" : this.damage > this.damageMalfunction ? "WARN" : "PASS"}`);
  }
  /** check_functionality() */
  checkFunctionality() {
    if (!this.enabled) return false;
    if (this.damage > this.damageFailure) return false;
    // Still working. Well, sometimes...
    if (this.damage > this.damageMalfunction && prob(this.malfunctionProbability)) return false;
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.damage > this.damageFailure) out.push("<span class='danger'>It seems to be severely damaged!</span>");
    else if (this.damage > this.damageMalfunction) out.push("<span class='warning'>It seems to be damaged!</span>");
    else if (this.damage) out.push("<span class='notice'>It seems to be slightly damaged.</span>");
    return out;
  }
  /** can_install(): the component's side of compatibility */
  canInstall(_M: ModularComputer, _user: Mob | null = null) {
    return this.canInstallHere;
  }
  /** on_install() */
  onInstall(_M: ModularComputer, _user: Mob | null = null) {}
  /** on_remove() */
  onRemove(_M: ModularComputer, _user: Mob | null = null) {
    this.tryEject(0, null, true);
  }
  /** try_insert(): paper in the printer, a card in the reader */
  tryInsert(_I: Item, _user: Mob | null = null): boolean {
    return false;
  }
  /** try_eject() */
  tryEject(_slot = 0, _user: Mob | null = null, _forced = false): boolean {
    return false;
  }
}

// ---- hard_drive.dm and portable_disk.dm ----
/** /obj/item/computer_hardware/hard_drive */
export class HardDrive extends Hardware {
  override type = "/obj/item/computer_hardware/hard_drive";
  override powerUsage = 25;
  override critical = true;
  override deviceType = MC.HDD;
  maxCapacity = 128;
  usedCapacity = 0;
  /** DO NOT MODIFY DIRECTLY! */
  storedFiles: ComputerFile[] = [];

  override initialize() {
    super.initialize();
    this.installDefaultPrograms();
  }
  override onRemove(MC: ModularComputer) {
    MC.shutdownComputer();
  }
  installDefaultPrograms() {
    // The configuration utility, the NTNet downloader and the file manager
    for (const p of ["/datum/computer_file/program/computerconfig", "/datum/computer_file/program/ntnetdownload", "/datum/computer_file/program/filemanager"]) this.storeFile(makeProgram(p));
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>It has ${this.maxCapacity} GQ of storage capacity.</span>`);
    return out;
  }
  override diagnostics(user: Mob) {
    super.diagnostics(user);
    // 999 is a byond limit that is in place
    user.toChat(`NT-NFS File Table Status: ${this.storedFiles.length}/999`);
    user.toChat(`Storage capacity: ${this.usedCapacity}/${this.maxCapacity}GQ`);
  }
  /** store_file() */
  storeFile(F: ComputerFile | null) {
    if (!F) return false;
    if (!this.canStoreFile(F)) return false;
    if (!this.checkFunctionality()) return false;
    if (this.storedFiles.includes(F)) return false;
    F.holder = this;
    this.storedFiles.push(F);
    this.recalculateSize();
    return true;
  }
  /** remove_file() */
  removeFile(F: ComputerFile | null) {
    if (!F) return false;
    if (!this.checkFunctionality()) return false;
    if (!this.storedFiles.includes(F)) return false;
    this.storedFiles = this.storedFiles.filter((x) => x !== F);
    this.recalculateSize();
    return true;
  }
  recalculateSize() {
    this.usedCapacity = this.storedFiles.reduce((total, F) => total + F.size, 0);
  }
  /** can_store_file(): only unique names, and only what fits */
  canStoreFile(F: ComputerFile) {
    if (this.storedFiles.includes(F)) return false;
    const name = `${F.filename}.${F.filetype}`;
    for (const file of this.storedFiles) if (`${file.filename}.${file.filetype}` === name) return false;
    if (this.storedFiles.length >= 999) return false;
    return this.usedCapacity + F.size <= this.maxCapacity;
  }
  /** find_file_by_name() */
  findFileByName(filename: string) {
    if (!this.checkFunctionality()) return null;
    if (!filename) return null;
    return this.storedFiles.find((F) => F.filename === filename) ?? null;
  }
}

/** /obj/item/computer_hardware/hard_drive/portable: data disks, empty by default */
export class PortableDrive extends HardDrive {
  override type = "/obj/item/computer_hardware/hard_drive/portable";
  override powerUsage = 10;
  override critical = false;
  override maxCapacity = 16;
  override deviceType = MC.SDD;
  override onInstall(M: ModularComputer) {
    M.addVerb(this.deviceType);
  }
  override onRemove(M: ModularComputer) {
    super.onRemove(M);
    M.removeVerb(this.deviceType);
  }
  override installDefaultPrograms() {}
}

// ---- CPU.dm ----
/** /obj/item/computer_hardware/processor_unit */
export class ProcessorUnit extends Hardware {
  override type = "/obj/item/computer_hardware/processor_unit";
  override powerUsage = 50;
  override critical = true;
  override malfunctionProbability = 1;
  /** Background programs, besides the active one */
  maxIdlePrograms = 2;
  override deviceType = MC.CPU;
  override onRemove(MC: ModularComputer) {
    MC.shutdownComputer();
  }
}

// ---- battery_module.dm ----
/** /obj/item/computer_hardware/battery */
export class BatteryModule extends Hardware {
  override type = "/obj/item/computer_hardware/battery";
  override critical = true;
  override malfunctionProbability = 1;
  battery: Cell | null = null;
  override deviceType = MC.CELL;
  /** New(loc, battery_type) */
  withCell(batteryType: string) {
    this.battery = world.spawn<Cell>(batteryType, this);
    return this;
  }
  override destroy() {
    super.destroy();
    const battery = this.battery;
    this.battery = null;
    battery?.qdel();
  }
  override handleAtomDel(A: Atom) {
    if (A === this.battery) this.tryEject(0, null, true);
  }
  override tryInsert(I: Item, user: Mob | null = null) {
    if (!this.computer) return false;
    if (!I.isType("/obj/item/stock_parts/cell")) return false;
    if (this.battery) {
      user?.toChat(`<span class='warning'>You try to connect ${I.theName()} to ${this.theName()}, but its connectors are occupied.</span>`);
      return false;
    }
    if (I.wClass > this.computer.maxHardwareSize) {
      user?.toChat(`<span class='warning'>This power cell is too large for ${this.computer.theName()}!</span>`);
      return false;
    }
    if (user && !user.transferItemTo(I, this)) return false;
    this.battery = I as Cell;
    user?.toChat(`<span class='notice'>You connect ${I.theName()} to ${this.theName()}.</span>`);
    return true;
  }
  override tryEject(_slot = 0, user: Mob | null = null, _forced = false) {
    const battery = this.battery;
    if (!battery) {
      user?.toChat(`<span class='warning'>There is no power cell connected to ${this.theName()}.</span>`);
      return false;
    }
    if (user) user.putInHands(battery);
    else battery.forceMove(this.dropLocation());
    user?.toChat(`<span class='notice'>You detach ${battery.theName()} from ${this.theName()}.</span>`);
    this.battery = null;
    if (this.computer?.enabled && !this.computer.usePower()) this.computer.shutdownComputer();
    return true;
  }
}

// ---- recharger.dm ----
/** /obj/item/computer_hardware/recharger */
export class Recharger extends Hardware {
  override type = "/obj/item/computer_hardware/recharger";
  override critical = true;
  override enabled = true;
  chargeRate = 100;
  override deviceType = MC.CHARGE;
  /** use_power(): with charging, only whether it can */
  usePower(_amount: number, charging = false): boolean {
    return charging;
  }
  process() {
    const batteryModule = this.computer?.battery();
    if (!this.computer || !batteryModule?.battery) return;
    const cell = batteryModule.battery;
    if (cell.charge >= cell.maxcharge) return;
    if (this.usePower(this.chargeRate, true)) this.computer.givePower(this.chargeRate * CELLRATE);
  }
}

/** /obj/item/computer_hardware/recharger/APC: wirelessly from the nearby APC */
export class ApcRecharger extends Recharger {
  override type = "/obj/item/computer_hardware/recharger/APC";
  override usePower(amount: number, _charging = false) {
    const physical = this.computer?.physical;
    if (physical instanceof Machinery) {
      if (physical.powered()) {
        physical.usePowerOnce(amount);
        return true;
      }
    } else {
      const A = this.getTurf()?.area;
      if (!A) return false;
      if (A.powered("equip")) {
        A.usePower(amount, "equip");
        return true;
      }
    }
    return false;
  }
}

/** /obj/item/computer_hardware/recharger/wired: from the power wire under an anchored console */
export class WiredRecharger extends Recharger {
  override type = "/obj/item/computer_hardware/recharger/wired";
  override canInstall(M: ModularComputer, user: Mob | null = null) {
    if (M.physical instanceof Machinery && M.physical.anchored) return super.canInstall(M, user);
    user?.toChat(`<span class='warning'>${this.theName(true)} is incompatible with portable computers!</span>`);
    return false;
  }
  override usePower(amount: number, _charging = false) {
    const M = this.computer?.physical;
    if (M instanceof Machinery && M.anchored) {
      const T = M.loc;
      if (!T || !T.isTurf()) return false;
      const C = getCableNode(T as Turf);
      if (!C || !C.powernet) return false;
      const powerInNet = C.powernet.avail - C.powernet.load;
      if (powerInNet && powerInNet > amount) {
        C.powernet.load += amount;
        return true;
      }
    }
    return false;
  }
}

/** /obj/item/computer_hardware/recharger/lambda: adminbus, from its own bluespace dimension */
export class LambdaRecharger extends Recharger {
  override type = "/obj/item/computer_hardware/recharger/lambda";
  override chargeRate = 100000;
  override usePower() {
    return true;
  }
}

// ---- network_card.dm ----
/** /obj/item/computer_hardware/network_card */
export class NetworkCard extends Hardware {
  override type = "/obj/item/computer_hardware/network_card";
  override powerUsage = 50;
  /** Technically the MAC address of this device. Can't be changed by the user */
  identificationId = 0;
  /** The nickname seen on the network */
  identificationString = "";
  longRange = false;
  /** Hard-wired, so always on, ignoring the wireless checks */
  ethernet = false;
  override malfunctionProbability = 1;
  override deviceType = MC.NET;
  private static ntnetCardUid = 1;
  override initialize() {
    super.initialize();
    this.identificationId = NetworkCard.ntnetCardUid++;
  }
  override diagnostics(user: Mob) {
    super.diagnostics(user);
    user.toChat(`NIX Unique ID: ${this.identificationId}`);
    user.toChat(`NIX User Tag: ${this.identificationString}`);
    user.toChat("Supported protocols:");
    user.toChat("511.m SFS (Subspace) - Standard Frequency Spread");
    if (this.longRange) user.toChat("511.n WFS/HB (Subspace) - Wide Frequency Spread/High Bandiwdth");
    if (this.ethernet) user.toChat("OpenEth (Physical Connection) - Physical network connection port");
  }
  /** get_network_tag() */
  networkTag() {
    return `${this.identificationString} (NID ${this.identificationId})`;
  }
  /** get_signal(): 0 none, 1 low, 2 high, 3 wired */
  getSignal(specificAction = 0) {
    if (!this.computer) return 0;
    if (!this.checkFunctionality()) return 0;
    if (this.ethernet) return 3;
    if (!ntnet.checkFunction(specificAction)) return 0;
    const T = this.computer.getTurf();
    // On station: low or high signal depending on the card
    if (T && (isStationLevel(T.z) || isMiningLevel(T.z))) return this.longRange ? 2 : 1;
    // Off station, an upgraded card still gets a low signal
    if (this.longRange) return 1;
    return 0;
  }
}

/** /obj/item/computer_hardware/network_card/advanced */
export class AdvancedNetworkCard extends NetworkCard {
  override type = "/obj/item/computer_hardware/network_card/advanced";
  override longRange = true;
  override powerUsage = 100;
}

/** /obj/item/computer_hardware/network_card/wired */
export class WiredNetworkCard extends NetworkCard {
  override type = "/obj/item/computer_hardware/network_card/wired";
  override ethernet = true;
  override powerUsage = 100;
}

// ---- card_slot.dm ----
/** /obj/item/computer_hardware/card_slot */
export class CardSlot extends Hardware {
  override type = "/obj/item/computer_hardware/card_slot";
  override powerUsage = 10;
  override deviceType = MC.CARD;
  storedCard: IdCard | null = null;
  storedCard2: IdCard | null = null;

  override onInstall(M: ModularComputer) {
    M.addVerb(this.deviceType);
  }
  /** Unlike the base, removal leaves the cards in the reader */
  override onRemove(M: ModularComputer) {
    M.removeVerb(this.deviceType);
  }

  override handleAtomDel(A: Atom) {
    if (A === this.storedCard) this.tryEject(1, null, true);
    if (A === this.storedCard2) this.tryEject(2, null, true);
  }
  override destroy() {
    this.tryEject();
    super.destroy();
  }
  /** GetAccess(): the best of both cards */
  override getAccess(): number[] {
    if (this.storedCard && this.storedCard2) return [...new Set([...this.storedCard.getAccess(), ...this.storedCard2.getAccess()])];
    if (this.storedCard) return this.storedCard.getAccess();
    if (this.storedCard2) return this.storedCard2.getAccess();
    return super.getAccess();
  }
  /** GetID() */
  getId(): IdCard | null {
    return this.storedCard ?? this.storedCard2 ?? null;
  }
  override tryInsert(I: Item, user: Mob | null = null) {
    if (!this.computer) return false;
    if (!(I instanceof IdCard)) return false;
    if (this.storedCard && this.storedCard2) {
      user?.toChat(`<span class='warning'>You try to insert ${I.theName()} into ${this.theName()}, but its slots are occupied.</span>`);
      return false;
    }
    if (user) {
      if (!user.transferItemTo(I, this)) return false;
    } else I.forceMove(this);
    if (!this.storedCard) this.storedCard = I;
    else this.storedCard2 = I;
    user?.toChat(`<span class='notice'>You insert ${I.theName()} into ${this.theName()}.</span>`);
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    return true;
  }
  override tryEject(slot = 0, user: Mob | null = null, _forced = false) {
    if (!this.storedCard && !this.storedCard2) {
      user?.toChat(`<span class='warning'>There are no cards in ${this.theName()}.</span>`);
      return false;
    }
    let ejected = 0;
    if (this.storedCard && (!slot || slot === 1)) {
      if (user) user.putInHands(this.storedCard);
      else this.storedCard.forceMove(this.dropLocation());
      this.storedCard = null;
      ejected++;
    }
    if (this.storedCard2 && (!slot || slot === 2)) {
      if (user) user.putInHands(this.storedCard2);
      else this.storedCard2.forceMove(this.dropLocation());
      this.storedCard2 = null;
      ejected++;
    }
    if (!ejected) return false;
    if (this.computer) {
      this.computer.activeProgram?.eventIdRemoved(false, slot);
      for (const P of this.computer.idleThreads) P.eventIdRemoved(true, slot);
    }
    user?.toChat(`<span class='notice'>You remove the card${ejected > 1 ? "s" : ""} from ${this.theName()}.</span>`);
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    return true;
  }
  override attackBy(I: Item, user: Mob) {
    if (super.attackBy(I, user)) return true;
    if (I.isTool("screwdriver")) {
      user.toChat(`<span class='notice'>You press down on the manual eject button with ${I.theName()}.</span>`);
      this.tryEject(0, user);
      return true;
    }
    return false;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.storedCard || this.storedCard2) out.push("There appears to be something loaded in the card slots.");
    return out;
  }
}

// ---- ai_slot.dm ----
type Intellicard = Item & { AI: Atom | null; flush: boolean };
/** /obj/item/computer_hardware/ai_slot */
export class AiSlot extends Hardware {
  override type = "/obj/item/computer_hardware/ai_slot";
  override powerUsage = 100;
  override deviceType = MC.AI;
  storedCard: Intellicard | null = null;
  /** Held shut while the restorer works */
  locked = false;

  override onInstall(M: ModularComputer) {
    M.addVerb(this.deviceType);
  }
  /** Unlike the base, removal leaves the card in the slot */
  override onRemove(M: ModularComputer) {
    M.removeVerb(this.deviceType);
  }

  override handleAtomDel(A: Atom) {
    if (A === this.storedCard) this.tryEject(0, null, true);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.storedCard) out.push("There appears to be an intelliCard loaded. There appears to be a pinhole protecting a manual eject button. A screwdriver could probably press it.");
    return out;
  }
  override tryInsert(I: Item, user: Mob | null = null) {
    if (!this.computer) return false;
    if (!I.isType("/obj/item/aicard")) return false;
    if (this.storedCard) {
      user?.toChat(`<span class='warning'>You try to insert ${I.theName()} into ${this.theName()}, but the slot is occupied.</span>`);
      return false;
    }
    if (user && !user.transferItemTo(I, this)) return false;
    this.storedCard = I as Intellicard;
    user?.toChat(`<span class='notice'>You insert ${I.theName()} into ${this.theName()}.</span>`);
    return true;
  }
  override tryEject(_slot = 0, user: Mob | null = null, forced = false) {
    const card = this.storedCard;
    if (!card) {
      user?.toChat(`<span class='warning'>There is no card in ${this.theName()}.</span>`);
      return false;
    }
    if (this.locked && !forced) {
      user?.toChat("<span class='warning'>Safeties prevent you from removing the card until reconstruction is complete...</span>");
      return false;
    }
    user?.toChat(`<span class='notice'>You remove ${card.name} from ${this.name}.</span>`);
    this.locked = false;
    if (user) user.putInHands(card);
    else card.forceMove(this.dropLocation());
    this.storedCard = null;
    return true;
  }
  override attackBy(I: Item, user: Mob) {
    if (super.attackBy(I, user)) return true;
    if (I.isTool("screwdriver")) {
      user.toChat(`<span class='notice'>You press down on the manual eject button with ${I.theName()}.</span>`);
      this.tryEject(0, user, true);
      return true;
    }
    return false;
  }
}

// ---- printer.dm ----
/** /obj/item/computer_hardware/printer */
export class Printer extends Hardware {
  override type = "/obj/item/computer_hardware/printer";
  override powerUsage = 100;
  override deviceType = MC.PRINT;
  storedPaper = 20;
  maxPaper = 30;
  override diagnostics(user: Mob) {
    super.diagnostics(user);
    user.toChat(`Paper level: ${this.storedPaper}/${this.maxPaper}.`);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>Paper level: ${this.storedPaper}/${this.maxPaper}.</span>`);
    return out;
  }
  /** print_text(): a damaged printer smudges the page */
  printText(textToPrint: string, paperTitle = "") {
    if (!this.storedPaper) return false;
    if (!this.checkFunctionality()) return false;
    const P = world.spawn<Paper>("/obj/item/paper", this.computer?.dropLocation() ?? null);
    P.info = this.damage > this.damageMalfunction ? stars(textToPrint, 100 - this.malfunctionProbability) : textToPrint;
    if (paperTitle) P.name = paperTitle;
    P.updateIcon();
    this.storedPaper--;
    return true;
  }
  override tryInsert(I: Item, user: Mob | null = null) {
    if (!I.isType("/obj/item/paper")) return false;
    if (this.storedPaper >= this.maxPaper) {
      user?.toChat(`<span class='warning'>You try to add ${I.theName()} into ${this.name}, but its paper bin is full!</span>`);
      return false;
    }
    if (user && user.unequip(I) === null && user.isHolding(I)) return false;
    user?.toChat(`<span class='notice'>You insert ${I.theName()} into ${this.name}'s paper recycler.</span>`);
    I.qdel();
    this.storedPaper++;
    return true;
  }
}

registerType("/obj/item/computer_hardware", Hardware);
registerType("/obj/item/computer_hardware/hard_drive", HardDrive);
registerType("/obj/item/computer_hardware/hard_drive/portable", PortableDrive);
registerType("/obj/item/computer_hardware/processor_unit", ProcessorUnit);
registerType("/obj/item/computer_hardware/battery", BatteryModule);
registerType("/obj/item/computer_hardware/recharger", Recharger);
registerType("/obj/item/computer_hardware/recharger/APC", ApcRecharger);
registerType("/obj/item/computer_hardware/recharger/wired", WiredRecharger);
registerType("/obj/item/computer_hardware/recharger/lambda", LambdaRecharger);
registerType("/obj/item/computer_hardware/network_card", NetworkCard);
registerType("/obj/item/computer_hardware/network_card/advanced", AdvancedNetworkCard);
registerType("/obj/item/computer_hardware/network_card/wired", WiredNetworkCard);
registerType("/obj/item/computer_hardware/card_slot", CardSlot);
registerType("/obj/item/computer_hardware/ai_slot", AiSlot);
registerType("/obj/item/computer_hardware/printer", Printer);
