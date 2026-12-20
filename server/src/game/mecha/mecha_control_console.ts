// The exosuit control console and the tracking beacons it reads (mecha_control_console.dm)
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { TimerFlag } from "../../engine/datum";
import { Computer } from "../machinery/computer";
import { openUI, type UIHost } from "../ui";
import { prompts } from "../input";
import { strippedInput } from "../util";
import type { Cell } from "../power/cell";
import { MechaPart } from "./mecha_parts";
import { Mecha, EMP_HEAVY } from "./mecha";

const link = (act: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;
/** round(x, 0.01) */
const round2 = (x: number) => Math.round(x * 100) / 100;

/** /obj/machinery/computer/mecha */
export class MechaConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/mecha";
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  located: Atom[] = [];

  uiTitle() {
    return this.name;
  }

  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }

  uiData(): { html: string } {
    let dat = "<style>h3 {margin: 0px; padding: 0px;}</style><br>\n\t\t\t\t<h3>Tracking beacons data</h3>";
    const trackerlist: MechaTracking[] = [];
    for (const MC of world.instancesOf(Mecha)) trackerlist.push(...MC.trackers);
    for (const TR of trackerlist) {
      const answer = TR.getMechaInfo();
      if (answer) dat += `<hr>${answer}<br/><br>\n\t\t\t\t\t\t${link("send_message", "Send Message", { id: TR.id })} | ${TR.recharging ? "Recharging EMP Pulse...<br>" : link("shock", "<span style='color: #f00;'>(EMP Pulse)</span>", { id: TR.id }) + "<br>"}`;
    }
    dat += "<hr>";
    dat += `${link("refresh", "(Refresh)")}<BR>`;
    return { html: dat };
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (!(user as Mob & { canUseTopic?(A: Atom): boolean }).canUseTopic?.(this)) return false;
    if (action === "send_message") {
      const MT = world.get(Number(params.id));
      if (!(MT instanceof MechaTracking)) return false;
      const message = strippedInput(await prompts.text(user, "Transmit message", "Input message", 1024));
      const M = MT.inMecha();
      if (message?.trim() && M) M.occupantMessage(message);
      return false;
    }
    if (action === "shock") {
      const MT = world.get(Number(params.id));
      if (MT instanceof MechaTracking) MT.shock();
    }
    return true;
  }
}

/** /obj/item/mecha_parts/mecha_tracking */
export class MechaTracking extends MechaPart {
  override type = "/obj/item/mecha_parts/mecha_tracking";
  /** If this beacon allows for AI control. Exists to avoid using istype() on checking. */
  aiBeacon = false;
  recharging = 0;

  /** get_mecha_info() */
  getMechaInfo(): string | 0 {
    if (!this.inMecha()) return 0;
    const M = this.loc as Mecha;
    const cellCharge = M.getCharge();
    let answer = `<b>Name:</b> ${e(M.name)}<br>
<b>Integrity:</b> ${round2((M.objIntegrity / M.maxIntegrity) * 100)}%<br>
<b>Cell Charge:</b> ${cellCharge === null ? "Not Found" : `${(M.cell as Cell).percent()}%`}<br>
<b>Airtank:</b> ${M.internalTank ? `${round2(M.returnPressure() ?? 0)}` : "Not Equipped"} kPa<br>
<b>Pilot:</b> ${e(M.occupant?.name ?? "None")}<br>
<b>Location:</b> ${e(M.getTurf()?.area.name ?? "Unknown")}<br>
<b>Active Equipment:</b> ${e(M.selected?.name ?? "None")}`;
    if (M.isType("/obj/mecha/working/ripley")) {
      const RM = M as Mecha & { cargo: Atom[]; cargoCapacity: number };
      answer += `<br><b>Used Cargo Space:</b> ${round2((RM.cargo.length / RM.cargoCapacity) * 100)}%`;
    }
    return answer;
  }

  override empAct(severity: number) {
    // nothing here shields a beacon (EMP_PROTECT_SELF)
    super.empAct(severity);
    this.qdel();
  }

  override destroy() {
    if (this.loc instanceof Mecha) {
      const M = this.loc;
      const at = M.trackers.indexOf(this);
      if (at >= 0) M.trackers.splice(at, 1);
    }
    super.destroy();
  }

  override tryAttachPart(user: Mob, M: Mecha): boolean | undefined {
    if (!super.tryAttachPart(user, M)) return undefined;
    M.trackers.push(this);
    M.diagHudSetMechtracking();
    return undefined;
  }

  /** in_mecha() */
  inMecha(): Mecha | 0 {
    if (this.loc instanceof Mecha) return this.loc;
    return 0;
  }

  /** shock() */
  shock() {
    if (this.recharging) return;
    const M = this.inMecha();
    if (M) {
      M.empAct(EMP_HEAVY);
      this.addTimer(() => this.recharge(), 5000, TimerFlag.Unique | TimerFlag.Override, "recharge");
      this.recharging = 1;
    }
  }

  /** recharge() */
  recharge() {
    this.recharging = 0;
  }
}

/** /obj/item/mecha_parts/mecha_tracking/ai_control */
export class MechaTrackingAi extends MechaTracking {
  override type = "/obj/item/mecha_parts/mecha_tracking/ai_control";
  override aiBeacon = true;
}

registerType("/obj/machinery/computer/mecha", MechaConsole);
registerType("/obj/item/mecha_parts/mecha_tracking", MechaTracking);
registerType("/obj/item/mecha_parts/mecha_tracking/ai_control", MechaTrackingAi);
