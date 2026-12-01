// r&d servers and the server controller. Ported from modules/research/server.dm. servers mine research
// points, run hot, and mine less when the server room cooks. Keep the freezer on
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN, EMPED } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { airOf, SSair } from "../atmos/air";
import { partRating } from "../machinery/construction";
import { station, researchServers } from "./research";
import { ACCESS } from "../access";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";

const T20C = 293.15;
const T0C = 273.15;

export class RndServer extends Machinery {
  override type = "/obj/machinery/rnd/server";
  disabled = false;
  heatGen = 100;
  heatingPower = 40000;
  tempToleranceHigh = T20C;
  tempPenalty = 0.5;
  baseIncome = 2;
  currentTemp = 0;
  override initialize() {
    super.initialize();
    this.refreshParts();
    this.currentTemp = this.envTemp();
    this.updateIcon();
  }
  refreshParts() {
    this.heatGen = 100 / Math.max(1, partRating(this, "/obj/item/stock_parts"));
  }
  working() {
    return !(this.stat & (EMPED | NOPOWER | BROKEN)) && !this.disabled;
  }
  override updateIconState() {
    this.iconState = this.stat & (EMPED | NOPOWER) ? "RD-server-off" : this.disabled ? "RD-server-halt" : "RD-server-on";
  }
  envTemp() {
    return airOf(this.getTurf())?.temperature ?? 0;
  }
  /** Fraction of a full server's research this one is making right now */
  mine(): number {
    if (!this.working()) return 0;
    this.currentTemp = this.envTemp();
    const penalty = Math.max(this.currentTemp - this.tempToleranceHigh, 0) * this.tempPenalty;
    return Math.max(this.baseIncome - penalty, 0) / this.baseIncome;
  }
  override process(seconds: number) {
    super.process(seconds);
    // Original produce_heat: like a space heater, up to heatGen degrees above freezing
    const t = this.getTurf();
    const air = airOf(t);
    if (this.working() && air && air.temperature < this.heatGen + T0C) {
      const removed = air.remove(0.25 * air.totalMoles());
      const cap = removed.heatCapacity() || 1;
      removed.temperature = Math.min((removed.temperature * cap + this.heatingPower) / cap, 1000);
      air.merge(removed);
      SSair.active.add(t as never);
    }
    return undefined;
  }
  override empAct(severity: number) {
    this.stat |= EMPED;
    this.updateIcon();
    this.addTimer(() => {
      this.stat &= ~EMPED;
      this.updateIcon();
    }, 600);
    void severity;
  }
}

export class RndServerControl extends Computer implements UIHost {
  override type = "/obj/machinery/computer/rdservercontrol";
  uiKind = "rdservers";
  uiSize: [number, number] = [620, 480];
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const servers = [...world.instancesOf(RndServer)];
    return {
      servers: servers.map((s) => ({ id: s.id, name: s.name, temp: Math.round(s.currentTemp), offline: !!(s.stat & (EMPED | NOPOWER)), disabled: s.disabled })),
      log: [...station.log].reverse(),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "toggle") return false;
    if (!this.emagged && !user.getAccess().includes(ACCESS.rd) && !user.hasUnlimitedAccess()) return user.toChat("<span class='danger'>Access Denied.</span>"), false;
    const s = world.get(Number(params.id));
    if (!(s instanceof RndServer)) return false;
    s.disabled = !s.disabled;
    s.updateIcon();
    log(LogCategory.Game, `${user.ckey} ${s.disabled ? "disabled" : "enabled"} ${s.name}`);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='notice'>You disable the security protocols.</span>");
    return true;
  }
}

registerType("/obj/machinery/rnd/server", RndServer);
// Each working server counts for its share: a hot server room mines less (original server/mine temperature penalty)
researchServers.output = () => {
  let n = 0;
  for (const s of world.instancesOf(RndServer)) if (!(s.stat & (NOPOWER | BROKEN))) n += (s as RndServer & { mine?(): number }).mine?.() ?? 1;
  return n;
};
registerType("/obj/machinery/computer/rdservercontrol", RndServerControl);
