// The thermoelectric generator (power/generator.dm) and its circulators (binary_devices/circulator.dm), plus the gas
// miners (atmospherics/machinery/other/miner.dm). Hot gas runs through one circulator, cold through the other, and the
// generator between them turns the temperature difference into power: 65% of the heat moved becomes electricity
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { AtmosMachinery } from "../atmos/machines";
import { PowerMachine, Cable } from "./power";
import { GasMixture, R_IDEAL_GAS_EQUATION, ONE_ATMOSPHERE, T20C, CELL_VOLUME, MOLES_CELLSTANDARD, GAS_PATHS } from "../atmos/gas";
import { airOf, SSair, airUpdate } from "../atmos/air";
import { nodesOf, rebuildPipenets } from "../atmos/pipenet";
import { Space, OpenTurf } from "../turfs/turfs";
import { openUI } from "../ui";

const e = escapeHtml;
const CIRCULATOR_HOT = 0;
const CIRCULATOR_COLD = 1;
const N = 1, S = 2, E = 4, W = 8;
const step = (m: Machinery, d: number) => m.getTurf()?.getStep(d) ?? null;

/** DisplayPower() */
export function displayPower(w: number) {
  if (w < 1000) return `${Math.round(w)} W`;
  if (w < 1e6) return `${(w / 1000).toFixed(2)} kW`;
  if (w < 1e9) return `${(w / 1e6).toFixed(2)} MW`;
  return `${(w / 1e9).toFixed(2)} GW`;
}

export class Circulator extends AtmosMachinery {
  override type = "/obj/machinery/atmospherics/components/binary/circulator";
  mode = CIRCULATOR_HOT;
  flipped = false;
  lastPressureDelta = 0;
  generator: Teg | null = null;
  pipingLayer = 2;
  override initialize() {
    super.initialize();
    this.mode = Number(resolvedVars(this.type).mode ?? CIRCULATOR_HOT);
    SSair.atmosMachinery.add(this);
    this.updateIcon();
  }
  /** airs[1] is the outlet, airs[2] the inlet */
  airs(): [GasMixture | null, GasMixture | null] {
    const [out, inn] = nodesOf(this);
    return [out?.air ?? null, inn?.air ?? null];
  }
  /** return_transfer_air(): half the pressure difference pushes through, if there's at least 10 kPa to overcome friction */
  returnTransferAir(): GasMixture | null {
    const [air1, air2] = this.airs();
    if (!air1 || !air2) {
      this.lastPressureDelta = 0;
      return null;
    }
    const outP = air1.pressure();
    const inP = air2.pressure();
    if (outP >= inP - 10 || air2.temperature <= 0) {
      this.lastPressureDelta = 0;
      return null;
    }
    const delta = (inP - outP) / 2;
    const moles = (delta * 200) / (air2.temperature * R_IDEAL_GAS_EQUATION);
    this.lastPressureDelta = delta;
    return air2.remove(moles);
  }
  processAtmos() {
    this.updateIcon();
  }
  override updateIconState() {
    const f = this.flipped ? 1 : 0;
    if (!this.isOperational()) this.iconState = `circ-p-${f}`;
    else if (this.lastPressureDelta > 0) this.iconState = this.lastPressureDelta > ONE_ATMOSPHERE ? `circ-run-${f}` : `circ-slow-${f}`;
    else this.iconState = `circ-off-${f}`;
  }
  override isOperational() {
    return !(this.stat & BROKEN);
  }
  override screwdriverAct(user: Mob, tool: Item) {
    this.panelOpen = !this.panelOpen;
    tool.playSound("sound/items/screwdriver.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the panel on ${e(this.name)}.</span>`);
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("multitool")) {
      this.disconnect();
      this.mode = this.mode === CIRCULATOR_HOT ? CIRCULATOR_COLD : CIRCULATOR_HOT;
      user.toChat(`<span class='notice'>You set ${e(this.name)} to ${this.mode ? "cold" : "hot"} mode.</span>`);
      return true;
    }
    if (item.isTool("wrench") && this.panelOpen) {
      this.anchored = !this.anchored;
      item.playSound("sound/items/ratchet.ogg", 50, true);
      this.disconnect();
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      rebuildPipenets();
      return true;
    }
    return super.attackBy(item, user);
  }
  /** circulator_flip() */
  flip(user: Mob) {
    if (this.anchored) return user.toChat(`<span class='danger'>${e(this.name)} is anchored!</span>`);
    this.flipped = !this.flipped;
    user.toChat(`<span class='notice'>You flip ${e(this.name)}.</span>`);
    this.updateIcon();
  }
  disconnect() {
    const g = this.generator;
    if (!g) return;
    if (g.coldCirc === this) g.coldCirc = null;
    if (g.hotCirc === this) g.hotCirc = null;
    g.updateIcon();
    this.generator = null;
  }
  override destroy() {
    this.disconnect();
    super.destroy();
  }
}

