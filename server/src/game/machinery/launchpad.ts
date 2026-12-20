// Bluespace launchpads (game/machinery/launch_pad.dm and computer/launchpad_control.dm): a pad teleports everything on
// it to a spot up to its range away, or pulls whatever is there back. A console drives the pads linked to it with a
// multitool, up to four of them. Traitors get a briefcase that unfolds into a pad, with a remote made out as a folder
import { log, LogCategory } from "../../log";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER } from "./machinery";
import { Computer } from "./computer";
import { componentParts } from "./construction";
import { Storage } from "../items/storage";
import { Multitool } from "../items/multitool";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { openUI, updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { addFingerprint } from "../forensics";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { isCentcomLevel } from "../levels";
import { clamp, strippedInput } from "../util";

/** The arrows on both windows: how far each moves the target, east and north */
const AIM: Readonly<Record<string, readonly [number, number]>> = {
  right: [1, 0],
  left: [-1, 0],
  up: [0, 1],
  down: [0, -1],
  "up-right": [1, 1],
  "up-left": [-1, 1],
  "down-right": [1, -1],
  "down-left": [-1, -1],
};
const MAX_PAD_NAME = 15;

/** The states of the mark the diagnostic HUDs show over the target */
enum Indicator {
  Target = "launchpad_target",
  Launch = "launchpad_launch",
  Pull = "launchpad_pull",
}

/** /obj/machinery/launchpad */
export class Launchpad extends Machinery {
  override type = "/obj/machinery/launchpad";
  iconTeleport = "lpad-beam";
  /** stationary: the briefcase's pad can't be taken apart */
  stationary = true;
  displayName = "Launchpad";
  teleportSpeed = 3500;
  range = 15;
  /** if it's in the process of teleporting */
  teleporting = false;
  xOffset = 0;
  yOffset = 0;
  private indicator = Indicator.Target;

  /** RefreshParts(): the range grows with the manipulator */
  refreshParts() {
    const rating = componentParts(this)
      .filter((p) => p.isType("/obj/item/stock_parts/manipulator"))
      .reduce((n, p) => n + p.getPartRating(), 0);
    this.range = 15 * rating;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.adjacent(this) || user instanceof Observer) out.push(`<span class='notice'>The status display reads: Maximum range: <b>${this.range}</b> units.</span>`);
    return out;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.stationary) {
      if (this.defaultDeconstructionScrewdriver(user, "lpad-idle-o", "lpad-idle", I)) return true;
      if (this.panelOpen && I instanceof Multitool) {
        I.buffer = this;
        user.toChat(`<span class='notice'>You save the data in the ${e(I.name)}'s buffer.</span>`);
        return true;
      }
      if (this.defaultDeconstructionCrowbar(user, I)) return true;
    }
    return super.attackBy(I, user, params);
  }

  /** isAvailable() */
  isAvailable() {
    return !(this.stat & NOPOWER) && !this.panelOpen;
  }

  /** update_indicator(): DIAG_LAUNCHPAD_HUD, marking the target for diagnostic HUDs */
  diagIndicator(): Overlay | null {
    if (!this.isAvailable() || !world.turfAt(this.x + this.xOffset, this.y + this.yOffset, this.z)) return null;
    return { icon: "icons/effects/effects", state: this.indicator, px: this.xOffset * 32, py: this.yOffset * 32, layer: 2.1 };
  }

  /** The target moved a step, put back on the pad, or set outright; not while it is teleporting */
  aim(action: string): boolean {
    if (action !== "reset" && !(action in AIM)) return false;
    if (this.teleporting) return true;
    if (action === "reset") this.xOffset = this.yOffset = 0;
    else {
      const [dx, dy] = AIM[action];
      this.xOffset = clamp(this.xOffset + dx, -this.range, this.range);
      this.yOffset = clamp(this.yOffset + dy, -this.range, this.range);
    }
    return true;
  }

  /** "rename" */
  async rename(user: Mob) {
    const typed = strippedInput(await prompts.text(user, "Launchpad", "How do you want to rename the launchpad?", MAX_PAD_NAME, this.displayName));
    if (typed) this.displayName = typed;
  }

  /** What both windows show of a pad */
  padData() {
    return {
      pad_name: this.displayName,
      abs_x: Math.abs(this.xOffset),
      abs_y: Math.abs(this.yOffset),
      north_south: this.yOffset > 0 ? "N" : "S",
      east_west: this.xOffset > 0 ? "E" : "W",
    };
  }

  /** teleport(): the console's and the remote's checks before doteleport() */
  static teleport(user: Mob, pad: Launchpad | null, sending: boolean): void {
    if (!pad || pad.destroyed) return void user.toChat("<span class='warning'>ERROR: Launchpad not responding. Check launchpad integrity.</span>");
    if (!pad.isAvailable()) return void user.toChat("<span class='warning'>ERROR: Launchpad not operative. Make sure the launchpad is ready and powered.</span>");
    pad.doTeleport(user, sending);
  }

  /** doteleport(): sending moves everything on the pad there, pulling brings everything there here */
  doTeleport(user: Mob, sending: boolean): void {
    if (this.teleporting) return void user.toChat("<span class='warning'>ERROR: Launchpad busy.</span>");
    const here = this.getTurf();
    if (here && isCentcomLevel(here.z)) return void user.toChat("<span class='warning'>ERROR: Launchpad not operative. Heavy area shielding makes teleporting impossible.</span>");
    const target = world.turfAt(this.x + this.xOffset, this.y + this.yOffset, this.z);
    this.flick(this.iconTeleport);
    this.indicator = sending ? Indicator.Launch : Indicator.Pull;
    this.playSound("sound/weapons/flash.ogg", 25, true);
    this.teleporting = true;
    this.addTimer(() => {
      this.indicator = Indicator.Target;
      // Interrupted (no power, the panel opened), it stays busy
      if (this.destroyed || !this.isAvailable()) return;
      this.teleporting = false;
      // use a lot of power
      this.usePowerOnce(1000);
      const pad = this.getTurf();
      const from = sending ? pad : target;
      const to = sending ? target : pad;
      this.playSound("sound/weapons/emitter2.ogg", 25, true);
      const moved: string[] = [];
      for (const thing of [...(from?.contents ?? [])]) {
        if (thing === this || !(thing instanceof Movable)) continue;
        let onChair = "";
        // if it's anchored, don't teleport
        if (thing.anchored) {
          if (thing instanceof Living) {
            const seat = thing.buckledTo as Movable | null;
            // People on office chairs go with them
            if (!seat || seat.anchored) continue;
            onChair = " (on a chair)";
          } else if (!(thing instanceof Observer)) continue;
        }
        if (thing instanceof Mob) moved.push(`${keyName(thing)}${onChair}`);
        else if (thing.isType("/obj/structure/closet")) {
          const inside = thing.contents.filter((q) => q instanceof Mob || q instanceof Obj).map((q) => (q instanceof Mob ? keyName(q) : q.name));
          moved.push(`${thing.name} (${inside.length ? inside.join(", ") : "empty"})`);
        } else moved.push(thing.name);
        if (to) doTeleport(thing, to, { noEffects: moved.length > 1, channel: TELEPORT_CHANNEL_BLUESPACE });
      }
      const A = target?.area;
      investigateLog(this, `: ${keyName(user)} has teleported ${moved.length ? moved.join(", ") : "nothing"} ${sending ? "to" : "from"} ${this.x + this.xOffset}, ${this.y + this.yOffset}, ${this.z} (${A ? A.name : "null area"})`, InvestigateSubject.Telesci);
    }, this.teleportSpeed);
  }
}

