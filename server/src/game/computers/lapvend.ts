// The computer vendor, from modules/modular_computers/laptop_vendor.dm: pick a laptop or a tablet, choose its
// processor, battery, drive, network card, recharger, printer and card slot, feed it cash, and it fabricates the
// configured device.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery, BROKEN, NOPOWER, MAINT } from "../machinery/machinery";
import { updateUIs, type UIHost } from "../ui";
import type { ModularComputer } from "./computer";
import type { Hardware } from "./hardware";

type Loadout = { cpu: number; battery: number; disk: number; netcard: number; tesla: number; print: number; card: number };

/** What each option costs and installs, for the laptop (1) and the tablet (2) */
const LAPTOP = {
  base: 99,
  cpu: [null, ["/obj/item/computer_hardware/processor_unit/small", 0], ["/obj/item/computer_hardware/processor_unit", 299]],
  battery: [null, ["/obj/item/stock_parts/cell/computer", 0], ["/obj/item/stock_parts/cell/computer/advanced", 199], ["/obj/item/stock_parts/cell/computer/super", 499]],
  disk: [null, ["/obj/item/computer_hardware/hard_drive", 0], ["/obj/item/computer_hardware/hard_drive/advanced", 99], ["/obj/item/computer_hardware/hard_drive/super", 299]],
  netcard: [null, ["/obj/item/computer_hardware/network_card", 99], ["/obj/item/computer_hardware/network_card/advanced", 299]],
  tesla: [null, ["/obj/item/computer_hardware/recharger/APC", 399]],
  print: [null, ["/obj/item/computer_hardware/printer/mini", 99]],
  card: [null, ["/obj/item/computer_hardware/card_slot", 199]],
} as const;
const TABLET = {
  base: 199,
  // the tablet always gets the small processor
  cpu: [null, null, null],
  battery: [null, ["/obj/item/stock_parts/cell/computer/nano", 0], ["/obj/item/stock_parts/cell/computer/micro", 199], ["/obj/item/stock_parts/cell/computer", 499]],
  disk: [null, ["/obj/item/computer_hardware/hard_drive/micro", 0], ["/obj/item/computer_hardware/hard_drive/small", 99], ["/obj/item/computer_hardware/hard_drive", 299]],
  netcard: [null, ["/obj/item/computer_hardware/network_card", 99], ["/obj/item/computer_hardware/network_card/advanced", 299]],
  tesla: [null, null],
  print: [null, ["/obj/item/computer_hardware/printer", 99]],
  card: [null, ["/obj/item/computer_hardware/card_slot", 199]],
} as const;
type Option = readonly [string, number] | null;
const LABELS: Record<keyof Loadout, string[]> = {
  cpu: ["", "Standard", "Upgraded"],
  battery: ["", "Standard", "Upgraded", "Advanced"],
  disk: ["", "Standard", "Upgraded", "Advanced"],
  netcard: ["None", "Standard", "Advanced"],
  tesla: ["None", "Standard"],
  print: ["None", "Standard"],
  card: ["None", "Standard"],
};
const ACTION_KEYS: Record<string, keyof Loadout> = { hw_cpu: "cpu", hw_battery: "battery", hw_disk: "disk", hw_netcard: "netcard", hw_tesla: "tesla", hw_nanoprint: "print", hw_card: "card" };

export class LapVend extends Machinery implements UIHost {
  override type = "/obj/machinery/lapvend";
  /** 0: select device type, 1: select loadout, 2: payment, 3: thank you */
  state = 0;
  /** 0: none, 1: laptop, 2: tablet */
  devtype = 0;
  totalPrice = 0;
  credits = 0;
  loadout: Loadout = { cpu: 1, battery: 1, disk: 1, netcard: 0, tesla: 0, print: 0, card: 0 };
  uiKind = "browse";
  uiSize: [number, number] = [500, 400];

