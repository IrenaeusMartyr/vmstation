// Easels and canvases. In 2019 canvases deleted themselves on spawn because drawing on them
// crashed half the server and nobody knew why. We know why (byond icon ops), so here they work
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Structure } from "./structures";

const BLANK = "#ffffff";

export class Canvas extends Item implements UIHost {
  override type = "/obj/item/canvas";
  pixels: string[] = [];
  uiKind = "canvas";
  get size(): [number, number] {
    const m = /^(\d+)x(\d+)$/.exec(this.iconState ?? "") ?? /^(\d+)x(\d+)$/.exec(String(initial(this.type, "iconState") ?? ""));
    return m ? [Number(m[1]), Number(m[2])] : [11, 11];
  }
  get uiSize(): [number, number] {
    const [w, hgt] = this.size;
    return [Math.max(260, w * 14 + 40), hgt * 14 + 120];
  }
  ensure() {
    const [w, hgt] = this.size;
    if (this.pixels.length !== w * hgt) this.pixels = new Array(w * hgt).fill(BLANK);
  }
  /** What the user's active hand would do to a pixel: a colour, BLANK to scrub, or null */
  brush(user: Mob): string | null {
    const i = user.getActiveHeld();
    if (!i) return null;
    if (i.isType("/obj/item/toy/crayon")) return i.color ?? initial<string>(i.type, "paintColor") ?? "#ff0000";
    if (i.isType("/obj/item/soap") || i.isType("/obj/item/reagent_containers/glass/rag")) return BLANK;
    return null;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.brush(user) !== null) return openUI(user, this), true;
    return super.attackBy(item, user);
  }
  // It's basically a giant etch-a-sketch
  override attackSelf(user: Mob) {
    this.pixels = [];
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} cleans the canvas.</span>`, "<span class='notice'>You clean the canvas.</span>");
    updateUIs(this);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isHolding(this)) openUI(user, this);
    return l;
  }
  uiData(user: Mob) {
    this.ensure();
    const [w, hgt] = this.size;
    return { w, h: hgt, pixels: this.pixels, brush: this.brush(user) };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "paint") return false;
    const color = this.brush(user);
    const [w, hgt] = this.size;
    const x = Number(params.x), y = Number(params.y);
    if (color === null || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= w || y >= hgt) return false;
    this.ensure();
    this.pixels[y * w + x] = /^#[0-9a-f]{6}$/i.test(color) ? color : BLANK;
    return true;
  }
}

export class Easel extends Structure {
  override type = "/obj/structure/easel";
  painting: Canvas | null = null;
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Canvas) {
      user.unequip(item, true);
      item.forceMove(this.getTurf());
      this.painting = item;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} puts ${escapeHtml(item.name)} on ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You place ${escapeHtml(item.name)} on ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  // Stick to the easel like glue
  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    const p = this.painting;
    if (p && !p.destroyed && old && p.loc === old.getTurf()) p.forceMove(this.getTurf());
    else this.painting = null;
  }
}

registerType("/obj/item/canvas", Canvas);
registerType("/obj/structure/easel", Easel);
