// /obj/machinery/computer - the consoles. frame + keyboard + glowy screen overlays like the og
import type { Overlay } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { registerType } from "../../engine/registry";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { world } from "../../engine/world";

export class Computer extends Machinery {
  override type = "/obj/machinery/computer";
  iconKeyboard = "generic_key";
  iconScreen = "generic";
  brightnessOn = 1;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override powerChange() {
    super.powerChange();
    this.lightRange = this.stat & (NOPOWER | BROKEN) ? 0 : 2;
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.stat & NOPOWER) {
      o.push({ icon: this.icon, state: `${this.iconKeyboard}_off`, layer: 0.1 });
      return o;
    }
    o.push({ icon: this.icon, state: this.iconKeyboard, layer: 0.1 });
    o.push({ icon: this.icon, state: this.stat & BROKEN ? `${this.iconState}_broken` : this.iconScreen, layer: 0.2, plane: 16 });
    return o;
  }
  /** screwdriver: take it apart into a frame. the og did it over time_to_screwdrive */
  override async screwdriverAct(user: Mob, tool: Item) {
    if (!this.circuit) return false;
    user.toChat(`<span class='notice'>You start to disconnect the monitor...</span>`);
    if (!(await tool.useTool(this, user, 20, 50)) || this.destroyed) return true;
    const t = this.getTurf();
    if (t) {
      world.spawn("/obj/structure/frame/computer", t);
      world.spawn(this.circuit, t);
    }
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} disassembles ${escapeHtml(this.name)}.</span>`);
    this.qdel();
    return true;
  }
}

registerType("/obj/machinery/computer", Computer);
