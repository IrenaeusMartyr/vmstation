// The tank transfer valve: two tanks, one valve, one attached device. Open the valve and the gases mix.
// Hot plasma + cold oxygen = the toxins scientist's favourite maxcap. Ported from devices/transfer_valve.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Tank } from "../items/tanks";
import { Assembly, AssemblyHolder, type PulseTarget } from "../items/assembly";
import { SSobj } from "../../controllers/subsystems";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { messageAdmins } from "../announce";

export class TransferValve extends Item implements PulseTarget {
  override type = "/obj/item/transfer_valve";
  tankOne: Tank | null = null;
  tankTwo: Tank | null = null;
  device: Item | null = null;
  attacher: string | null = null;
  valveOpen = false;

  override attackBy(item: Item, user: Mob) {
    if (item instanceof Tank) {
      if (this.tankOne && this.tankTwo) return user.toChat("<span class='warning'>There are already two tanks attached, remove one first!</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      if (!this.tankOne) this.tankOne = item;
      else this.tankTwo = item;
      user.toChat(`<span class='notice'>You attach the tank to the transfer valve.</span>`);
      this.updateIcon();
      return true;
    }
    if (item instanceof Assembly || item instanceof AssemblyHolder) {
      if (item instanceof Assembly && item.secured) return user.toChat("<span class='notice'>The device is secured.</span>"), true;
      if (this.device) return user.toChat("<span class='warning'>There is already a device attached to the valve, remove it first!</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.device = item;
      if (item instanceof Assembly) item.secured = true;
      this.attacher = user.ckey ?? null;
      log(LogCategory.Attack, `${user.ckey} attached ${item.name} to a transfer valve at ${this.x},${this.y},${this.z}`);
      user.toChat(`<span class='notice'>You attach ${escapeHtml(item.name)} to the valve controls and secure it.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackSelf(user: Mob) {
    const opts = [{ id: "valve", name: `Valve: ${this.valveOpen ? "Open" : "Closed"} (toggle)` }];
    if (this.tankOne) opts.push({ id: "one", name: `Remove ${this.tankOne.name}` });
    if (this.tankTwo) opts.push({ id: "two", name: `Remove ${this.tankTwo.name}` });
    if (this.device) opts.push({ id: "device", name: `Remove ${this.device.name}` });
    user.client?.openWindow({ id: `picker:ttv${this.id}`, kind: "picker", title: "Tank Transfer Valve", width: 300, height: 220, data: { ui: "ttv", action: "do", arg: "what", extra: { v: this.id }, options: opts } });
  }

  take(which: "one" | "two" | "device", user: Mob) {
    const it = which === "one" ? this.tankOne : which === "two" ? this.tankTwo : this.device;
    if (!it) return;
    if (which !== "device" && this.valveOpen) this.splitGases();
    if (which === "one") this.tankOne = null;
    else if (which === "two") this.tankTwo = null;
    else this.device = null;
    it.forceMove(this.getTurf());
    user.putInHand(it, user.activeHand);
    this.valveOpen = false;
    this.updateIcon();
  }

  assemblyPulsed() {
    this.toggleValve(null);
  }

  toggleValve(user: Mob | null) {
    if (!this.tankOne || !this.tankTwo) return;
    if (!this.valveOpen) {
      this.valveOpen = true;
      const t = this.getTurf();
      log(LogCategory.Attack, `bomb valve opened at ${t?.x},${t?.y},${t?.z}${this.device ? ` with ${this.device.name} attached by ${this.attacher}` : ""}${user ? ` by ${user.ckey}` : ""}`);
      messageAdmins(`Bomb valve opened at ${t?.x},${t?.y},${t?.z}${this.attacher ? ` (device attached by ${this.attacher})` : ""}`);
      this.mergeGases();
    } else {
      this.splitGases();
      this.valveOpen = false;
    }
    this.updateIcon();
  }

  /** Everything goes into tank two, which gets both tanks' volume. Then it cooks */
  mergeGases() {
    const a = this.tankOne!, b = this.tankTwo!;
    b.air.volume += a.air.volume;
    b.air.merge(a.air.removeRatio(1));
    SSobj.processing.add(b);
  }
  splitGases() {
    const a = this.tankOne, b = this.tankTwo;
    if (!a || !b || b.destroyed) return;
    const ratio = a.air.volume / b.air.volume;
    a.air.merge(b.air.removeRatio(ratio));
    b.air.volume -= a.air.volume;
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.tankOne) o.push({ icon: this.icon, state: this.tankOne.iconState });
    if (this.tankTwo) o.push({ icon: this.icon, state: this.tankTwo.iconState, px: 0 }); // The original flipped it, close enough
    return o;
  }
  override updateIconState() {
    this.iconState = this.device ? "valve_1" : "valve";
  }
  override qdel() {
    this.tankOne = this.tankTwo = this.device = null;
    super.qdel();
  }
}

registerUI("ttv", (p, _a, params) => {
  const v = world.get(Number(params.v));
  const m = p.mob;
  if (!(v instanceof TransferValve) || !m || m.incapacitated() || !(m.adjacent(v) || v.loc === m)) return;
  const w = String(params.what);
  if (w === "valve") v.toggleValve(m);
  else if (w === "one" || w === "two" || w === "device") v.take(w, m);
});

registerType("/obj/item/transfer_valve", TransferValve);
