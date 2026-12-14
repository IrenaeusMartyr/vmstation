// The tank transfer valve: two tanks, one valve, one attached device. Open the valve and the gases mix.
// Hot plasma + cold oxygen = the toxins scientist's favourite maxcap. Ported from devices/transfer_valve.dm
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { GasMixture } from "./gas";
import { Living } from "../mobs/living";
import { addFingerprint, fingerprintsLast } from "../forensics";
import { areaCoord, keyName } from "../investigate";
import { logBomber } from "../../admin/secrets_logs";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Tank } from "../items/tanks";
import { Assembly, type PulseTarget } from "../items/assembly";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { messageAdmins } from "../announce";

export class TransferValve extends Item implements PulseTarget, UIHost {
  override type = "/obj/item/transfer_valve";
  tankOne: Tank | null = null;
  tankTwo: Tank | null = null;
  attachedDevice: Assembly | null = null;
  attacher: Mob | null = null;
  valveOpen = false;
  /** toggle: whether a pulse can work the valve, off for half a second after one has */
  toggle = true;
  uiKind = "browse";
  uiWindowKey = "trans_valve";

  /** IsAssemblyHolder() */
  isAssemblyHolder() {
    return true;
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof Tank) {
      if (this.tankOne && this.tankTwo) {
        user.toChat("<span class='warning'>There are already two tanks attached, remove one first!</span>");
        return true;
      }
      if (!this.tankOne) {
        if (!user.transferItemTo(item, this)) return true;
        this.tankOne = item;
      } else {
        if (!user.transferItemTo(item, this)) return true;
        this.tankTwo = item;
      }
      user.toChat("<span class='notice'>You attach the tank to the transfer valve.</span>");
      this.updateIcon();
      return true;
    }
    // The original's TODO: have this take an assembly holder
    if (item instanceof Assembly) {
      if (item.secured) {
        user.toChat("<span class='notice'>The device is secured.</span>");
        return true;
      }
      if (this.attachedDevice) {
        user.toChat("<span class='warning'>There is already a device attached to the valve, remove it first!</span>");
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this.attachedDevice = item;
      user.toChat(`<span class='notice'>You attach the ${escapeHtml(item.name)} to the valve controls and secure it.</span>`);
      // toggle_secure() calls update_icon(), which updates the bomb
      item.toggleSecure();
      this.updateIcon();
      const msg = `attached a ${item.name} to a ttv - ${this.name} at ${areaCoord(this)}`;
      log(LogCategory.Game, `${keyName(user)} ${msg}`);
      logBomber(`${keyName(user)} ${msg}`);
      this.attacher = user;
    }
    return true;
  }