  /** reset_order() */
  resetOrder() {
    this.state = 0;
    this.devtype = 0;
    this.loadout = { cpu: 1, battery: 1, disk: 1, netcard: 0, tesla: 0, print: 0, card: 0 };
  }
  private table() {
    return this.devtype === 1 ? LAPTOP : this.devtype === 2 ? TABLET : null;
  }
  /** fabricate_and_recalc_price(): the price, and the device itself if asked */
  fabricateAndRecalcPrice(fabricate = false): ModularComputer | null {
    const t = this.table();
    this.totalPrice = 0;
    if (!t) return null;
    let made: ModularComputer | null = null;
    const install = (path: string) => {
      if (!made) return;
      made.installComponent(world.spawn<Hardware>(path, this));
    };
    if (fabricate) {
      made = world.spawn<ModularComputer>(this.devtype === 1 ? "/obj/item/modular_computer/laptop/buildable" : "/obj/item/modular_computer/tablet", this);
      install("/obj/item/computer_hardware/battery");
      if (this.devtype === 2) install("/obj/item/computer_hardware/processor_unit/small");
    }
    this.totalPrice = t.base;
    for (const key of ["cpu", "battery", "disk", "netcard", "tesla", "print", "card"] as const) {
      const opt = (t[key] as readonly Option[])[this.loadout[key]] ?? null;
      if (!opt) continue;
      this.totalPrice += opt[1];
      if (!fabricate || !made) continue;
      if (key === "battery") {
        const cell = world.spawn<Item>(opt[0], this);
        made.battery()?.tryInsert(cell, null);
      } else install(opt[0]);
    }
    return made;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/spacecash")) {
      const value = (Number(initial(item.type, "value")) || 0) * Number((item as Item & { amount?: number }).amount ?? 1);
      user.unequip(item, true);
      this.credits += value;
      this.visibleMessage(`<span class='info'><span class='name'>${e(user.name)}</span> inserts ${value} credits into ${e(this.name)}.</span>`);
      item.qdel();
      updateUIs(this);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** try_purchase() */
  tryPurchase() {
    if (this.state !== 2) return false;
    if (this.totalPrice > this.credits) {
      this.say("Insufficient credits.");
      return false;
    }
    const made = this.fabricateAndRecalcPrice(true);
    made?.forceMove(this.getTurf());
    this.credits -= this.totalPrice;
    this.say("Enjoy your new product!");
    this.state = 3;
    return true;
  }
  uiTitle() {
    return "Personal Computer Vendor";
  }
  uiCanUse() {
    return !(this.stat & (BROKEN | NOPOWER | MAINT));
  }
  uiData() {
    const link = (label: string, act: string, p: Record<string, unknown> = {}, on = false) => (on ? `<span class='linkOn'>${label}</span>` : `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`);
    let html = "";
    if (this.state === 0) html = `<h3>Select a device</h3>${link("Laptop (from 99 credits)", "pick_device", { pick: 1 })}<br>${link("Tablet (from 199 credits)", "pick_device", { pick: 2 })}`;
    else if (this.state === 1) {
      const t = this.table()!;
      html = `<h3>Configure your ${this.devtype === 1 ? "laptop" : "tablet"}</h3><table>`;
      for (const [act, key] of Object.entries(ACTION_KEYS)) {
        const opts = (t[key] as readonly Option[]).map((o, i) => (o || (i === 0 && LABELS[key][0]) ? i : -1)).filter((i) => i >= 0);
        if (opts.length < 2) continue;
        html += `<tr><td>${key}</td><td>${opts.map((i) => link(LABELS[key][i], act, { [key === "print" ? "print" : key]: i }, this.loadout[key] === i)).join(" ")}</td></tr>`;
      }
      html += `</table><br><b>Total price:</b> ${this.totalPrice} credits<br>${link("Confirm order", "confirm_order")} ${link("Cancel", "clean_order")}`;
    } else if (this.state === 2) html = `<h3>Payment</h3><b>Total price:</b> ${this.totalPrice}<br><b>Credits inserted:</b> ${this.credits}<br>Insert cash to pay.<br>${link("Purchase", "purchase")} ${link("Cancel", "clean_order")}`;
    else html = `<h3>Thank you for your purchase!</h3>${link("Start a new order", "clean_order")}`;
    return { html: `<div class='statusDisplay'>${html}</div>` };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "pick_device") {
      if (this.state) return false;
      const pick = Number(params.pick);
      if (pick !== 1 && pick !== 2) return false;
      this.devtype = pick;
      this.state = 1;
      this.fabricateAndRecalcPrice(false);
      return true;
    }
    if (action === "clean_order") return this.resetOrder(), true;
    if (action === "purchase") return this.tryPurchase(), true;
    // the rest only while choosing a loadout
    if (this.state !== 1 && this.devtype) return false;
    if (action === "confirm_order") {
      this.state = 2;
      this.fabricateAndRecalcPrice(false);
      return true;
    }
    const key = ACTION_KEYS[action];
    if (!key) return false;
    const v = Math.floor(Number(params[key]));
    if (!Number.isFinite(v) || v < 0 || v >= LABELS[key].length) return false;
    this.loadout[key] = v;
    this.fabricateAndRecalcPrice(false);
    return true;
  }
}
registerType("/obj/machinery/lapvend", LapVend);