/** /obj/machinery/computer/launchpad */
export class LaunchpadConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/launchpad";
  uiKind = "launchpad_console";
  uiSize: [number, number] = [350, 470];
  /** current UI view */
  private screen: "select" | "control" = "select";
  /** current pad viewed on the screen */
  currentPad: Launchpad | null = null;
  readonly launchpads: Launchpad[] = [];
  private readonly maximumPads = 4;

  uiTitle() {
    return this.name;
  }
  override attackPaw(user: Mob) {
    user.toChat("<span class='warning'>You are too primitive to use this computer!</span>");
    return true;
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    openUI(user, this);
    return true;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (!(W instanceof Multitool)) return super.attackBy(W, user, params);
    if (W.buffer instanceof Launchpad) {
      if (this.launchpads.length < this.maximumPads) {
        if (!this.launchpads.includes(W.buffer)) this.launchpads.push(W.buffer);
        W.buffer = null;
        user.toChat(`<span class='notice'>You upload the data from the ${e(W.name)}'s buffer.</span>`);
        updateUIs(this);
      } else user.toChat(`<span class='warning'>${e(this.name)} cannot handle any more connections!</span>`);
    }
    return true;
  }
  uiData() {
    for (const pad of [...this.launchpads]) if (pad.destroyed) this.launchpads.splice(this.launchpads.indexOf(pad), 1);
    if (!this.launchpads.length) return { screen: "empty" };
    if (this.screen === "select") return { screen: this.screen, launchpads: this.launchpads.map((pad) => ({ name: pad.displayName, id: pad.id, inactive: !!(pad.stat & NOPOWER) })) };
    const pad = this.currentPad;
    if (!pad || pad.destroyed || pad.stat & NOPOWER) return { screen: this.screen, pad_active: false };
    return { screen: this.screen, pad_active: true, ...pad.padData() };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "return") {
      this.screen = "select";
      return true;
    }
    if (action === "select_pad") {
      const pad = this.launchpads.find((p) => p.id === Number(params.id));
      if (!pad) return false;
      this.currentPad = pad;
      this.screen = "control";
      return true;
    }
    const pad = this.currentPad;
    if (!pad || pad.destroyed) return false;
    if (pad.aim(action)) return true;
    switch (action) {
      case "manual_x":
      case "manual_y": {
        if (pad.teleporting) return true;
        const along = action === "manual_x" ? "xOffset" : "yOffset";
        const n = await (along === "xOffset" ? prompts.num(user, "X Offset", "Set the X offset (Horizontal)", pad.xOffset) : prompts.num(user, "Y Offset", "Set the Y offset (Vertical)", pad.yOffset));
        if (n !== null && !pad.destroyed) pad[along] = Math.trunc(clamp(n, -pad.range, pad.range));
        return true;
      }
      case "rename":
        await pad.rename(user);
        return true;
      case "remove":
        if ((await prompts.choose(user, "Are you sure?", ["I'm Sure", "Abort"])) !== "I'm Sure") return true;
        if (this.launchpads.includes(pad)) this.launchpads.splice(this.launchpads.indexOf(pad), 1);
        if (this.currentPad === pad) this.currentPad = null;
        return true;
      case "launch":
      case "pull":
        Launchpad.teleport(user, pad, action === "launch");
        return true;
    }
    return false;
  }
}

