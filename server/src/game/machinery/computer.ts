// /obj/machinery/computer - the consoles. Frame + keyboard + glowy screen overlays like the original
import type { Overlay } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { deconstructComputer } from "./construction";
import { registerType } from "../../engine/registry";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { prob, rand } from "../util";
import { initial } from "../../engine/typetree";

export class Computer extends Machinery {
  override type = "/obj/machinery/computer";
  iconKeyboard = "generic_key";
  iconScreen = "generic";
  brightnessOn = 1;
  /** time_to_screwdrive: how long disconnecting the monitor takes */
  timeToScrewdrive = 2000;
  /** Ratvar's kind */
  clockwork = false;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  ratvarAct() {
    if (this.clockwork) return;
    this.clockwork = true;
    this.iconScreen = `ratvar${rand(1, 4)}`;
    this.iconKeyboard = `ratvar_key${rand(1, 6)}`;
    this.iconState = `ratvarcomputer${rand(1, 4)}`;
    this.updateIcon();
  }
  /** narsie_act(): what Ratvar changed goes back to how it was */
  narsieAct() {
    if (!this.clockwork || initial(this.type, "clockwork")) return;
    this.clockwork = false;
    this.iconScreen = initial<string>(this.type, "iconScreen") ?? "";
    this.iconKeyboard = initial<string>(this.type, "iconKeyboard") ?? "";
    this.iconState = initial<string>(this.type, "iconState") ?? "";
    this.updateIcon();
  }
  override powerChange() {
    super.powerChange();
    this.lightRange = this.stat & NOPOWER ? 0 : this.brightnessOn;
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.stat & NOPOWER) {
      o.push({ icon: this.icon, state: `${this.iconKeyboard}_off`, layer: 0.1 });
      return o;
    }
    o.push({ icon: this.icon, state: this.iconKeyboard, layer: 0.1 });
    o.push(...this.screenOverlays());
    return o;
  }
  /** The screen as part of the computer, under whatever lies on it, and again over the lighting at half strength, so it
   *  can be seen in the dark */
  protected screenOverlays(): Overlay[] {
    const state = this.stat & BROKEN ? `${this.iconState}_broken` : this.iconScreen;
    return [{ icon: this.icon, state, layer: 0.2 }, { icon: this.icon, state, layer: 0.2, plane: 16, alpha: 128 }];
  }
  /** Screwdriver: disconnect the monitor, leaving the frame */
  override async screwdriverAct(user: Mob, tool: Item) {
    if (!this.circuit || this.flags1 & NODECONSTRUCT_1) return true;
    user.toChat(`<span class='notice'>You start to disconnect the monitor...</span>`);
    if (!(await tool.useTool(this, user, this.timeToScrewdrive, 50)) || this.destroyed) return true;
    this.deconstruct(true, user);
    return true;
  }
  override deconstruct(_disassembled = true, user: Mob | null = null) {
    deconstructComputer(this, user);
  }
  /** obj_break(): the screen goes; no circuit, no breaking */
  override objBreak() {
    if (!this.circuit || this.flags1 & NODECONSTRUCT_1 || this.stat & BROKEN) return;
    this.playSound("sound/effects/glassbr3.ogg", 100, true);
    super.objBreak();
    this.lightRange = 0;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (prob(severity === 1 ? 50 : 10)) this.objBreak();
  }
}

registerType("/obj/machinery/computer", Computer);
