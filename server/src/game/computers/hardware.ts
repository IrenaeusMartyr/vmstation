// Modular computer hardware. Ported from modules/modular_computers/hardware: the base component (damage,
// diagnostics, cable repair), hard drives and data disks, processors, batteries and their cells, rechargers
// (APC, wired, lambda), network cards, ID card slots, the intelliCard slot and printers.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { getCableNode } from "../power/power";
import { Human } from "../mobs/human";
import { ntnet } from "./ntnet";
import { e, Program, makeProgram, type ComputerFile } from "./programs";
import type { ModularComputer } from "./computer";

export const MC_CPU = "CPU", MC_HDD = "HDD", MC_SDD = "SDD", MC_CARD = "CARD", MC_NET = "NET", MC_PRINT = "PRINT", MC_CELL = "CELL", MC_CHARGE = "CHARGE", MC_AI = "AI";
const CELLRATE = 0.002;
/** stars(): each character that isn't a space becomes a * with the given chance */
function stars(text: string, chance: number) {
  return [...text].map((c) => (c === " " || Math.random() * 100 >= chance ? c : "*")).join("");
}

type Cell = Item & { charge: number; maxcharge: number; use(n: number): boolean; give(n: number): number };
type Card = Item & { access?: number[] };

export class Hardware extends Item {
  override type = "/obj/item/computer_hardware";
  host: ModularComputer | null = null;
  powerUsage = 0;
  enabled = true;
  /** Can't be switched off (CPU, drives) */
  critical = false;
  /** False for removable media */
  canInstallDirectly = true;
  damage = 0;
  maxDamage = 100;
  damageMalfunction = 20;
  damageFailure = 50;
  malfunctionProbability = 10;
  deviceType = "";
  override initialize() {
    super.initialize();
    this.pixelX = Math.floor(Math.random() * 17) - 8;
    this.pixelY = Math.floor(Math.random() * 17) - 8;
  }
  checkFunctionality() {
    if (!this.enabled || this.damage > this.damageFailure) return false;
    if (this.damage > this.damageMalfunction && Math.random() * 100 < this.malfunctionProbability) return false;
    return true;
  }
  diagnostics(user: Mob) {
    user.toChat(`Hardware Integrity Test... (Corruption: ${this.damage}/${this.maxDamage}) ${this.damage > this.damageFailure ? "FAIL" : this.damage > this.damageMalfunction ? "WARN" : "PASS"}`);
  }
  canInstall(_m: ModularComputer, _user: Mob | null) {
    return this.canInstallDirectly;
  }
  onInstall(_m: ModularComputer, _user: Mob | null) {}
  onRemove(_m: ModularComputer, _user: Mob | null) {
    this.tryEject(0, null, true);
  }
  tryInsert(_item: Item, _user: Mob | null): boolean {
    return false;
  }
  tryEject(_slot = 0, _user: Mob | null = null, _forced = false): boolean {
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/cable_coil")) {
      // Cable patches up damage a little at a time
      if (!this.damage) return user.toChat(`<span class='warning'>${e(this.name)} doesn't seem to require repairs.</span>`), true;
      if ((item as Item & { use(n: number): boolean }).use(1)) {
        user.toChat(`<span class='notice'>You patch up ${e(this.name)} with a bit of ${e(item.name)}.</span>`);
        this.damage = Math.max(0, this.damage - 10);
      }
      return true;
    }
    if (item.isTool("multitool")) {
      user.toChat("***** DIAGNOSTICS REPORT *****");
      this.diagnostics(user);
      user.toChat("******************************");
      return true;
    }
    if (this.tryInsert(item, user)) return true;
    return super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.damage > this.damageFailure) user.toChat("<span class='danger'>It seems to be severely damaged!</span>");
    else if (this.damage > this.damageMalfunction) user.toChat("<span class='warning'>It seems to be damaged!</span>");
    else if (this.damage) user.toChat("<span class='notice'>It seems to be slightly damaged.</span>");
    return out;
  }
  dropAt(): import("../../engine/turf").Turf | null {
    return (this.host?.physicalAtom() ?? this).getTurf();
  }
  override destroy() {
    this.host?.uninstallComponent(this, null);
    super.destroy();
  }
}

