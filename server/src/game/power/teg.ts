// The thermoelectric generator (power/generator.dm) and its circulators (binary_devices/circulator.dm). Hot gas runs
// through one circulator, cold through the other, and the generator between them turns the temperature difference
// into power: 65% of the heat moved becomes electricity.
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { AtmosMachinery, BinaryComponent, PIPING_ONE_PER_TURF, PIPING_DEFAULT_LAYER_ONLY } from "../atmos/atmosmachinery";
import { turnDir } from "@vmstation/shared";
import { PowerMachine } from "./power";
import { GasMixture, R_IDEAL_GAS_EQUATION, ONE_ATMOSPHERE } from "../atmos/gas";
import { SSair } from "../atmos/air";
import { openUI } from "../ui";
import { addSimpleRotation, Rotation } from "../components/simple_rotation";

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

/** binary/circulator: node 2 is the inlet, node 1 the outlet; the generator pulls gas through it */
export class Circulator extends BinaryComponent {
  override type = "/obj/machinery/atmospherics/components/binary/circulator";
  override pipeFlags = PIPING_ONE_PER_TURF | PIPING_DEFAULT_LAYER_ONLY;
  override density = true;
  active = false;
  lastPressureDelta = 0;
  flipped: boolean | number = false;
  mode = CIRCULATOR_HOT;
  generator: Teg | null = null;
  override initialize() {
    super.initialize();
    this.circuit = "/obj/item/circuitboard/machine/circulator";
    addSimpleRotation(this, { verbs: [Rotation.Clockwise, Rotation.CounterClockwise] });
  }
  override destroy() {
    if (this.generator) this.disconnectFromGenerator();
    super.destroy();
  }
  /** return_transfer_air(): half the pressure difference pushes through, once there's 10 kPa to overcome friction */
  returnTransferAir(): GasMixture | null {
    const air1 = this.airs[0];
    const air2 = this.airs[1];
    if (!air1 || !air2) return null;
    const outputStartingPressure = air1.pressure();
    const inputStartingPressure = air2.pressure();
    if (outputStartingPressure >= inputStartingPressure - 10) {
      this.lastPressureDelta = 0;
      return null;
    }
    if (air2.temperature > 0) {
      const pressureDelta = (inputStartingPressure - outputStartingPressure) / 2;
      const transferMoles = (pressureDelta * air1.volume) / (air2.temperature * R_IDEAL_GAS_EQUATION);
      this.lastPressureDelta = pressureDelta;
      const removed = air2.remove(transferMoles);
      this.updateParents();
      return removed;
    }
    this.lastPressureDelta = 0;
    return null;
  }
  override processAtmos() {
    this.updateIcon();
    return undefined;
  }
  override updateIconState() {
    super.updateIconState();
    const f = this.flipped ? 1 : 0;
    if (!this.isOperational()) this.iconState = `circ-p-${f}`;
    else if (this.lastPressureDelta > 0) this.iconState = this.lastPressureDelta > ONE_ATMOSPHERE ? `circ-run-${f}` : `circ-slow-${f}`;
    else this.iconState = `circ-off-${f}`;
  }
  override buildOverlays() {
    return [];
  }
  /** wrench_act(): with the panel open, (un)anchor and reconnect to the pipes */
  override async wrenchAct(user: Mob, I: Item) {
    if (!this.panelOpen) return false;
    this.anchored = !this.anchored;
    I.playSound("sound/items/ratchet.ogg", 50, true);
    if (this.generator) this.disconnectFromGenerator();
    user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
    for (let i = 0; i < 2; i++) {
      const node = this.nodes[i];
      if (!node) continue;
      node.disconnect(this);
      this.nodes[i] = null;
      const p = this.parents[i];
      if (p) this.nullifyPipenet(p);
    }
    if (this.anchored) {
      this.setInitDirections();
      this.atmosinit();
      for (const node of [this.nodes[0], this.nodes[1]]) {
        if (!node) continue;
        node.atmosinit();
        node.addMember(this);
      }
      this.buildNetwork();
    }
    return true;
  }
  override setInitDirections() {
    this.initializeDirections = this.dir === N || this.dir === S ? E | W : N | S;
  }
  override getNodeConnects() {
    // BYOND turn(dir, 270) is clockwise 90; turnDir turns clockwise for positive angles
    return this.flipped ? [turnDir(this.dir, 90), turnDir(this.dir, -90)] : [turnDir(this.dir, -90), turnDir(this.dir, 90)];
  }
  override canBeNode(target: AtmosMachinery, iteration: number) {
    return this.anchored ? super.canBeNode(target, iteration) : false;
  }
  override multitoolAct(user: Mob) {
    if (this.generator) this.disconnectFromGenerator();
    this.mode = this.mode ? CIRCULATOR_HOT : CIRCULATOR_COLD;
    user.toChat(`<span class='notice'>You set ${e(this.name)} to ${this.mode ? "cold" : "hot"} mode.</span>`);
    return true;
  }
  override screwdriverAct(user: Mob, tool: Item) {
    this.panelOpen = !this.panelOpen;
    tool.playSound("sound/items/screwdriver.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the panel on ${e(this.name)}.</span>`);
    return true;
  }
  onDeconstruction() {
    if (this.generator) this.disconnectFromGenerator();
  }
  disconnectFromGenerator() {
    const g = this.generator;
    if (!g) return;
    if (this.mode) g.coldCirc = null;
    else g.hotCirc = null;
    g.updateIcon();
    this.generator = null;
  }
  override setPipingLayer(newLayer: number) {
    super.setPipingLayer(newLayer);
    this.pixelX = 0;
    this.pixelY = 0;
  }
  contextVerbs(user: Mob) {
    return user.adjacent(this) ? [{ name: "flip", label: "Flip" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "flip" && user.adjacent(this)) this.flip(user);
  }
  /** circulator_flip() */
  private flip(user: Mob) {
    if (!user.isType("/mob/living/carbon/human")) return;
    if (this.anchored) return user.toChat(`<span class='danger'>${e(this.name)} is anchored!</span>`);
    this.flipped = !this.flipped;
    user.toChat(`<span class='notice'>You flip ${e(this.name)}.</span>`);
    this.updateIcon();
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
  uiKind = "browse";
  uiSize: [number, number] = [460, 300];
  override initialize() {
    super.initialize();
    SSair.atmosMachinery.add(this);
    addSimpleRotation(this, { verbs: [Rotation.Clockwise, Rotation.CounterClockwise] });
    // The circulators may not be set up yet
    this.addTimer(() => {
      this.findCircs();
      this.updateIcon();
    }, 100);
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
  /** on_deconstruction() */
  onDeconstruction() {
    this.killCircs();
  }
  killCircs() {
    if (this.hotCirc) this.hotCirc.generator = null;
    if (this.coldCirc) this.coldCirc.generator = null;
    this.hotCirc = this.coldCirc = null;
  }
  override buildOverlays(): Overlay[] {
    if (this.stat & (NOPOWER | BROKEN)) return [];
    const o: Overlay[] = [];
    const L = Math.min(Math.floor(this.lastgenlev / 100000), 11);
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
      if (hotAir) hot.airs[0]?.merge(hotAir);
      if (coldAir) cold.airs[0]?.merge(coldAir);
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
    const out = Math.floor(this.lastgen / 10);
    this.addAvail(out);
    this.lastgenlev = out;
    this.lastgen -= out;
    return undefined;
  }
  uiTitle() {
    return "Thermo-Electric Generator";
  }
  /** get_menu() */
  uiData() {
    let t = "";
    if (!this.powernet) t += "<span class='bad'>Unable to connect to the power network!</span>";
    else if (this.coldCirc && this.hotCirc) {
      const [c1, c2] = this.coldCirc.airs;
      const [h1, h2] = this.hotCirc.airs;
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

registerType("/obj/machinery/atmospherics/components/binary/circulator", Circulator);
registerType("/obj/machinery/power/generator", Teg);
