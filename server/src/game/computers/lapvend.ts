// The computer vendor, from modules/modular_computers/laptop_vendor.dm: pick a laptop or a tablet, choose its
// processor, battery, drive, network card, recharger, printer and card slot, feed it cash, and it fabricates the
// configured device. Its window is the computer_fabricator interface.
import { world } from "../../engine/world";
import type { Item } from "../../engine/item";
import { NODROP, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, BROKEN, NOPOWER, MAINT } from "../machinery/machinery";
import { openUI, type UIHost } from "../ui";
import type { SpaceCash } from "../items/cash";
import type { Laptop, Tablet } from "./computer";
import type { BatteryModule, Hardware } from "./hardware";
import { MC } from "./hardware";

const enum VendState {
  SelectType = 0,
  SelectLoadout = 1,
  Payment = 2,
  Thankyou = 3,
}
const enum DevType {
  None = 0,
  Laptop = 1,
  Tablet = 2,
}

/** /obj/machinery/lapvend */
export class LapVend extends Machinery implements UIHost {
  override type = "/obj/machinery/lapvend";
  /** The actual laptop or tablet */
  fabricatedLaptop: Laptop | null = null;
  fabricatedTablet: Tablet | null = null;
  state = VendState.SelectType;
  devtype = DevType.None;
  /** Price of the device being vended */
  totalPrice = 0;
  credits = 0;
  /** 1: default, 2: upgraded */
  devCpu = 1;
  /** 1: default, 2: upgraded, 3: advanced */
  devBattery = 1;
  /** 1: default, 2: upgraded, 3: advanced */
  devDisk = 1;
  /** 0: none, 1: basic, 2: long-range */
  devNetcard = 0;
  /** 0: none, 1: standard (laptop only) */
  devApcRecharger = 0;
  /** 0: none, 1: standard */
  devPrinter = 0;
  /** 0: none, 1: standard */
  devCard = 0;
  readonly uiKind = "computer_fabricator";
  readonly uiSize: [number, number] = [500, 400];