// ---- drives ----
export class HardDrive extends Hardware {
  override type = "/obj/item/computer_hardware/hard_drive";
  override critical = true;
  override deviceType = MC_HDD;
  maxCapacity = 128;
  usedCapacity = 0;
  storedFiles: ComputerFile[] = [];
  override initialize() {
    super.initialize();
    this.installDefaultPrograms();
  }
  installDefaultPrograms() {
    for (const p of ["/datum/computer_file/program/computerconfig", "/datum/computer_file/program/ntnetdownload", "/datum/computer_file/program/filemanager"]) {
      const prg = makeProgram(p);
      if (prg) this.storeFile(prg);
    }
  }
  override onRemove(m: ModularComputer) {
    m.shutdownComputer();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    user.toChat(`<span class='notice'>It has ${this.maxCapacity} GQ of storage capacity.</span>`);
    return out;
  }
  override diagnostics(user: Mob) {
    super.diagnostics(user);
    user.toChat(`NT-NFS File Table Status: ${this.storedFiles.length}/999`);
    user.toChat(`Storage capacity: ${this.usedCapacity}/${this.maxCapacity}GQ`);
  }
  recalculateSize() {
    this.usedCapacity = this.storedFiles.reduce((a, f) => a + f.size, 0);
  }
  canStoreFile(f: ComputerFile) {
    if (this.storedFiles.includes(f)) return false;
    const full = `${f.filename}.${f.filetype}`;
    if (this.storedFiles.some((x) => `${x.filename}.${x.filetype}` === full)) return false;
    if (this.storedFiles.length >= 999) return false;
    return this.usedCapacity + f.size <= this.maxCapacity;
  }
  storeFile(f: ComputerFile | null) {
    if (!f || !this.canStoreFile(f) || !this.checkFunctionality()) return false;
    f.holder = this;
    this.storedFiles.push(f);
    this.recalculateSize();
    return true;
  }
  removeFile(f: ComputerFile) {
    if (!this.checkFunctionality() || !this.storedFiles.includes(f)) return false;
    this.storedFiles = this.storedFiles.filter((x) => x !== f);
    this.recalculateSize();
    // Deleting a running program kills it
    if (f instanceof Program && this.host?.activeProgram === f) this.host.killProgram(true);
    return true;
  }
  findFileByName(name: string) {
    if (!name || !this.checkFunctionality()) return null;
    return this.storedFiles.find((f) => f.filename === name) ?? null;
  }
}

/** Data disks: removable, and empty out of the box */
export class PortableDrive extends HardDrive {
  override type = "/obj/item/computer_hardware/hard_drive/portable";
  override critical = false;
  override deviceType = MC_SDD;
  override installDefaultPrograms() {}
  override onRemove(m: ModularComputer) {
    void m;
  }
}

export class ProcessorUnit extends Hardware {
  override type = "/obj/item/computer_hardware/processor_unit";
  override critical = true;
  override deviceType = MC_CPU;
  override malfunctionProbability = 1;
  /** Programs it can keep in the background (plus the one in front) */
  maxIdlePrograms = 2;
  override onRemove(m: ModularComputer) {
    m.shutdownComputer();
  }
}

// ---- power ----
export class BatteryModule extends Hardware {
  override type = "/obj/item/computer_hardware/battery";
  override critical = true;
  override deviceType = MC_CELL;
  override malfunctionProbability = 1;
  get cell(): Cell | null {
    return (this.contents.find((c) => c.isType("/obj/item/stock_parts/cell")) as Cell | undefined) ?? null;
  }
  /** The original New(loc, battery_type) */
  withCell(path: string) {
    world.spawn(path, this);
    return this;
  }
  override tryInsert(item: Item, user: Mob | null) {
    if (!this.host || !item.isType("/obj/item/stock_parts/cell")) return false;
    if (this.cell) return user?.toChat(`<span class='warning'>You try to connect ${e(item.name)} to ${e(this.name)}, but its connectors are occupied.</span>`), false;
    if (item.wClass > this.host.maxHardwareSize) return user?.toChat(`<span class='warning'>This power cell is too large for ${e(this.host.name)}!</span>`), false;
    if (user && !user.transferItemTo(item, this)) return false;
    if (!user) item.forceMove(this);
    user?.toChat(`<span class='notice'>You connect ${e(item.name)} to ${e(this.name)}.</span>`);
    return true;
  }
  override tryEject(_slot = 0, user: Mob | null = null) {
    const cell = this.cell;
    if (!cell) return user?.toChat(`<span class='warning'>There is no power cell connected to ${e(this.name)}.</span>`), false;
    cell.forceMove(this.dropAt());
    if (user) user.putInHands(cell);
    user?.toChat(`<span class='notice'>You detach ${e(cell.name)} from ${e(this.name)}.</span>`);
    if (this.host?.enabled && !this.host.usePower()) this.host.shutdownComputer();
    return true;
  }
}

