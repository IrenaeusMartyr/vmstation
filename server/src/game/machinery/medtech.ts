// the operating computer (patient monitor next to the surgery table) and the mech bay (recharge port + its
// console). ported from machinery/computer/Operating.dm and mecha/mech_bay.dm
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { openUI, type UIHost } from "../ui";
import { Human } from "../mobs/human";
import { Mecha } from "../mecha/mecha";
import { activeOperations } from "../medical/surgery";

export class OperatingComputer extends Computer implements UIHost {
  override type = "/obj/machinery/computer/operating";
  uiKind = "operating";
  uiSize: [number, number] = [360, 420];
  patient(): Human | null {
    for (const t of world.turfsInRange(this, 1)) {
      if (!t.contents.some((c) => c.isType("/obj/structure/table/optable"))) continue;
      const h = t.contents.find((c): c is Human => c instanceof Human);
      if (h) return h;
    }
    return null;
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const p = this.patient();
    if (!p) return { patient: null };
    return {
      patient: {
        name: p.name,
        stat: p.stat === Stat.Dead ? "Dead" : p.stat === Stat.Conscious ? "Conscious" : "Unconscious",
        health: Math.round(p.health),
        brute: Math.round(p.bruteLoss),
        burn: Math.round(p.fireLoss),
        tox: Math.round(p.toxLoss),
        oxy: Math.round(p.oxyLoss),
        blood: Math.round((p.bloodVolume / 560) * 100),
        bloodType: p.bloodType,
      },
      procedures: activeOperations(p),
    };
  }
  uiAct() {
    return false;
  }
}

export class MechBayPort extends Machinery {
  override type = "/obj/machinery/mech_bay_recharge_port";
  rechargePower = 200; // per second, original max_charge scaled down for our cells
  /** the mech sits on the floor in front of the port */
  mech(): Mecha | null {
    const t = this.getTurf()?.getStep(this.dir);
    return (t?.contents.find((c) => c instanceof Mecha) as Mecha | undefined) ?? null;
  }
  override process(seconds: number) {
    super.process(seconds);
    if (this.stat & (NOPOWER | BROKEN)) return undefined;
    const m = this.mech();
    const cell = m?.cell;
    if (!cell || cell.charge >= cell.maxcharge) return undefined;
    const give = Math.min(this.rechargePower * seconds, cell.maxcharge - cell.charge);
    cell.charge += give;
    this.usePowerOnce(give * 2);
    return undefined;
  }
}

export class MechBayConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/mech_bay_power_console";
  uiKind = "mechbay";
  uiSize: [number, number] = [320, 200];
  port(): MechBayPort | null {
    for (const t of world.turfsInRange(this, 3)) for (const c of t.contents) if (c instanceof MechBayPort) return c;
    return null;
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const p = this.port();
    const m = p?.mech();
    return { port: !!p, mech: m ? { name: m.name, charge: m.cell ? Math.round((m.cell.charge / m.cell.maxcharge) * 100) : null, integrity: Math.round(((m as Mecha & { objIntegrity: number; maxIntegrity: number }).objIntegrity / Math.max(1, (m as Mecha & { maxIntegrity: number }).maxIntegrity)) * 100) } : null };
  }
  uiAct() {
    return false;
  }
}

registerType("/obj/machinery/computer/operating", OperatingComputer);
registerType("/obj/machinery/mech_bay_recharge_port", MechBayPort);
registerType("/obj/machinery/computer/mech_bay_power_console", MechBayConsole);