  /** reset_order(): every trace of the old order gone, to configure from scratch */
  resetOrder() {
    this.state = VendState.SelectType;
    this.devtype = DevType.None;
    if (this.fabricatedLaptop) {
      this.fabricatedLaptop.qdel();
      this.fabricatedLaptop = null;
    }
    if (this.fabricatedTablet) {
      this.fabricatedTablet.qdel();
      this.fabricatedTablet = null;
    }
    this.devCpu = 1;
    this.devBattery = 1;
    this.devDisk = 1;
    this.devNetcard = 0;
    this.devApcRecharger = 0;
    this.devPrinter = 0;
    this.devCard = 0;
  }
  /** fabricate_and_recalc_price(): the price, and optionally the device itself */
  fabricateAndRecalcPrice(fabricate = false) {
    this.totalPrice = 0;
    const part = (path: string) => world.spawn<Hardware>(path, null);
    const cell = (path: string) => world.spawn<Item>(path, null);
    if (this.devtype === DevType.Laptop) {
      // Generally cheaper, to make it accessible for most station roles
      let batteryModule: BatteryModule | null = null;
      let laptop: Laptop | null = null;
      if (fabricate) {
        laptop = this.fabricatedLaptop = world.spawn<Laptop>("/obj/item/modular_computer/laptop/buildable", this);
        laptop.installComponent(part("/obj/item/computer_hardware/battery"));
        batteryModule = laptop.part<BatteryModule>(MC.CELL);
      }
      this.totalPrice = 99;
      switch (this.devCpu) {
        case 1:
          laptop?.installComponent(part("/obj/item/computer_hardware/processor_unit/small"));
          break;
        case 2:
          laptop?.installComponent(part("/obj/item/computer_hardware/processor_unit"));
          this.totalPrice += 299;
          break;
      }
      switch (this.devBattery) {
        // Basic (750C)
        case 1:
          if (fabricate) batteryModule!.tryInsert(cell("/obj/item/stock_parts/cell/computer"));
          break;
        // Upgraded (1100C)
        case 2:
          if (fabricate) batteryModule!.tryInsert(cell("/obj/item/stock_parts/cell/computer/advanced"));
          this.totalPrice += 199;
          break;
        // Advanced (1500C)
        case 3:
          if (fabricate) batteryModule!.tryInsert(cell("/obj/item/stock_parts/cell/computer/super"));
          this.totalPrice += 499;
          break;
      }
      switch (this.devDisk) {
        // Basic (128GQ)
        case 1:
          laptop?.installComponent(part("/obj/item/computer_hardware/hard_drive"));
          break;
        // Upgraded (256GQ)
        case 2:
          laptop?.installComponent(part("/obj/item/computer_hardware/hard_drive/advanced"));
          this.totalPrice += 99;
          break;
        // Advanced (512GQ)
        case 3:
          laptop?.installComponent(part("/obj/item/computer_hardware/hard_drive/super"));
          this.totalPrice += 299;
          break;
      }
      switch (this.devNetcard) {
        // Basic (short range)
        case 1:
          laptop?.installComponent(part("/obj/item/computer_hardware/network_card"));
          this.totalPrice += 99;
          break;
        // Advanced (long range)
        case 2:
          laptop?.installComponent(part("/obj/item/computer_hardware/network_card/advanced"));
          this.totalPrice += 299;
          break;
      }
      if (this.devApcRecharger) {
        this.totalPrice += 399;
        laptop?.installComponent(part("/obj/item/computer_hardware/recharger/APC"));
      }
      if (this.devPrinter) {
        this.totalPrice += 99;
        laptop?.installComponent(part("/obj/item/computer_hardware/printer/mini"));
      }
      if (this.devCard) {
        this.totalPrice += 199;
        laptop?.installComponent(part("/obj/item/computer_hardware/card_slot"));
      }
      return this.totalPrice;
    } else if (this.devtype === DevType.Tablet) {
      // More expensive, not everyone could probably afford this
      let batteryModule: BatteryModule | null = null;
      let tablet: Tablet | null = null;
      if (fabricate) {
        tablet = this.fabricatedTablet = world.spawn<Tablet>("/obj/item/modular_computer/tablet", this);
        tablet.installComponent(part("/obj/item/computer_hardware/battery"));
        tablet.installComponent(part("/obj/item/computer_hardware/processor_unit/small"));
        batteryModule = tablet.part<BatteryModule>(MC.CELL);
      }
      this.totalPrice = 199;
      switch (this.devBattery) {
        // Basic (300C)
        case 1:
          if (fabricate) batteryModule!.tryInsert(cell("/obj/item/stock_parts/cell/computer/nano"));
          break;
        // Upgraded (500C)
        case 2:
          if (fabricate) batteryModule!.tryInsert(cell("/obj/item/stock_parts/cell/computer/micro"));
          this.totalPrice += 199;
          break;
        // Advanced (750C)
        case 3:
          if (fabricate) batteryModule!.tryInsert(cell("/obj/item/stock_parts/cell/computer"));
          this.totalPrice += 499;
          break;
      }
      switch (this.devDisk) {
        // Basic (32GQ)
        case 1:
          tablet?.installComponent(part("/obj/item/computer_hardware/hard_drive/micro"));
          break;
        // Upgraded (64GQ)
        case 2:
          tablet?.installComponent(part("/obj/item/computer_hardware/hard_drive/small"));
          this.totalPrice += 99;
          break;
        // Advanced (128GQ)
        case 3:
          tablet?.installComponent(part("/obj/item/computer_hardware/hard_drive"));
          this.totalPrice += 299;
          break;
      }
      switch (this.devNetcard) {
        case 1:
          tablet?.installComponent(part("/obj/item/computer_hardware/network_card"));
          this.totalPrice += 99;
          break;
        case 2:
          tablet?.installComponent(part("/obj/item/computer_hardware/network_card/advanced"));
          this.totalPrice += 299;
          break;
      }
      if (this.devPrinter) {
        this.totalPrice += 99;
        tablet?.installComponent(part("/obj/item/computer_hardware/printer"));
      }
      if (this.devCard) {
        this.totalPrice += 199;
        tablet?.installComponent(part("/obj/item/computer_hardware/card_slot"));
      }
      return this.totalPrice;
    }
    return 0;
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "pick_device":
        // A device type is already picked
        if (this.state) return false;
        this.devtype = Number(params.pick);
        this.state = VendState.SelectLoadout;
        this.fabricateAndRecalcPrice(false);
        return true;
      case "clean_order":
        this.resetOrder();
        return true;
      case "purchase":
        this.tryPurchase();
        return true;
    }
    // The rest are only for the Select Loadout step
    if (this.state !== VendState.SelectLoadout && this.devtype) return false;
    const set = (apply: () => void) => {
      apply();
      this.fabricateAndRecalcPrice(false);
      return true;
    };
    switch (action) {
      case "confirm_order":
        // Wait for ID swipe for payment processing
        return set(() => (this.state = VendState.Payment));
      case "hw_cpu":
        return set(() => (this.devCpu = Number(params.cpu)));
      case "hw_battery":
        return set(() => (this.devBattery = Number(params.battery)));
      case "hw_disk":
        return set(() => (this.devDisk = Number(params.disk)));
      case "hw_netcard":
        return set(() => (this.devNetcard = Number(params.netcard)));
      case "hw_tesla":
        return set(() => (this.devApcRecharger = Number(params.tesla)));
      case "hw_nanoprint":
        return set(() => (this.devPrinter = Number(params.print)));
      case "hw_card":
        return set(() => (this.devCard = Number(params.card)));
    }
    return false;
  }
  uiTitle() {
    return "Personal Computer Vendor";
  }
  /** ui_interact(): a broken, unpowered or maintained vendor shows nothing */
  override attackHand(user: Mob) {
    if (this.stat & (BROKEN | NOPOWER | MAINT)) return true;
    openUI(user, this);
    return true;
  }
  override async attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/stack/spacecash")) {
      const c = I as SpaceCash;
      // temporarilyRemoveItemFromInventory()
      if (c.itemFlags & NODROP) return true;
      user.unequip(c, true);
      // The value of one bill, however many are in the stack
      this.credits += c.value;
      this.visibleMessage(`<span class='info'><span class='name'>${user.name}</span> inserts ${c.value} credits into ${this.name}.</span>`);
      c.qdel();
      return true;
    }
    return super.attackBy(I, user);
  }
  /** process_payment() */
  processPayment() {
    if (this.totalPrice > this.credits) {
      this.say("Insufficient credits.");
      return 0;
    }
    return 1;
  }
  uiData() {
    const data: Record<string, unknown> = {};
    data.state = this.state;
    if (this.state === VendState.SelectLoadout) {
      data.devtype = this.devtype;
      data.hw_battery = this.devBattery;
      data.hw_disk = this.devDisk;
      data.hw_netcard = this.devNetcard;
      data.hw_tesla = this.devApcRecharger;
      data.hw_nanoprint = this.devPrinter;
      data.hw_card = this.devCard;
      data.hw_cpu = this.devCpu;
    }
    if (this.state === VendState.SelectLoadout || this.state === VendState.Payment) {
      data.totalprice = this.totalPrice;
      data.credits = this.credits;
    }
    return data;
  }
  /** try_purchase(): awaiting payment, it's made and dropped */
  tryPurchase() {
    if (this.state !== VendState.Payment) return undefined;
    if (!this.processPayment()) return 0;
    this.fabricateAndRecalcPrice(true);
    if (this.devtype === DevType.Laptop && this.fabricatedLaptop) {
      this.fabricatedLaptop.forceMove(this.loc);
      this.fabricatedLaptop = null;
    } else if (this.devtype === DevType.Tablet && this.fabricatedTablet) {
      this.fabricatedTablet.forceMove(this.loc);
      this.fabricatedTablet = null;
    }
    this.credits -= this.totalPrice;
    this.say("Enjoy your new product!");
    this.state = VendState.Thankyou;
    return 1;
  }
}
registerType("/obj/machinery/lapvend", LapVend);
