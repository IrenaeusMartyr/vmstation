// Gas miners, ported from modules/atmospherics/machinery/other/miner.dm: a vent from the gas giant that pours its
// gas into an enclosed, pressurised room until the room passes its pressure limit. It refuses to work blocked,
// open to space or on a planet's surface.
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { OpenTurf, Space } from "../turfs/turfs";
import { GasMixture, gasId, R_IDEAL_GAS_EQUATION, T20C, CELL_VOLUME, MOLES_CELLSTANDARD } from "./gas";
import { returnAir, assumeAir, airUpdateTurf } from "./air";
import { AtmosMachinery } from "./atmosmachinery";
import { Cable } from "../power/power";
import { escapeHtml } from "../../engine/atom";

const GASMINER_POWER_NONE = 0;
const GASMINER_POWER_STATIC = 1;
const GASMINER_POWER_MOLES = 2;
const GASMINER_POWER_KPA = 3;
const GASMINER_POWER_FULLSCALE = 4;

/** /obj/machinery/atmospherics/miner */
export class GasMiner extends AtmosMachinery {
  override type = "/obj/machinery/atmospherics/miner";
  override density = false;
  spawnId: string | null = null;
  spawnTemp = T20C;
  spawnMol = MOLES_CELLSTANDARD * 10;
  maxExtMol = Infinity;
  maxExtKpa = 6500;
  overlayColor = "#FFFFFF";
  active = true;
  powerDraw = GASMINER_POWER_NONE;
  powerDrawStatic = 2000;
  powerDrawDynamicMolCoeff = 5;
  powerDrawDynamicKpaCoeff = 0.5;
  broken = false;
  brokenMessage = "ERROR";
  override idlePowerUsage = 150;
  override activePowerUsage = 2000;

  override initialize() {
    super.initialize();
    const raw = initial(this.type, "spawnId") as unknown;
    const path = raw && typeof raw === "object" ? String((raw as { $type?: string }).$type ?? "") : raw ? String(raw) : "";
    this.spawnId = path ? gasId(path) : null;
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.broken) l.push(`Its debug output is printing "${this.brokenMessage}".`);
    return l;
  }
  checkOperation() {
    if (!this.active) return false;
    const T = this.getTurf();
    if (!(T instanceof OpenTurf)) return this.fail("<span class='boldnotice'>VENT BLOCKED</span>");
    if (T.planetaryAtmos) return this.fail("<span class='boldwarning'>DEVICE NOT ENCLOSED IN A PRESSURIZED ENVIRONMENT</span>");
    if (T instanceof Space) return this.fail("<span class='boldnotice'>AIR VENTING TO SPACE</span>");
    const G = returnAir(T);
    if (G.pressure() > this.maxExtKpa - (this.spawnMol * this.spawnTemp * R_IDEAL_GAS_EQUATION) / CELL_VOLUME) return this.fail("<span class='boldwarning'>EXTERNAL PRESSURE OVER THRESHOLD</span>");
    if (G.totalMoles() > this.maxExtMol) return this.fail("<span class='boldwarning'>EXTERNAL AIR CONCENTRATION OVER THRESHOLD</span>");
    if (this.broken) {
      this.setBroken(false);
      this.brokenMessage = "";
    }
    return true;
  }
  private fail(message: string) {
    this.brokenMessage = message;
    this.setBroken(true);
    return false;
  }
  setActive(setting: boolean) {
    if (this.active === setting) return;
    this.active = setting;
    this.updateIcon();
  }
  setBroken(setting: boolean) {
    if (this.broken === setting) return;
    this.broken = setting;
    this.updateIcon();
  }
  updatePower() {
    if (!this.active) this.activePowerUsage = this.idlePowerUsage;
    const T = this.getTurf();
    const P = T ? returnAir(T).pressure() : 0;
    switch (this.powerDraw) {
      case GASMINER_POWER_NONE:
        this.activePowerUsage = 0;
        break;
      case GASMINER_POWER_STATIC:
        this.activePowerUsage = this.powerDrawStatic;
        break;
      case GASMINER_POWER_MOLES:
        this.activePowerUsage = this.spawnMol * this.powerDrawDynamicMolCoeff;
        break;
      case GASMINER_POWER_KPA:
        this.activePowerUsage = P * this.powerDrawDynamicKpaCoeff;
        break;
      case GASMINER_POWER_FULLSCALE:
        this.activePowerUsage = this.spawnMol * this.powerDrawDynamicMolCoeff + P * this.powerDrawDynamicKpaCoeff;
        break;
    }
  }
  /** do_use_power(): from a cable node under it if it can, otherwise the area */
  doUsePower(amount: number) {
    const T = this.getTurf();
    const C = T?.contents.find((c): c is Cable => c instanceof Cable);
    if (C?.powernet && C.powernet.avail > amount) {
      C.powernet.load += amount;
      return true;
    }
    if (this.powered()) {
      this.usePowerOnce(amount);
      return true;
    }
    return false;
  }
  private minerOverlays: Overlay[] = [];
  override updateIconState() {
    this.minerOverlays = [];
    if (this.broken) this.minerOverlays.push({ icon: this.icon, state: "broken" });
    else if (this.active) this.minerOverlays.push({ icon: this.icon, state: "on", color: this.overlayColor });
  }
  override buildOverlays() {
    return this.minerOverlays;
  }
  override process() {
    this.updatePower();
    this.checkOperation();
    if (this.active && !this.broken) {
      if (this.spawnId === null) return false;
      if (this.doUsePower(this.activePowerUsage)) this.mineGas();
    }
    return undefined;
  }
  mineGas() {
    const O = this.getTurf();
    if (!(O instanceof OpenTurf)) return false;
    const merger = new GasMixture();
    merger.gases[this.spawnId!] = this.spawnMol;
    merger.temperature = this.spawnTemp;
    assumeAir(O, merger);
    airUpdateTurf(O, true);
    return true;
  }
  override attackAI(user: Mob) {
    if (this.broken) user.toChat(`${escapeHtml(this.name)} seems to be broken. Its debug interface outputs: ${this.brokenMessage}`);
    return super.attackAI(user);
  }
}

registerType("/obj/machinery/atmospherics/miner", GasMiner);
