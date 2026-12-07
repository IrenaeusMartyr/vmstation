// Bluespace launchpads. Ported from game/machinery/launch_pad.dm and computer/launchpad_control.dm: a pad and its
// console send everything on the pad to a spot up to fifteen tiles away (times its manipulator rating), or pull
// whatever is there back. Traitors get a briefcase that unfolds into a pad, with a remote to drive it
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Machinery } from "./machinery";
import { Computer } from "./computer";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { openUI, updateUIs, type UIHost } from "../ui";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";

const e = escapeHtml;

export class Launchpad extends Machinery {
  override type = "/obj/machinery/launchpad";
  displayName = "Launchpad";
  teleportSpeed = 35;
  range = 15;
  teleporting = false;
  xOffset = 0;
  yOffset = 0;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.adjacent(this) || user instanceof Observer) out.push(`<span class='notice'>The status display reads: Maximum range: <b>${this.range}</b> units.</span>`);
    return out;
  }
  isAvailable() {
    return !this.destroyed && !(this.stat & 3) && !this.panelOpen;
  }
  setOffsets(x: number, y: number) {
    this.xOffset = Math.max(-this.range, Math.min(this.range, Math.round(x)));
    this.yOffset = Math.max(-this.range, Math.min(this.range, Math.round(y)));
  }
  /** doteleport(): sending moves everything on the pad there, pulling brings everything there here */
  doTeleport(user: Mob, sending: boolean) {
    if (this.teleporting) return user.toChat("<span class='warning'>ERROR: Launchpad busy.</span>");
    const here = this.getTurf();
    if (!here || here.z === 1) return user.toChat("<span class='warning'>ERROR: Launchpad not operative. Heavy area shielding makes teleporting impossible.</span>");
    const target = world.turfAt(this.x + this.xOffset, this.y + this.yOffset, this.z);
    if (!target) return;
    this.playSound("sound/weapons/flash.ogg", 25, true);
    this.teleporting = true;
    this.addTimer(() => {
      this.teleporting = false;
      if (!this.isAvailable()) return;
      const from = sending ? here : target;
      const to = sending ? target : here;
      this.playSound("sound/weapons/emitter2.ogg", 25, true);
      const moved: string[] = [];
      let first = true;
      for (const a of [...from.contents]) {
        if (a === (this as Atom) || !(a as Movable).forceMove) continue;
        const mv = a as Movable;
        // Anchored things stay, unless it's someone on an unanchored chair
        if (mv.anchored && !(a instanceof Observer)) continue;
        if (a instanceof Living && a.buckledTo && (a.buckledTo as Movable).anchored) continue;
        if (a instanceof Mob) moved.push(`${keyName(a)}${a instanceof Living && a.buckledTo ? " (on a chair)" : ""}`);
        else if (a.isType("/obj/structure/closet")) {
          const inside = a.contents.filter((q) => q instanceof Mob || q instanceof Obj).map((q) => (q instanceof Mob ? keyName(q) : q.name));
          moved.push(`${a.name} (${inside.length ? inside.join(", ") : "empty"})`);
        } else moved.push(a.name);
        doTeleport(mv, to, { noEffects: !first, channel: TELEPORT_CHANNEL_BLUESPACE });
        first = false;
      }
      const A = target.area;
      investigateLog(this, `: ${keyName(user)} has teleported ${moved.length ? moved.join(", ") : "nothing"} ${sending ? "to" : "from"} ${target.x}, ${target.y}, ${target.z} (${A ? A.name : "null area"})`, InvestigateSubject.Telesci);
    }, this.teleportSpeed);
  }
}

/** The launchpad console: pick a pad on this level, aim it, launch or pull */
export class LaunchpadConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/launchpad";
  uiKind = "tgui_page";
  uiSize: [number, number] = [400, 420];
  selected: Launchpad | null = null;
  pads() {
    return [...world.instancesOf(Launchpad)].filter((a) => a.z === this.z && !(a instanceof BriefcasePad) && Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y)) <= 20);
  }
  uiTitle() {
    return "Launchpad Control";
  }
  uiData() {
    const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    const pads = this.pads();
    if (!pads.length) return { html: "<span class='bad'>No launchpads linked.</span>" };
    if (!this.selected || !pads.includes(this.selected)) this.selected = pads[0];
    const p = this.selected;
    let dat = `<b>Launchpad:</b> ${pads.map((x, i) => (x === p ? `<b>[${i + 1}]</b>` : link(`[${i + 1}]`, "select", { id: x.id }))).join(" ")}<br><br>`;
    dat += `Target: X ${link("-", "move", { dx: -1 })} ${p.xOffset} ${link("+", "move", { dx: 1 })} &nbsp; Y ${link("-", "move", { dy: -1 })} ${p.yOffset} ${link("+", "move", { dy: 1 })} ${link("[Reset]", "reset")}<br>Range: ${p.range}<br><br>`;
    dat += `${link("[Launch]", "launch")} ${link("[Pull]", "pull")}`;
    return { html: dat };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const p = this.selected;
    if (action === "select") {
      const pad = world.get(Number(params.id));
      if (pad instanceof Launchpad) this.selected = pad;
      return true;
    }
    if (!p) return false;
    if (action === "move") p.setOffsets(p.xOffset + (Number(params.dx) || 0), p.yOffset + (Number(params.dy) || 0));
    else if (action === "reset") p.setOffsets(0, 0);
    else if (action === "launch" || action === "pull") p.doTeleport(user, action === "launch");
    else return false;
    return true;
  }
}

