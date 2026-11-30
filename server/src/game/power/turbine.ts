// The gas turbine generator. Ported from modules/power/turbine.dm: the compressor draws gas in from the tile it
// faces and spins up on hot, dense gas; the turbine behind it turns that spin into power on the cable under it and
// pushes the exhaust out the other side. The control computer switches the starter.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { turnAround, turnDir } from "@vmstation/shared";
import { PowerMachine } from "./power";
import { Computer } from "../machinery/computer";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { partRating } from "../machinery/construction";
import { openUI, updateUIs, type UIHost } from "../ui";
import { GasMixture } from "../atmos/gas";
import { airOf, airUpdate } from "../atmos/air";
import { displayPower } from "../antag/clockcult";

const e = escapeHtml;
const link = (act: string, label: string) => `<a href='#' data-act='${act}'>${label}</a>`;
const COMPFRICTION = 5e5;
/** TurbGenQ scales the raw energy from the spin; TurbGenG shapes the curve */
const TURBGENQ = 100000;
const TURBGENG = 0.5;

export class Compressor extends PowerMachine {
  override type = "/obj/machinery/power/compressor";
  turbine: Turbine | null = null;
  gasContained = new GasMixture();
  starter = false;
  rpm = 0;
  rpmtarget = 0;
  capacity = 1e6;
  compId: string | number = 0;
  efficiency = 1;
  override connectsToCable() {
    return false;
  }
  /** The inlet is the tile we face */
  get inturf(): Turf | null {
    return this.getTurf()?.getStep(this.dir) ?? null;
  }
  override initialize() {
    super.initialize();
    this.refreshParts();
    this.addTimer(() => {
      this.locateMachinery();
      if (!this.turbine) this.stat |= BROKEN;
    }, 1);
  }
  refreshParts() {
    this.efficiency = (partRating(this, "/obj/item/stock_parts/manipulator") || 2) / 6;
  }
  locateMachinery() {
    if (this.turbine) return;
    const behind = this.getTurf()?.getStep(turnAround(this.dir));
    this.turbine = (behind?.contents.find((c) => c instanceof Turbine) as Turbine | undefined) ?? null;
    if (this.turbine) {
      this.stat &= ~BROKEN;
      this.turbine.locateMachinery();
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) user.toChat(`<span class='notice'>The status display reads: Efficiency at <b>${Math.round(this.efficiency * 100)}%</b>.</span>`);
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.panelOpen) {
      this.dir = turnDir(this.dir, 90);
      this.turbine = null;
      this.locateMachinery();
      if (this.turbine) user.toChat("<span class='notice'>Turbine connected.</span>");
      else {
        user.toChat("<span class='alert'>Turbine not connected.</span>");
        this.stat |= BROKEN;
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override process() {
    if (!this.turbine) this.stat = BROKEN;
    if (this.stat & BROKEN || this.panelOpen || !this.starter) return undefined;
    this.rpm = 0.9 * this.rpm + 0.1 * this.rpmtarget;
    // A simplified intake: a tenth of the moles on the inlet tile
    const inturf = this.inturf;
    const env = airOf(inturf);
    if (env && inturf) {
      this.gasContained.merge(env.remove(env.totalMoles() / 10));
      airUpdate(inturf);
    }
    // Compression friction keeps the spin in check
    this.rpm = Math.min(this.rpm, (COMPFRICTION * this.efficiency) / 2);
    this.rpm = Math.max(0, this.rpm - (this.rpm * this.rpm) / (COMPFRICTION * this.efficiency));
    if (this.starter && !(this.stat & NOPOWER)) {
      this.usePowerOnce(2800);
      if (this.rpm < 1000) this.rpmtarget = 1000;
    } else if (this.rpm < 1000) this.rpmtarget = 0;
    this.updateIcon();
    return undefined;
  }
  override buildOverlays() {
    const level = this.rpm > 50000 ? 4 : this.rpm > 10000 ? 3 : this.rpm > 2000 ? 2 : this.rpm > 500 ? 1 : 0;
    return level ? [{ icon: this.icon, state: `comp-o${level}`, layer: 5 }] : [];
  }
  override destroy() {
    if (this.turbine?.compressor === this) this.turbine.compressor = null;
    this.turbine = null;
    super.destroy();
  }
}

export class Turbine extends PowerMachine implements UIHost {
  override type = "/obj/machinery/power/turbine";
  compressor: Compressor | null = null;
  lastgen = 0;
  productivity = 1;
  uiKind = "browse";
  uiSize: [number, number] = [400, 300];
  /** The outlet is the tile we face */
  get outturf(): Turf | null {
    return this.getTurf()?.getStep(this.dir) ?? null;
  }
  override initialize() {
    super.initialize();
    this.refreshParts();
    this.addTimer(() => {
      this.locateMachinery();
      if (!this.compressor) this.stat |= BROKEN;
    }, 1);
  }
  refreshParts() {
    this.productivity = (partRating(this, "/obj/item/stock_parts/capacitor") || 6) / 6;
  }
  locateMachinery() {
    if (this.compressor) return;
    const behind = this.getTurf()?.getStep(turnAround(this.dir));
    this.compressor = (behind?.contents.find((c) => c instanceof Compressor) as Compressor | undefined) ?? null;
    if (this.compressor) {
      this.stat &= ~BROKEN;
      this.compressor.locateMachinery();
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) user.toChat(`<span class='notice'>The status display reads: Productivity at <b>${Math.round(this.productivity * 100)}%</b>.</span>`);
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.panelOpen) {
      this.dir = turnDir(this.dir, 90);
      this.compressor = null;
      this.locateMachinery();
      if (this.compressor) user.toChat("<span class='notice'>Compressor connected.</span>");
      else {
        user.toChat("<span class='alert'>Compressor not connected.</span>");
        this.stat |= BROKEN;
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override process() {
    const c = this.compressor;
    if (!c) this.stat = BROKEN;
    if (this.stat & BROKEN || this.panelOpen || !c || !c.starter) return undefined;
    // Plot it before you touch TURBGENQ or TURBGENG
    this.lastgen = (c.rpm / TURBGENQ) ** TURBGENG * TURBGENQ * this.productivity;
    this.addAvail(this.lastgen);
    const newrpm = Math.max(0, (c.gasContained.temperature * c.gasContained.totalMoles()) / 4);
    if (!c.starter || newrpm > 1000) c.rpmtarget = newrpm;
    if (c.gasContained.totalMoles() > 0) {
      const amount = Math.min(c.gasContained.totalMoles(), ((c.rpm + 100) / 35000) * c.capacity);
      const removed = c.gasContained.remove(amount);
      const out = this.outturf;
      const outAir = airOf(out);
      if (outAir && out) {
        outAir.merge(removed);
        airUpdate(out);
      }
    }
    this.updateIcon();
    updateUIs(this);
    return undefined;
  }
  override buildOverlays() {
    return this.lastgen > 100 ? [{ icon: this.icon, state: "turb-o", layer: 5 }] : [];
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && (!(this.stat & (NOPOWER | BROKEN)) || user.isType("/mob/living/silicon"));
  }
  uiData() {
    const c = this.compressor;
    let html = `<TT><B>Gas Turbine Generator</B><HR><PRE>Generated power : ${displayPower(this.lastgen)}<BR><BR>`;
    html += `Turbine: ${Math.round(c?.rpm ?? 0)} RPM<BR>`;
    html += `Starter: ${c?.starter ? `${link("str", "Off")} <B>On</B>` : `<B>Off</B> ${link("str", "On")}`}</PRE></TT>`;
    return { html };
  }
  uiAct(_user: Mob, action: string) {
    if (action !== "str" || !this.compressor) return false;
    this.compressor.starter = !this.compressor.starter;
    return true;
  }
  override destroy() {
    if (this.compressor?.turbine === this) this.compressor.turbine = null;
    this.compressor = null;
    super.destroy();
  }
}

export class TurbineComputer extends Computer implements UIHost {
  override type = "/obj/machinery/computer/turbine_computer";
  compressor: Compressor | null = null;
  uiKind = "tgui_page";
  uiSize: [number, number] = [350, 280];
  override initialize() {
    super.initialize();
    this.addTimer(() => this.locateMachinery(), 2);
  }
  locateMachinery() {
    const all = [...world.atoms.values()].filter((a): a is Compressor => a instanceof Compressor);
    if (this.mapId) this.compressor = all.find((c) => String(c.compId) === String(this.mapId)) ?? null;
    else this.compressor = all.find((c) => c.z === this.z && Math.max(Math.abs(c.x - this.x), Math.abs(c.y - this.y)) <= 5) ?? null;
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const c = this.compressor;
    const compBroke = !c || !!(c.stat & BROKEN);
    const turbBroke = !c || !c.turbine || !!(c.turbine.stat & BROKEN);
    let html = "<div class='statusDisplay'>";
    if (!c || !c.turbine) html += "<b>No turbine connected.</b><br>";
    else if (compBroke || turbBroke) html += `<b>Status:</b> <span class='bad'>${compBroke ? "Compressor" : "Turbine"} broken</span><br>`;
    else {
      html += `<b>Status:</b> ${c.starter ? "Online" : "Offline"} ${c.starter ? link("power-off", "Turn off") : link("power-on", "Turn on")}<br>`;
      html += `<b>Turbine speed:</b> ${Math.round(c.rpm)} RPM<br>`;
      html += `<b>Internal temperature:</b> ${Math.round(c.gasContained.temperature)} K<br>`;
      html += `<b>Generated power:</b> ${displayPower(c.turbine.lastgen)}<br>`;
    }
    html += `</div><br>${link("reconnect", "Reconnect")}`;
    return { html };
  }
  uiAct(_user: Mob, action: string) {
    const c = this.compressor;
    switch (action) {
      case "power-on":
      case "power-off":
        if (!c?.turbine) return false;
        c.starter = action === "power-on";
        return true;
      case "reconnect":
        this.locateMachinery();
        return true;
    }
    return false;
  }
}

registerType("/obj/machinery/power/compressor", Compressor);
registerType("/obj/machinery/power/turbine", Turbine);
registerType("/obj/machinery/computer/turbine_computer", TurbineComputer);
