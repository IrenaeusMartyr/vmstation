// research/server.dm: the R&D servers and their controller. While any server is working the science techweb gets its
// income (SSresearch); an EMP knocks a server out for a minute and the controller can halt one. Original quirks: the
// server never actually heats its room (produce_heat() is never called), its temperature is the turf's own var rather
// than the air's, and the controller shows a server offline when the controller itself is unpowered
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { EMAGGED } from "../../engine/obj";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { NOPOWER, EMPED } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { componentParts } from "../machinery/construction";
import { addFingerprint } from "../forensics";
import { rand } from "../util";
import { RndMachine } from "./rdmachines";
import { type ResearchMiner, SSresearch, type Techweb } from "./techweb";
import type { UIHost } from "../ui";

const T20C = 293.15;
const ACCESS_RD = 30;

export class RndServer extends RndMachine implements ResearchMiner {
  override type = "/obj/machinery/rnd/server";
  storedResearch!: Techweb;
  heatHealth = 100;
  // Code for point mining here.
  /** temperature should break it. */
  working = true;
  researchDisabled = false;
  serverId = 0;
  baseMiningIncome = 2;
  currentTemp = 0;
  heatGen = 100;
  heatingPower = 40000;
  delay = 500;
  tempToleranceLow = 0;
  tempToleranceHigh = T20C;
  /** 1 = -1 points per degree above high tolerance. 0.5 = -0.5 points per degree above high tolerance. */
  tempPenaltyCoefficient = 0.5;

  constructor() {
    super();
    // ONLY THE R&D CAN CHANGE SERVER SETTINGS.
    this.reqAccess = [ACCESS_RD];
  }

  override initialize() {
    // new /obj/item/circuitboard/machine/rdserver: its default parts, then RefreshParts()
    this.circuit = "/obj/item/circuitboard/machine/rdserver";
    super.initialize();
    // gives us a random four-digit hex number as part of the name. Y'know, for fluff.
    this.name += ` ${rand(1, 65535).toString(16).toUpperCase()}`;
    SSresearch.servers.add(this);
    this.storedResearch = SSresearch.scienceTech;
    this.currentTemp = this.getEnvTemp();
  }
  override destroy() {
    SSresearch.servers.delete(this);
    super.destroy();
  }

  refreshParts() {
    let totRating = 0;
    for (const SP of componentParts(this)) if (SP.isType("/obj/item/stock_parts")) totRating += Number((SP as Item & { rating?: number }).rating ?? 1);
    this.heatGen /= Math.max(1, totRating);
  }

  override updateIconState() {
    if (this.stat & EMPED || this.stat & NOPOWER) this.iconState = "RD-server-off";
    else if (this.researchDisabled) this.iconState = "RD-server-halt";
    else this.iconState = "RD-server-on";
  }

  override powerChange() {
    super.powerChange();
    this.refreshWorking();
  }

  /** refresh_working() */
  refreshWorking() {
    this.working = !(this.stat & EMPED || this.researchDisabled || this.stat & NOPOWER);
    this.updateIcon();
  }

  override empAct(severity: number) {
    super.empAct(severity);
    this.stat |= EMPED;
    this.addTimer(() => this.unemp(), 60000);
    this.refreshWorking();
  }

  unemp() {
    this.stat &= ~EMPED;
    this.refreshWorking();
  }

  /** toggle_disable() */
  toggleDisable() {
    this.researchDisabled = !this.researchDisabled;
    this.refreshWorking();
  }

  mine() {
    const penalty = Math.max(this.getEnvTemp() - this.tempToleranceHigh, 0) * this.tempPenaltyCoefficient;
    this.currentTemp = this.getEnvTemp();
    return Math.max(this.baseMiningIncome - penalty, 0);
  }

  /** get_env_temp(): the turf's temperature var */
  getEnvTemp() {
    const L = this.loc;
    if (L?.isTurf()) return (L as typeof L & { temperature: number }).temperature;
    return 0;
  }
}

export class RndServerControl extends Computer implements UIHost {
  override type = "/obj/machinery/computer/rdservercontrol";
  override iconScreen = "rdcomp";
  override iconKeyboard = "rd_key";
  uiKind = "browse";
  uiSize: [number, number] = [900, 620];
  screen = 0;
  badmin = 0;

  constructor() {
    super();
    this.reqAccess = [ACCESS_RD];
  }

  uiTitle() {
    return this.name;
  }
  uiData() {
    let dat = "<b>Connected Servers:</b>";
    dat += "<table><tr><td style='width:25%'><b>Server</b></td><td style='width:25%'><b>Operating Temp</b></td><td style='width:25%'><b>Status</b></td>";
    for (const S of world.instancesOf(RndServer)) {
      const status = S.stat & EMPED || this.stat & NOPOWER ? "Offline" : `<a href='#' data-act='topic' data-p='${e(JSON.stringify({ toggle: S.id }))}'>(${S.researchDisabled ? "<font color=red>Disabled" : "<font color=lightgreen>Online"}</font>)</a>`;
      dat += `<tr><td style='width:25%'>${e(S.name)}</td><td style='width:25%'>${S.currentTemp}</td><td style='width:25%'>${status}</td><BR>`;
    }
    dat += "</table></br>";
    dat += "<b>Research Log</b></br>";
    const logs = SSresearch.scienceTech.researchLogs;
    if (logs.length) {
      dat += "<table BORDER=\"1\">";
      dat += "<tr><td><b>Entry</b></td><td><b>Research Name</b></td><td><b>Cost</b></td><td><b>Researcher Name</b></td><td><b>Console Location</b></td></tr>";
      for (let i = logs.length; i > 0; i--) {
        dat += `<tr><td>${i}</td>`;
        for (const j of logs[i - 1]) dat += `<td>${e(j)}</td>`;
        dat += "</tr>";
      }
      dat += "</table>";
    } else dat += "</br>No history found.";
    return { html: dat };
  }

  uiAct(usr: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    addFingerprint(this, usr);
    if (params.toggle) {
      if (this.allowed(usr) || this.objFlags & EMAGGED) {
        const S = [...SSresearch.servers].find((s) => (s as RndServer).id === Number(params.toggle)) as RndServer | undefined;
        if (!S) return false; // S.toggle_disable() on null
        S.toggleDisable();
      } else usr.toChat("<span class='danger'>Access Denied.</span>");
    }
    this.updateUsrDialog();
    return true;
  }

  override attackBy(D: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const r = super.attackBy(D, user, params);
    if (r instanceof Promise)
      return r.then((v) => {
        this.updateUsrDialog();
        return v;
      });
    this.updateUsrDialog();
    return r;
  }

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.playSound("sparks", 75, true);
    this.objFlags |= EMAGGED;
    user?.toChat("<span class='notice'>You disable the security protocols.</span>");
    return true;
  }
}

registerType("/obj/machinery/rnd/server", RndServer);
registerType("/obj/machinery/computer/rdservercontrol", RndServerControl);