/** The traitor's briefcase pad: picks back up into a briefcase, driven by a remote */
export class BriefcasePad extends Launchpad {
  override type = "/obj/machinery/launchpad/briefcase";
  briefcase: Item | null = null;
  override initialize() {
    super.initialize();
    this.range = 8;
  }
  /** Drag it onto yourself to fold it back up */
  mouseDragTo(to: Atom, user: Mob) {
    if (to !== user || !user.adjacent(this) || !this.briefcase) return false;
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts closing ${e(this.name)}...</span>`);
    void user.doAfter(30, this).then((ok) => {
      if (!ok || this.destroyed || !this.briefcase) return;
      this.briefcase.forceMove(this.getTurf());
      user.putInHands(this.briefcase);
      this.forceMove(this.briefcase);
    });
    return true;
  }
}
export class LaunchpadBriefcase extends Item {
  override type = "/obj/item/storage/briefcase/launchpad";
  pad: BriefcasePad | null = null;
  override initialize() {
    super.initialize();
    this.pad = world.spawn<BriefcasePad>("/obj/machinery/launchpad/briefcase", this);
    this.pad.briefcase = this;
    const remote = world.spawn<LaunchpadRemote>("/obj/item/launchpad_remote", this);
    remote.pad = this.pad;
  }
  override attackSelf(user: Mob) {
    const t = user.getTurf();
    if (!t || !this.pad) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts setting down ${e(this.name)}...</span>`);
    void user.doAfter(30, t).then((ok) => {
      if (!ok || !this.pad || this.destroyed) return;
      user.unequip(this, true);
      this.pad.forceMove(t);
      this.forceMove(this.pad);
    });
  }
}
export class LaunchpadRemote extends Item implements UIHost {
  override type = "/obj/item/launchpad_remote";
  pad: BriefcasePad | null = null;
  uiKind = "tgui_page";
  uiSize: [number, number] = [360, 260];
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiTitle() {
    return "Briefcase Launchpad Remote";
  }
  uiCanUse(user: Mob) {
    return user.holds(this);
  }
  uiData() {
    const p = this.pad;
    const link = (label: string, act: string, q: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(q))}'>${label}</a>`;
    if (!p || p.destroyed) return { html: "<span class='bad'>No launchpad found. Link the remote to a launchpad.</span>" };
    if (p.loc instanceof LaunchpadBriefcase) return { html: "<span class='bad'>The launchpad is closed.</span>" };
    return { html: `Target: X ${link("-", "move", { dx: -1 })} ${p.xOffset} ${link("+", "move", { dx: 1 })} &nbsp; Y ${link("-", "move", { dy: -1 })} ${p.yOffset} ${link("+", "move", { dy: 1 })}<br>Range: ${p.range}<br><br>${link("[Launch]", "launch")} ${link("[Pull]", "pull")}` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const p = this.pad;
    if (!p || p.loc instanceof LaunchpadBriefcase) return false;
    if (action === "move") p.setOffsets(p.xOffset + (Number(params.dx) || 0), p.yOffset + (Number(params.dy) || 0));
    else if (action === "launch" || action === "pull") p.doTeleport(user, action === "launch");
    else return false;
    updateUIs(this);
    return true;
  }
  /** Use the remote on a briefcase pad to link it */
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity && target instanceof BriefcasePad) {
      this.pad = target;
      user.toChat("<span class='notice'>You link the remote to the launchpad.</span>");
    }
  }
}

registerType("/obj/machinery/launchpad", Launchpad);
registerType("/obj/machinery/launchpad/briefcase", BriefcasePad);
registerType("/obj/machinery/computer/launchpad", LaunchpadConsole);
registerType("/obj/item/storage/briefcase/launchpad", LaunchpadBriefcase);
registerType("/obj/item/launchpad_remote", LaunchpadRemote);