const GENRATE = 800; // generator output coefficient from Q (unused in the original's maths, kept for reference)
void GENRATE;

export class Teg extends PowerMachine {
  override type = "/obj/machinery/power/generator";
  coldCirc: Circulator | null = null;
  hotCirc: Circulator | null = null;
  lastgen = 0;
  lastgenlev = -1;
  lastcirc = "00";
  uiKind = "tgui_page";
  uiSize: [number, number] = [460, 300];
  override initialize() {
    super.initialize();
    SSair.atmosMachinery.add(this);
    // The circulators may not be set up yet
    this.addTimer(() => {
      this.findCircs();
      this.updateIcon();
    }, 1);
  }
  /** find_circs(): one either side, facing in */
  findCircs() {
    this.killCircs();
    const circs: Circulator[] = [];
    const look = (d: number, facing: number) => {
      const c = step(this, d)?.contents.find((o): o is Circulator => o instanceof Circulator);
      if (c && c.dir === facing) circs.push(c);
    };
    if (this.dir === N || this.dir === S) {
      look(E, W);
      look(W, E);
    } else {
      look(N, S);
      look(S, N);
    }
    for (const c of circs) {
      if (c.mode === CIRCULATOR_COLD && !this.coldCirc) {
        this.coldCirc = c;
        c.generator = this;
      } else if (c.mode === CIRCULATOR_HOT && !this.hotCirc) {
        this.hotCirc = c;
        c.generator = this;
      }
    }
  }
  killCircs() {
    if (this.hotCirc) this.hotCirc.generator = null;
    if (this.coldCirc) this.coldCirc.generator = null;
    this.hotCirc = this.coldCirc = null;
  }
  override buildOverlays(): Overlay[] {
    if (this.stat & (NOPOWER | BROKEN)) return [];
    const o: Overlay[] = [];
    const L = Math.min(Math.round(this.lastgenlev / 100000), 11);
    if (L > 0) o.push({ icon: "icons/obj/power", state: `teg-op${L}`, layer: 0.1, plane: 16 });
    if (this.hotCirc && this.coldCirc) o.push({ icon: this.icon, state: `teg-oc${this.lastcirc}`, layer: 0.1, plane: 16 });
    return o;
  }
  /** process_atmos(): the heat exchange */
  processAtmos() {
    const cold = this.coldCirc;
    const hot = this.hotCirc;
    if (!cold || !hot) return;
    if (this.powernet) {
      const coldAir = cold.returnTransferAir();
      const hotAir = hot.returnTransferAir();
      if (coldAir && hotAir) {
        const cc = coldAir.heatCapacity();
        const hc = hotAir.heatCapacity();
        const dT = hotAir.temperature - coldAir.temperature;
        if (dT > 0 && cc > 0 && hc > 0) {
          const efficiency = 0.65;
          const energy = (dT * hc * cc) / (hc + cc);
          const heat = energy * (1 - efficiency);
          this.lastgen += energy * efficiency;
          hotAir.temperature -= energy / hc;
          coldAir.temperature += heat / cc;
        }
      }
      if (hotAir) hot.airs()[0]?.merge(hotAir);
      if (coldAir) cold.airs()[0]?.merge(coldAir);
      this.updateIcon();
    }
    const circ = `${cold.lastPressureDelta > 0 ? 1 : 0}${hot.lastPressureDelta > 0 ? 1 : 0}`;
    if (circ !== this.lastcirc) {
      this.lastcirc = circ;
      this.updateIcon();
    }
  }
  override process(seconds: number) {
    // Higher numbers make the output change more slowly, not lower: the same energy comes out in the end
    const out = Math.round(this.lastgen / 10);
    this.addAvail(out);
    this.lastgenlev = out;
    this.lastgen -= out;
    return super.process(seconds);
  }
  /** get_menu() */
  uiData() {
    let t = "";
    if (!this.powernet) t += "<span class='bad'>Unable to connect to the power network!</span>";
    else if (this.coldCirc && this.hotCirc) {
      const [c1, c2] = this.coldCirc.airs();
      const [h1, h2] = this.hotCirc.airs();
      const r = (n: number | undefined) => (Math.round((n ?? 0) * 10) / 10).toString();
      t += "<div class='statusDisplay'>";
      t += `Output: ${displayPower(this.lastgenlev)}<br>`;
      t += "<b><font color='blue'>Cold loop</font></b><br>";
      t += `Temperature Inlet: ${r(c2?.temperature)} K / Outlet: ${r(c1?.temperature)} K<br>`;
      t += `Pressure Inlet: ${r(c2?.pressure())} kPa / Outlet: ${r(c1?.pressure())} kPa<br>`;
      t += "<b><font color='red'>Hot loop</font></b><br>";
      t += `Temperature Inlet: ${r(h2?.temperature)} K / Outlet: ${r(h1?.temperature)} K<br>`;
      t += `Pressure Inlet: ${r(h2?.pressure())} kPa / Outlet: ${r(h1?.pressure())} kPa<br>`;
      t += "</div>";
    } else if (!this.hotCirc && this.coldCirc) t += "<span class='bad'>Unable to locate hot circulator!</span>";
    else if (this.hotCirc && !this.coldCirc) t += "<span class='bad'>Unable to locate cold circulator!</span>";
    else t += "<span class='bad'>Unable to locate any parts!</span>";
    return { html: t };
  }
  uiAct() {
    return false;
  }
  override attackHand(user: Mob) {
    openUI(user, this as never);
    return true;
  }
  override screwdriverAct(user: Mob, tool: Item) {
    this.panelOpen = !this.panelOpen;
    tool.playSound("sound/items/screwdriver.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the panel on ${e(this.name)}.</span>`);
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.panelOpen) {
      this.anchored = !this.anchored;
      item.playSound("sound/items/ratchet.ogg", 50, true);
      if (!this.anchored) this.killCircs();
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      return true;
    }
    if (item.isTool("multitool") && this.anchored) {
      this.findCircs();
      user.toChat(`<span class='notice'>You update ${e(this.name)}'s circulator links.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override destroy() {
    this.killCircs();
    super.destroy();
  }
}

// ---- gas miners ----
const GASMINER_POWER_NONE = 0;
const GASMINER_POWER_STATIC = 1;
const GASMINER_POWER_MOLES = 2;
const GASMINER_POWER_KPA = 3;
const GASMINER_POWER_FULLSCALE = 4;

export class GasMiner extends AtmosMachinery {
  override type = "/obj/machinery/atmospherics/miner";
  spawnId: string | null = null;
  spawnTemp = T20C;
  spawnMol = MOLES_CELLSTANDARD * 10;
  maxExtMol = Infinity;
  maxExtKpa = 6500;
  overlayColor = "#FFFFFF";
  active = true;
  powerDraw = GASMINER_POWER_NONE;
  powerDrawStatic = 2000;
  broken = false;
  brokenMessage = "ERROR";
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    const id = v.spawnId as { $type?: string } | string | undefined;
    const path = typeof id === "string" ? id : id?.$type;
    this.spawnId = path ? GAS_PATHS[path] ?? null : null;
    this.overlayColor = String(v.overlayColor ?? "#FFFFFF");
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.broken) l.push(`Its debug output is printing "${this.brokenMessage}".`);
    return l;
  }
  /** check_operation() */
  checkOperation() {
    if (!this.active) return false;
    const t = this.getTurf();
    const air = airOf(t);
    if (!t || !(t instanceof OpenTurf)) return this.setBroken("<span class='boldnotice'>VENT BLOCKED</span>");
    if ((t as { planetaryAtmos?: boolean }).planetaryAtmos) return this.setBroken("<span class='boldwarning'>DEVICE NOT ENCLOSED IN A PRESSURIZED ENVIRONMENT</span>");
    if (t instanceof Space || !air) return this.setBroken("<span class='boldnotice'>AIR VENTING TO SPACE</span>");
    if (air.pressure() > this.maxExtKpa - (this.spawnMol * this.spawnTemp * R_IDEAL_GAS_EQUATION) / CELL_VOLUME) return this.setBroken("<span class='boldwarning'>EXTERNAL PRESSURE OVER THRESHOLD</span>");
    if (air.totalMoles() > this.maxExtMol) return this.setBroken("<span class='boldwarning'>EXTERNAL AIR CONCENTRATION OVER THRESHOLD</span>");
    if (this.broken) {
      this.broken = false;
      this.brokenMessage = "";
      this.updateIcon();
    }
    return true;
  }
  setBroken(message: string) {
    this.brokenMessage = message;
    if (!this.broken) {
      this.broken = true;
      this.updateIcon();
    }
    return false;
  }
  /** update_power() */
  powerNeeded() {
    const p = airOf(this.getTurf())?.pressure() ?? 0;
    switch (this.powerDraw) {
      case GASMINER_POWER_STATIC: return this.powerDrawStatic;
      case GASMINER_POWER_MOLES: return this.spawnMol * 5;
      case GASMINER_POWER_KPA: return p * 0.5;
      case GASMINER_POWER_FULLSCALE: return this.spawnMol * 5 + p * 0.5;
      default: return 0;
    }
  }
  /** do_use_power(): from a cable node under it first, the area otherwise */
  doUsePower(amount: number) {
    if (amount <= 0) return true;
    const cable = this.getTurf()?.contents.find((o): o is Cable => o instanceof Cable && !!o.powernet);
    if (cable?.powernet && cable.powernet.avail > amount) {
      cable.powernet.load += amount;
      return true;
    }
    if (this.powered()) {
      this.usePowerOnce(amount);
      return true;
    }
    return false;
  }
  override process(seconds: number) {
    const need = this.powerNeeded();
    this.checkOperation();
    if (this.active && !this.broken && this.spawnId && this.doUsePower(need)) this.mineGas(seconds);
    return undefined;
  }
  /** mine_gas(): spawn_mol per air tick, so four ticks' worth per two second machine tick */
  mineGas(seconds = 2) {
    const t = this.getTurf();
    const air = airOf(t);
    if (!air || !this.spawnId) return;
    const merger = new GasMixture(CELL_VOLUME);
    merger.gases[this.spawnId] = this.spawnMol * (seconds / 0.5);
    merger.temperature = this.spawnTemp;
    air.merge(merger);
    airUpdate(this);
  }
  override buildOverlays(): Overlay[] {
    if (this.broken) return [{ icon: this.icon, state: "broken", layer: 0.1 }];
    if (this.active) return [{ icon: this.icon, state: "on", layer: 0.1, color: this.overlayColor }];
    return [];
  }
}

registerType("/obj/machinery/atmospherics/components/binary/circulator", Circulator);
registerType("/obj/machinery/power/generator", Teg);
registerType("/obj/machinery/atmospherics/miner", GasMiner);