export class Recharger extends Hardware {
  override type = "/obj/item/computer_hardware/recharger";
  override critical = true;
  override deviceType = MC_CHARGE;
  chargeRate = 100;
  /** Draw power from wherever this recharger gets it. With charging, it's only asking whether it can */
  usePower(_amount: number, charging = false): boolean {
    return charging;
  }
  process() {
    const cell = this.host?.battery()?.cell;
    if (!cell || cell.charge >= cell.maxcharge) return;
    if (this.usePower(this.chargeRate, true)) this.host!.givePower(this.chargeRate * CELLRATE);
  }
}

/** Wirelessly charges from the area's APC */
export class ApcRecharger extends Recharger {
  override type = "/obj/item/computer_hardware/recharger/APC";
  override usePower(amount: number) {
    const phys = this.host?.physicalAtom();
    if (phys instanceof Machinery) {
      if (!phys.powered()) return false;
      phys.usePowerOnce(amount);
      return true;
    }
    const area = (phys ?? this).getTurf()?.area;
    if (!area?.powered("equip")) return false;
    area.usePower(amount, "equip");
    return true;
  }
}

/** Draws straight from the cable under an anchored console */
export class WiredRecharger extends Recharger {
  override type = "/obj/item/computer_hardware/recharger/wired";
  override canInstall(m: ModularComputer, user: Mob | null) {
    const phys = m.physicalAtom();
    if (phys instanceof Machinery && phys.anchored) return super.canInstall(m, user);
    user?.toChat(`<span class='warning'>${e(this.name)} is incompatible with portable computers!</span>`);
    return false;
  }
  override usePower(amount: number) {
    const phys = this.host?.physicalAtom();
    if (!(phys instanceof Machinery) || !phys.anchored) return false;
    const T = phys.loc;
    if (!T?.isTurf()) return false;
    const C = getCableNode(T as import("../../engine/turf").Turf);
    if (!C || !C.powernet) return false;
    const powerInNet = C.powernet.avail - C.powernet.load;
    if (powerInNet && powerInNet > amount) {
      C.powernet.load += amount;
      return true;
    }
    return false;
  }
}

/** Admin-only: power from its own bluespace dimension */
export class LambdaRecharger extends Recharger {
  override type = "/obj/item/computer_hardware/recharger/lambda";
  override chargeRate = 100000;
  override usePower() {
    return true;
  }
}

// ---- networking ----
let ntnetCardUid = 1;
export class NetworkCard extends Hardware {
  override type = "/obj/item/computer_hardware/network_card";
  override deviceType = MC_NET;
  override malfunctionProbability = 1;
  identificationId = ntnetCardUid++;
  identificationString = "";
  longRange = false;
  /** Wired: always connected, whatever NTNet's wireless is doing */
  ethernet = false;
  override initialize() {
    super.initialize();
    this.longRange = this.isType("/obj/item/computer_hardware/network_card/advanced");
    this.ethernet = this.isType("/obj/item/computer_hardware/network_card/wired");
  }
  networkTag() {
    return `${this.identificationString} (NID ${this.identificationId})`;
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
  /** 0 no signal, 1 low, 2 high, 3 wired */
  getSignal(feature = 0) {
    if (!this.host || !this.checkFunctionality()) return 0;
    if (this.ethernet) return 3;
    if (!ntnet.checkFunction(feature)) return 0;
    const t = this.host.physicalAtom().getTurf();
    const trait = t ? world.level(t.z)?.trait : null;
    if (trait === "station" || trait === "mining") return this.longRange ? 2 : 1;
    return this.longRange ? 1 : 0;
  }
}

// ---- slots ----
export class CardSlot extends Hardware {
  override type = "/obj/item/computer_hardware/card_slot";
  override deviceType = MC_CARD;
  storedCard: Card | null = null;
  storedCard2: Card | null = null;
  override getAccess() {
    return [...new Set([...(this.storedCard?.access ?? []), ...(this.storedCard2?.access ?? [])])];
  }
  getId() {
    return this.storedCard ?? this.storedCard2;
  }
  override tryInsert(item: Item, user: Mob | null) {
    if (!this.host || !item.isType("/obj/item/card/id")) return false;
    if (this.storedCard && this.storedCard2) return user?.toChat(`<span class='warning'>You try to insert ${e(item.name)} into ${e(this.name)}, but its slots are occupied.</span>`), false;
    if (user && !user.transferItemTo(item, this)) return false;
    if (!user) item.forceMove(this);
    if (!this.storedCard) this.storedCard = item as Card;
    else this.storedCard2 = item as Card;
    user?.toChat(`<span class='notice'>You insert ${e(item.name)} into ${e(this.name)}.</span>`);
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    if (user instanceof Human) user.updateIcon();
    return true;
  }
  override tryEject(slot = 0, user: Mob | null = null) {
    if (!this.storedCard && !this.storedCard2) return user?.toChat(`<span class='warning'>There are no cards in ${e(this.name)}.</span>`), false;
    let ejected = 0;
    const out = (c: Card) => {
      c.forceMove(this.dropAt());
      if (user) user.putInHands(c);
      ejected++;
    };
    // Programs hear about it before the card actually goes
    if (this.host) {
      this.host.activeProgram?.eventIdRemoved(false, slot);
      for (const p of this.host.idleThreads) p.eventIdRemoved(true, slot);
    }
    if (this.storedCard && (!slot || slot === 1)) {
      out(this.storedCard);
      this.storedCard = null;
    }
    if (this.storedCard2 && (!slot || slot === 2)) {
      out(this.storedCard2);
      this.storedCard2 = null;
    }
    if (!ejected) return false;
    user?.toChat(`<span class='notice'>You remove the card${ejected > 1 ? "s" : ""} from ${e(this.name)}.</span>`);
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      user.toChat(`<span class='notice'>You press down on the manual eject button with ${e(item.name)}.</span>`);
      this.tryEject(0, user);
      return true;
    }
    return super.attackBy(item, user);
  }
}

