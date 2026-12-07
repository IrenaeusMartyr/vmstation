// Cameras and photos. Ported from modules/photography. Snap a 3x3 of whatever's in view, the photo remembers
// what everything looked like (we keep the appearances, the client paints them, no server-side image juggling)
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

export interface PictureAtom {
  x: number;
  y: number;
  icon: string;
  state: string;
  dir: number;
  color?: string;
  alpha?: number;
  px?: number;
  py?: number;
  layer: number;
  overlays?: { icon: string; state: string; color?: string; dir?: number }[];
}
export interface Picture {
  w: number;
  h: number;
  atoms: PictureAtom[];
  desc: string;
  name: string;
  caption: string;
  mobs: string[];
  /** mobs_seen and dead_seen: the ids of the mobs in frame, and of those dead */
  mobsSeen?: number[];
  deadSeen?: number[];
  /** The station blueprints were in frame (they count for the blueprints theft objective) */
  hasBlueprints: boolean;
}

/** Original captureimage(): everything visible in a (2n+1) square around the target */
export function capture(user: Mob, target: Atom, size = 1, from: Atom = user): Picture | null {
  const c = target.getTurf();
  const eye = from.getTurf();
  if (!c || !eye) return null;
  const atoms: PictureAtom[] = [];
  const mobs: string[] = [];
  const dead: string[] = [];
  const mobsSeen: number[] = [];
  const deadSeen: number[] = [];
  let blueprints = false;
  for (let dy = -size; dy <= size; dy++) for (let dx = -size; dx <= size; dx++) {
    const t = world.turfAt(c.x + dx, c.y + dy, c.z);
    if (!t || !world.lineOfSight(eye, t)) continue;
    if (t.contents.some((a) => a.isType("/obj/item/areaeditor/blueprints"))) blueprints = true;
    for (const a of [t, ...t.contents]) {
      if (a.invisibility > 0 || !a.icon) continue;
      const ap = a.appearance() as unknown as { icon: string; state: string; dir?: number; color?: string; alpha?: number; px?: number; py?: number; layer?: number; plane?: number; overlays?: { icon: string; state: string; color?: string; dir?: number }[] };
      atoms.push({ x: dx + size, y: dy + size, icon: ap.icon, state: ap.state ?? "", dir: ap.dir ?? 2, color: ap.color, alpha: ap.alpha, px: ap.px, py: ap.py, layer: (ap.plane ?? 0) * 100 + (ap.layer ?? 2) + (a.isTurf() ? 0 : 0.5), overlays: (ap.overlays ?? []).filter((o) => o.icon).map((o) => ({ icon: o.icon, state: o.state, color: o.color, dir: o.dir })) });
      if ((a as Atom & { isMob?: () => boolean }).isMob?.() && !a.isType("/mob/dead") && !a.isType("/mob/camera")) {
        mobs.push(a.name);
        mobsSeen.push(a.id);
        if ((a as Mob).stat === Stat.Dead) {
          dead.push(a.name);
          deadSeen.push(a.id);
        }
      }
    }
  }
  const n = size * 2 + 1;
  let desc = `This is a photo of an area of ${n} meters by ${n} meters.`;
  if (mobs.length) desc += ` You can see ${mobs.map(escapeHtml).join(", ")} in the photo.`;
  if (dead.length) desc += ` ${dead.map(escapeHtml).join(", ")} ${dead.length === 1 ? "looks" : "look"} dead.`;
  return { w: n, h: n, atoms: atoms.sort((a, b) => a.layer - b.layer), desc, name: "photo", caption: "", mobs, mobsSeen, deadSeen, hasBlueprints: blueprints };
}