  // Attached device memes: these keep it synced, like a mousetrap in a bag going off when found, or an infrared
  // sensor turning with it
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    // holder_movement()
    if (this.attachedDevice) this.attachedDevice.dir = this.dir;
  }
  /** on_found() */
  onFound(finder: Mob) {
    return !!(this.attachedDevice as (Assembly & { onFound?(f: Mob): boolean }) | null)?.onFound?.(finder);
  }
  override crossed(AM: Movable, old: Atom | null) {
    super.crossed(AM, old);
    this.attachedDevice?.crossed(AM, old);
  }
  // attack_hand() passes nobody on to the device, which a mousetrap can't do anything with

  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    const link = (label: string, key: string) => `<a href='#' data-act='topic' data-p='${JSON.stringify({ [key]: 1 })}'>${label}</a>`;
    const one = this.tankOne, two = this.tankTwo, dev = this.attachedDevice;
    return {
      html: `<B> Valve properties: </B>
	<BR> <B> Attachment one:</B> ${one ? escapeHtml(one.name) : ""} ${one ? link("Remove", "tankone") : ""}
	<BR> <B> Attachment two:</B> ${two ? escapeHtml(two.name) : ""} ${two ? link("Remove", "tanktwo") : ""}
	<BR> <B> Valve attachment:</B> ${dev ? link(escapeHtml(dev.name), "device") : "None"} ${dev ? link("Remove", "rem_device") : ""}
	<BR> <B> Valve status: </B> ${this.valveOpen ? `${link("Closed", "open")} <B>Open</B>` : `<B>Closed</B> ${link("Open", "open")}`}`,
    };
  }
  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return false;
    if (this.tankOne && params.tankone) {
      this.splitGases();
      this.valveOpen = false;
      this.tankOne.forceMove(this.getTurf());
      this.tankOne = null;
      this.updateIcon();
    } else if (this.tankTwo && params.tanktwo) {
      this.splitGases();
      this.valveOpen = false;
      this.tankTwo.forceMove(this.getTurf());
      this.tankTwo = null;
      this.updateIcon();
    } else if (params.open) {
      this.toggleValve();
    } else if (this.attachedDevice) {
      if (params.rem_device) {
        // on_detach(): its holder here is the valve
        this.attachedDevice.forceMove(this.getTurf());
        this.attachedDevice = null;
        this.updateIcon();
      }
      if (params.device) this.attachedDevice?.attackSelf(user);
    }
    addFingerprint(this, user);
    return true;
  }

  /** The device pulsed it: process_activation() */
  assemblyPulsed() {
    this.processActivation();
  }
  processActivation() {
    if (!this.toggle) return;
    this.toggle = false;
    this.toggleValve();
    // To stop a signal being spammed from a proxy sensor constantly going off or whatever
    this.addTimer(() => (this.toggle = true), 5);
  }

  toggleValve() {
    if (!this.valveOpen && this.tankOne && this.tankTwo) {
      this.valveOpen = true;
      const bombturf = this.getTurf();
      const attachment = this.attachedDevice ? this.attachedDevice.name : "";
      const attachmentMessage = attachment ? ` with ${attachment} attached by ${this.attacher ? keyName(this.attacher) : "Unknown"}` : "";
      const lastTouched = fingerprintsLast(this);
      const bomber = lastTouched ? ([...world.players].find((p) => p.userkey === lastTouched)?.mob ?? null) : null;
      const bomberMessage = bomber ? ` - Last touched by: ${keyName(bomber)}` : "";
      const bombMessage = `Bomb valve opened in ${areaCoord(bombturf)}${attachmentMessage}${bomberMessage}`;
      logBomber(bombMessage);
      messageAdmins(bombMessage);
      log(LogCategory.Game, bombMessage);
      this.mergeGases();
      for (let i = 1; i <= 6; i++) this.addTimer(() => this.updateIcon(), 20 + (i - 1) * 10);
    } else if (this.valveOpen && this.tankOne && this.tankTwo) {
      this.splitGases();
      this.valveOpen = false;
      this.updateIcon();
    }
  }

  /** merge_gases(): everything into tank two, which takes both tanks' volume */
  mergeGases(target: GasMixture | null = null, changeVolume = true) {
    const one = this.tankOne!, two = this.tankTwo!;
    let targetSelf = false;
    if (!target || target === one.air) target = two.air;
    if (target === two.air) targetSelf = true;
    if (changeVolume) {
      if (!targetSelf) target.volume += two.volume;
      target.volume += one.air.volume;
    }
    target.merge(one.air.removeRatio(1));
    if (!targetSelf) target.merge(two.air.removeRatio(1));
  }
  splitGases() {
    const one = this.tankOne, two = this.tankTwo;
    if (!this.valveOpen || !one || !two) return;
    const ratio1 = one.air.volume / two.air.volume;
    one.air.merge(two.air.removeRatio(ratio1));
    two.air.volume -= one.air.volume;
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (!this.tankOne && !this.tankTwo && !this.attachedDevice) return o;
    // Tank two is an underlay, shifted 13 pixels left
    if (this.tankTwo) o.push({ icon: this.icon, state: this.tankTwo.iconState, px: -13, layer: -1 });
    if (this.tankOne) o.push({ icon: this.icon, state: this.tankOne.iconState });
    if (this.attachedDevice) {
      o.push({ icon: this.icon, state: "device" });
      const sensor = this.attachedDevice as Assembly & { on?: boolean; visible?: boolean };
      if (this.attachedDevice.isType("/obj/item/assembly/infra") && sensor.on && sensor.visible) o.push({ icon: this.icon, state: "proxy_beam" });
    }
    return o;
  }
  override updateIconState() {
    this.iconState = !this.tankOne && !this.tankTwo && !this.attachedDevice ? "valve_1" : "valve";
  }
}

registerType("/obj/item/transfer_valve", TransferValve);