export class AiSlot extends Hardware {
  override type = "/obj/item/computer_hardware/ai_slot";
  override deviceType = MC_AI;
  storedCard: Item | null = null;
  /** Held shut while the restorer is working */
  locked = false;
  override tryInsert(item: Item, user: Mob | null) {
    if (!this.host || !item.isType("/obj/item/aicard")) return false;
    if (this.storedCard) return user?.toChat(`<span class='warning'>You try to insert ${e(item.name)} into ${e(this.name)}, but the slot is occupied.</span>`), false;
    if (user && !user.transferItemTo(item, this)) return false;
    if (!user) item.forceMove(this);
    this.storedCard = item;
    user?.toChat(`<span class='notice'>You insert ${e(item.name)} into ${e(this.name)}.</span>`);
    return true;
  }
  override tryEject(_slot = 0, user: Mob | null = null, forced = false) {
    if (!this.storedCard) return user?.toChat(`<span class='warning'>There is no card in ${e(this.name)}.</span>`), false;
    if (this.locked && !forced) return user?.toChat("<span class='warning'>Safeties prevent you from removing the card until reconstruction is complete...</span>"), false;
    user?.toChat(`<span class='notice'>You remove ${e(this.storedCard.name)} from ${e(this.name)}.</span>`);
    this.locked = false;
    this.storedCard.forceMove(this.dropAt());
    if (user) user.putInHands(this.storedCard);
    this.storedCard = null;
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      user.toChat(`<span class='notice'>You press down on the manual eject button with ${e(item.name)}.</span>`);
      this.tryEject(0, user, true);
      return true;
    }
    return super.attackBy(item, user);
  }
}

export class Printer extends Hardware {
  override type = "/obj/item/computer_hardware/printer";
  override deviceType = MC_PRINT;
  storedPaper = 20;
  maxPaper = 30;
  override examine(user: Mob) {
    const out = super.examine(user);
    user.toChat(`<span class='notice'>Paper level: ${this.storedPaper}/${this.maxPaper}.</span>`);
    return out;
  }
  override diagnostics(user: Mob) {
    super.diagnostics(user);
    user.toChat(`Paper level: ${this.storedPaper}/${this.maxPaper}.`);
  }
  printText(text: string, title = "") {
    if (!this.storedPaper || !this.checkFunctionality()) return false;
    const paper = world.spawn<Item & { info: string }>("/obj/item/paper", this.dropAt()!);
    // A damaged printer smudges the page
    paper.info = this.damage > this.damageMalfunction ? stars(text, 100 - this.malfunctionProbability) : text;
    if (title) paper.name = title;
    paper.updateIcon();
    this.storedPaper--;
    return true;
  }
  override tryInsert(item: Item, user: Mob | null) {
    if (!item.isType("/obj/item/paper")) return false;
    if (this.storedPaper >= this.maxPaper) return user?.toChat(`<span class='warning'>You try to add ${e(item.name)} into ${e(this.name)}, but its paper bin is full!</span>`), false;
    if (user && !user.unequip(item, true) && item.loc !== user.getTurf()) return false;
    user?.toChat(`<span class='notice'>You insert ${e(item.name)} into ${e(this.name)}'s paper recycler.</span>`);
    item.qdel();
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
registerType("/obj/item/computer_hardware/card_slot", CardSlot);
registerType("/obj/item/computer_hardware/ai_slot", AiSlot);
registerType("/obj/item/computer_hardware/printer", Printer);
