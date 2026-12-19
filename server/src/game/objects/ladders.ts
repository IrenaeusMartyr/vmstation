// ladders. Ported from objects/structures/ladders.dm. Plain ladders link to a ladder at the same spot on the level
// above or below (multi-z maps), sturdy (unbreakable) ones link by id + height, which is what the away missions use for their caves
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Structure } from "./structures";
import { INDESTRUCTIBLE } from "../../engine/obj";
import { capitalize, theName } from "../util";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { registerUI } from "../ui";

const sturdy = new Set<Ladder>();

export class Ladder extends Structure {
  override type = "/obj/structure/ladder";
  /** singularity_pull(): torn to pieces, unless it's indestructible */
  override singularityPull(_S: Atom, _currentSize: number) {
    if (!(this.resistanceFlags & INDESTRUCTIBLE)) {
      this.visibleMessage(`<span class='danger'>${escapeHtml(capitalize(theName(this.name)))} is torn to pieces by the gravitational pull!</span>`);
      this.qdel();
    }
  }
  up: Ladder | null = null;
  down: Ladder | null = null;
  mapId: string | null = null;
  height = 0;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/ladder/unbreakable")) sturdy.add(this);
  }
  lateInitialize() {
    this.link();
  }
  link() {
    if (this.isType("/obj/structure/ladder/unbreakable")) {
      if (this.mapId == null) return this.updateIcon();
      for (const l of sturdy) {
        if (l === this || l.destroyed || l.mapId !== this.mapId) continue;
        if (!this.down && l.height === this.height - 1) (this.down = l), (l.up = this), l.updateIcon();
        else if (!this.up && l.height === this.height + 1) (this.up = l), (l.down = this), l.updateIcon();
      }
    } else {
      // SSmapping.get_turf_below() and get_turf_above(): only levels linked by ZTRAIT_DOWN and ZTRAIT_UP
      const find = (T: Turf | null) => T?.contents.find((c): c is Ladder => c instanceof Ladder) ?? null;
      const here = this.getTurf();
      if (!this.down && (this.down = find(world.turfBelow(here)))) this.down.up = this;
      if (!this.up && (this.up = find(world.turfAbove(here)))) this.up.down = this;
      this.up?.updateIcon();
      this.down?.updateIcon();
    }
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `ladder${this.up ? 1 : 0}${this.down ? 1 : 0}`;
  }
  /** disconnect() */
  disconnect() {
    if (this.up?.down === this) (this.up.down = null), this.up.updateIcon();
    if (this.down?.up === this) (this.down.up = null), this.down.updateIcon();
    this.up = this.down = null;
  }
  override qdel() {
    sturdy.delete(this);
    this.disconnect();
    super.qdel();
  }
  /** An indestructible ladder isn't moved by the shuttle over it (see staysBehind()) */
  override beforeShuttleMove() {
    if (!(this.resistanceFlags & INDESTRUCTIBLE)) this.disconnect();
  }
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    if (!(this.resistanceFlags & INDESTRUCTIBLE)) this.link();
  }
  override exAct(severity: number) {
    if (!this.isType("/obj/structure/ladder/unbreakable")) super.exAct(severity);
  }
  travel(goingUp: boolean, user: Mob) {
    const to = goingUp ? this.up : this.down;
    if (!to || to.destroyed) return;
    const ghost = user instanceof Observer;
    if (!ghost) this.showFluffMessage(goingUp, user);
    const dragged = user.pulling;
    dragged?.forceMove(to.getTurf()!);
    user.forceMove(to.getTurf()!);
    // Bring your buddy along, ladders r a team sport
    if (dragged && user instanceof Living) user.startPulling(dragged, true);
  }
  /** show_fluff_message() */
  showFluffMessage(up: boolean, user: Mob) {
    user.visibleMessage(`${escapeHtml(user.name)} climbs ${up ? "up" : "down"} ${escapeHtml(this.name)}.`, `<span class='notice'>You climb ${up ? "up" : "down"} ${escapeHtml(this.name)}.</span>`, undefined, user);
  }
  use(user: Mob, _isGhost = false) {
    const ghost = user instanceof Observer;
    if (!ghost && !user.adjacent(this)) return true;
    if (this.up && this.down) {
      user.client?.openWindow({ id: `picker:ladder${this.id}`, kind: "picker", title: "Go up or down?", width: 240, height: 180, data: { ui: "ladder", action: "go", arg: "dir", extra: { l: this.id }, options: [{ id: "up", name: "Up" }, { id: "down", name: "Down" }] } });
    } else if (this.up || this.down) this.travel(!!this.up, user);
    else user.toChat(`<span class='warning'>${escapeHtml(this.name)} doesn't seem to lead anywhere!</span>`);
    return true;
  }
  override attackHand(user: Mob) {
    return this.use(user);
  }
  override attackBy(_item: Item, user: Mob) {
    return this.use(user);
  }
  override attackGhost(user: Mob) {
    return this.use(user, true);
  }
}
registerUI("ladder", (p, _action, params) => {
  const l = world.get(Number(params.l));
  const m = p.mob;
  if (!(l instanceof Ladder) || !m || (!(m instanceof Observer) && !m.adjacent(l))) return; // Nice try
  l.travel(params.dir === "up", m);
});

registerType("/obj/structure/ladder", Ladder);
