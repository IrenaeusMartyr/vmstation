// multitool.dm: the multitool and its machine buffer, which links telecomms machines, quantum pads and recyclers
import { Item } from "../../engine/item";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";

export class Multitool extends Item {
  override type = "/obj/item/multitool";
  /** simple machine buffer for device linkage */
  buffer: Atom | null = null;
  mode = 0;

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Its buffer ${this.buffer ? `contains ${escapeHtml(this.buffer.name)}.` : "is empty."}</span>`);
    return l;
  }
}

registerType("/obj/item/multitool", Multitool);
