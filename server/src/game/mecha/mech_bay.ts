// The mech bay: its recharge floor, the power port and the console that shows what's charging (mech_bay.dm)
import type { Overlay } from "@vmstation/shared";
import { inRange, type Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { componentParts } from "../machinery/construction";
import { openUI, type UIHost } from "../ui";
import { Observer } from "../mobs/observer";
import { Floor } from "../turfs/turfs";
import { Mecha } from "./mecha";

const CARDINALS = [1, 2, 4, 8];

/** /turf/open/floor/mech_bay_recharge_floor: whos idea it was, recharging turfs set in stone to check the west turf for recharge port */
export class MechBayRechargeFloor extends Floor {
  override type = "/turf/open/floor/mech_bay_recharge_floor";

  override breakTile() {
    this.scrapeAway();
  }
}

/** /obj/machinery/mech_bay_recharge_port */
export class MechBayPort extends Machinery {
  override type = "/obj/machinery/mech_bay_recharge_port";
  rechargingMech: Mecha | null = null;
  rechargeConsole: MechBayConsole | null = null;
  maxCharge = 50;
  on = false;
  rechargingTurf: Turf | null = null;

  override initialize() {
    super.initialize();
    this.rechargingTurf = this.loc?.isTurf() ? (this.loc as Turf).getStep(this.dir) : null;
  }

  override destroy() {
    if (this.rechargeConsole && this.rechargeConsole.rechargePort === this) this.rechargeConsole.rechargePort = null;
    super.destroy();
  }

  /** setDir() */
  override get dir() {
    return super.dir;
  }
  override set dir(newDir: number) {
    super.dir = newDir;
    this.rechargingTurf = this.loc?.isTurf() ? (this.loc as Turf).getStep(this.dir) : null;
  }

  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    this.rechargingTurf = this.getTurf()?.getStep(this.dir) ?? null;
  }

  /** RefreshParts() */
  refreshParts() {
    let MC = 0;
    for (const C of componentParts(this)) if (C.isType("/obj/item/stock_parts/capacitor")) MC += (C as Item & { rating: number }).rating;
    this.maxCharge = MC * 25;
  }

  override examine(user: Mob): string[] {
    const ret = super.examine(user);
    if (inRange(user, this, 1) || user instanceof Observer) ret.push(`<span class='notice'>The status display reads: Base recharge rate at <b>${this.maxCharge}J</b> per cycle.</span>`);
    return ret;
  }

  override process(seconds: number): unknown {
    super.process(seconds);
    if (this.stat & NOPOWER || !this.rechargeConsole) return undefined;
    if (!this.rechargingMech) {
      this.rechargingMech = (this.rechargingTurf?.contents.find((c) => c instanceof Mecha) as Mecha | undefined) ?? null;
      if (this.rechargingMech) this.rechargeConsole.updateIcon();
    }
    const M = this.rechargingMech;
    if (M && M.cell) {
      if (M.cell.charge < M.cell.maxcharge) {
        const delta = Math.min(this.maxCharge, M.cell.maxcharge - M.cell.charge);
        M.givePower(delta);
        this.usePowerOnce(delta * 150);
      } else this.rechargeConsole.updateIcon();
      if (M.loc !== this.rechargingTurf) {
        this.rechargingMech = null;
        this.rechargeConsole.updateIcon();
      }
    }
    return undefined;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.defaultDeconstructionScrewdriver(user, "recharge_port-o", "recharge_port", I)) return true;

    if (this.defaultChangeDirectionWrench(user, I)) {
      this.rechargingTurf = this.loc?.isTurf() ? (this.loc as Turf).getStep(this.dir) : null;
      return true;
    }

    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    return super.attackBy(I, user, params);
  }
}

/** /obj/machinery/computer/mech_bay_power_console */
export class MechBayConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/mech_bay_power_console";
  uiKind = "mechbay";
  uiSize: [number, number] = [400, 170];
  rechargePort: MechBayPort | null = null;

  uiTitle() {
    return "Mech Bay Power Control Console";
  }

  override initialize() {
    super.initialize();
    this.reconnect();
  }

  override destroy() {
    if (this.rechargePort && this.rechargePort.rechargeConsole === this) this.rechargePort.rechargeConsole = null;
    super.destroy();
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }

  uiAct(_user: Mob, action: string): boolean {
    switch (action) {
      case "reconnect":
        this.reconnect();
        this.updateIcon();
        return true;
    }
    return false;
  }

  uiData() {
    const data: { recharge_port?: { mech: { health: number; maxhealth: number; cell: { charge: number; maxcharge: number } | null } | null } } = {};
    const port = this.rechargePort;
    if (port && !port.destroyed) {
      data.recharge_port = { mech: null };
      const M = port.rechargingMech;
      if (M && !M.destroyed) {
        data.recharge_port.mech = { health: M.objIntegrity, maxhealth: M.maxIntegrity, cell: null };
        if (M.cell && !M.cell.destroyed) data.recharge_port.mech.cell = { charge: M.cell.charge, maxcharge: M.cell.maxcharge };
      }
    }
    return data;
  }

  /** reconnect() */
  reconnect() {
    if (this.rechargePort) return;
    const T = this.getTurf();
    if (!T) return;
    this.rechargePort = ([...world.turfsInRange(T, 1)].flatMap((t) => t.contents).find((c) => c instanceof MechBayPort) as MechBayPort | undefined) ?? null;
    if (!this.rechargePort) {
      for (const D of CARDINALS) {
        const A = T.getStep(D)?.getStep(D);
        this.rechargePort = (A?.contents.find((c) => c instanceof MechBayPort) as MechBayPort | undefined) ?? null;
        if (this.rechargePort) break;
      }
    }
    if (this.rechargePort) {
      if (!this.rechargePort.rechargeConsole) this.rechargePort.rechargeConsole = this;
      else this.rechargePort = null;
    }
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    const M = this.rechargePort?.rechargingMech;
    if (!this.rechargePort || !M || !M.cell || !(M.cell.charge < M.cell.maxcharge) || this.stat & (NOPOWER | BROKEN)) return o;
    o.push({ icon: this.icon, state: "recharge_comp_on", layer: 0.3 });
    return o;
  }
}

registerType("/turf/open/floor/mech_bay_recharge_floor", MechBayRechargeFloor);
registerType("/obj/machinery/mech_bay_recharge_port", MechBayPort);
registerType("/obj/machinery/computer/mech_bay_power_console", MechBayConsole);