export class Camera extends Item {
  override type = "/obj/item/camera";
  on = true;
  picturesLeft = 10;
  picturesMax = 10;
  /** Original picture_size_x - 1: 1 = 3x3 */
  size = 1;
  cooldownMs = 6400;
  flashEnabled = true;
  override attackSelf(user: Mob) {
    this.size = this.size >= 3 ? 0 : this.size + 1;
    user.toChat(`<span class='notice'>You set the zoom to ${this.size * 2 + 1}x${this.size * 2 + 1}.</span>`);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/camera_film")) {
      if (this.picturesLeft) return user.toChat("<span class='notice'>[It still has film in it!]</span>"), true;
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      if (user.isHolding(item)) user.unequip(item, true);
      item.qdel();
      this.picturesLeft = this.picturesMax;
      return true;
    }
    return super.attackBy(item, user);
  }
  override afterAttack(target: Atom, user: Mob) {
    if (!this.on || !this.picturesLeft) {
      if (!this.picturesLeft) user.toChat("<span class='warning'>The camera is out of film!</span>");
      return;
    }
    const t = target.getTurf();
    const eye = user.getTurf();
    if (!t || !eye || t.z !== eye.z || Math.max(Math.abs(t.x - eye.x), Math.abs(t.y - eye.y)) > 7 || !world.lineOfSight(eye, t)) return;
    this.on = false;
    this.iconState = String(this.iconState).replace(/(_off)?$/, "_off");
    setTimeout(() => {
      this.on = true;
      this.iconState = String(this.iconState).replace(/_off$/, "");
    }, (user as { traits?: Set<string> }).traits?.has("photographer") ? this.cooldownMs * 0.5 : this.cooldownMs);
    if (this.flashEnabled) {
      // The flash! a quick burst of light where you aimed
      const prev = t.lightRange;
      t.lightRange = 8;
      t.lightColor = "#ffffff";
      setTimeout(() => (t.lightRange = prev), 300);
    }
    this.playSound(Math.random() < 0.5 ? "sound/items/polaroid1.ogg" : "sound/items/polaroid2.ogg", 75, true);
    const pic = capture(user, target, this.size);
    if (!pic) return;
    const photo = world.spawn<Photo>("/obj/item/photo", user.getTurf());
    photo.setPicture(pic);
    user.putInHands(photo);
    this.picturesLeft--;
    user.toChat(`<span class='notice'>${this.picturesLeft} photos left.</span>`);
    log(LogCategory.Game, `${user.ckey} took a photo at ${t.x},${t.y},${t.z}${pic.mobs.length ? ` (${pic.mobs.join(", ")})` : ""}`);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`It has ${this.picturesLeft} photos left.`);
    return l;
  }
}

export class Photo extends Item {
  override type = "/obj/item/photo";
  picture: Picture | null = null;
  setPicture(p: Picture) {
    this.picture = p;
    this.desc = p.desc;
    this.name = p.name === "photo" ? "photo" : `photo - ${p.name}`;
  }
  override attackSelf(user: Mob) {
    this.show(user);
  }
  show(user: Mob) {
    if (!this.picture) return user.toChat("<span class='notice'>It's blank.</span>");
    const p = this.picture;
    user.client?.openWindow({ id: `photo${this.id}`, kind: "photo", title: this.name, width: Math.max(220, p.w * 64 + 30), height: p.h * 64 + 110, data: { picture: p } });
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.picture?.caption) l.push(`<span class='notice'>"${escapeHtml(this.picture.caption)}"</span>`);
    if (user.adjacent(this) || user.isHolding(this)) this.show(user);
    return l;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/pen") && this.picture) {
      user.client?.openWindow({ id: `photocap${this.id}`, kind: "textinput", title: "Caption", width: 320, height: 170, data: { ui: "photo", action: "caption", arg: "text", extra: { p: this.id }, prompt: "What would you like to write on the back?", maxLength: 128 } });
      return true;
    }
    return super.attackBy(item, user);
  }
}
registerUI("photo", (p, _a, params) => {
  const ph = world.get(Number(params.p));
  if (ph instanceof Photo && ph.picture && p.mob?.isHolding(ph)) ph.picture.caption = String(params.text ?? "").replace(/[<>]/g, "").slice(0, 128);
});

registerType("/obj/item/camera", Camera);
registerType("/obj/item/photo", Photo);