/** /obj/machinery/launchpad/briefcase: folds back up into its briefcase, which waits inside it meanwhile */
export class BriefcasePad extends Launchpad {
  override type = "/obj/machinery/launchpad/briefcase";
  closed = true;
  briefcase: LaunchpadBriefcase | null = null;

  /** Initialize(mapload, briefcase): a pad comes only with its briefcase */
  override initialize() {
    super.initialize();
    if (this.briefcase) return;
    log(LogCategory.Game, `${this.name} has been spawned without a briefcase.`);
    this.qdel();
  }
  override destroy() {
    const briefcase = this.briefcase;
    this.briefcase = null;
    if (briefcase && !briefcase.destroyed) briefcase.qdel();
    super.destroy();
  }
  override refreshParts() {}
  override isAvailable() {
    return !this.closed && super.isAvailable();
  }
  /** MouseDrop() */
  mouseDragTo(to: Atom, user: Mob): boolean {
    if (to !== user) return false;
    void this.foldUp(user);
    return true;
  }
  private async foldUp(user: Mob) {
    const usable = () => user instanceof Living && user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"));
    if (!this.briefcase || !user.canHoldItems() || !usable()) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts closing ${e(this.name)}...</span>`, `<span class='notice'>You start closing ${e(this.name)}...</span>`);
    if (!(await user.doAfter(3000, this)) || !this.briefcase || this.closed) return;
    user.putInHands(this.briefcase);
    // hides it from suitcase contents
    this.forceMove(null);
    this.closed = true;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof LaunchpadRemote && I.pad !== this) {
      I.pad = this;
      user.toChat(`<span class='notice'>You link ${e(this.name)} to ${e(I.name)}.</span>`);
      return true;
    }
    return super.attackBy(I, user, params);
  }
}

/** /obj/item/storage/briefcase/launchpad: an ordinary briefcase, until it's used in hand */
export class LaunchpadBriefcase extends Storage {
  override type = "/obj/item/storage/briefcase/launchpad";
  pad: BriefcasePad | null = null;

  override initialize() {
    // In nullspace, to hide it from the briefcase's contents
    this.pad = world.spawn<BriefcasePad>("/obj/machinery/launchpad/briefcase", null, { briefcase: this });
    super.initialize();
    for (const I of this.contents) if (I instanceof LaunchpadRemote) I.pad = this.pad;
  }
  override destroy() {
    const pad = this.pad;
    this.pad = null;
    if (pad && !pad.destroyed) pad.qdel();
    super.destroy();
  }
  override attackSelf(user: Mob) {
    // no setting up in a locker
    if (user.loc?.isTurf()) void this.setDown(user);
  }
  private async setDown(user: Mob) {
    if (!this.pad) return;
    addFingerprint(this, user);
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts setting down ${e(this.name)}...</span>`, `<span class='notice'>You start setting up ${e(this.pad.name)}...</span>`);
    if (!(await user.doAfter(3000, user)) || !this.pad || this.destroyed) return;
    this.pad.forceMove(this.getTurf());
    this.pad.closed = false;
    user.transferItemTo(this, this.pad);
    this.closeAll();
  }
  override attackBy(I: Item, user: Mob) {
    if (I instanceof LaunchpadRemote && this.pad && I.pad !== this.pad) {
      I.pad = this.pad;
      user.toChat(`<span class='notice'>You link ${e(this.pad.name)} to ${e(I.name)}.</span>`);
      return true;
    }
    return super.attackBy(I, user);
  }
}

/** /obj/item/launchpad_remote: passes for a folder */
export class LaunchpadRemote extends Item implements UIHost {
  override type = "/obj/item/launchpad_remote";
  pad: BriefcasePad | null = null;
  uiKind = "launchpad_remote";
  uiSize: [number, number] = [550, 400];

  override attackSelf(user: Mob) {
    openUI(user, this);
    user.toChat(`<span class='notice'>${e(this.name)} projects a display onto your retina.</span>`);
  }
  uiTitle() {
    return "Briefcase Launchpad Remote";
  }
  uiData() {
    const pad = this.pad?.destroyed ? null : this.pad;
    if (!pad || pad.closed) return { has_pad: !!pad, pad_closed: !!pad };
    return { has_pad: true, pad_closed: false, ...pad.padData() };
  }
  async uiAct(user: Mob, action: string) {
    const pad = this.pad;
    if (!pad || pad.destroyed) return false;
    if (pad.aim(action)) return true;
    switch (action) {
      case "rename":
        await pad.rename(user);
        return true;
      case "remove":
        if ((await prompts.choose(user, "Are you sure?", ["I'm Sure", "Abort"])) === "I'm Sure") this.pad = null;
        return true;
      case "launch":
      case "pull":
        Launchpad.teleport(user, pad, action === "launch");
        return true;
    }
    return false;
  }
}

registerType("/obj/machinery/launchpad", Launchpad);
registerType("/obj/machinery/launchpad/briefcase", BriefcasePad);
registerType("/obj/machinery/computer/launchpad", LaunchpadConsole);
registerType("/obj/item/storage/briefcase/launchpad", LaunchpadBriefcase);
registerType("/obj/item/launchpad_remote", LaunchpadRemote);
