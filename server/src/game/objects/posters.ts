// Posters. Ported from game/objects/effects/contraband.dm: random posters pick a design when they appear, posters
// can be ripped off the wall (leaving a ruined one) or carefully taken down with wirecutters, and a rolled-up poster
// can be put up on any wall that isn't too cluttered
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { Sign } from "./structures";
import { pick } from "../util";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const PLACE_SPEED = 37;
type PosterVars = { name?: string; desc?: string; iconState?: string; posterItemName?: string; posterItemDesc?: string; posterItemIconState?: string; ruined?: boolean; neverRandom?: boolean };

export class PosterSign extends Sign {
  override type = "/obj/structure/sign/poster";
  originalName = "";
  ruined = false;
  neverRandom = false;
  posterItemName = "hypothetical poster";
  posterItemDesc = "This hypothetical poster item should not exist, let's be honest here.";
  posterItemIconState = "rolled_poster";
  override initialize() {
    super.initialize();
    const base = pathOf(resolvedVars(this.type).randomBasetype);
    if (base) this.randomise(base);
    if (!this.ruined && !this.originalName) {
      // Can't use the type's name because of random posters
      this.originalName = this.name;
      this.name = `poster - ${this.name}`;
      this.desc = `A large piece of space-resistant printed paper. ${this.desc ?? ""}`;
    }
  }
  /** randomise(): one of the real designs under that base */
  randomise(base: string) {
    const options = subtypesOf(base).filter((p) => {
      const v = resolvedVars(p) as PosterVars;
      return !!v.iconState && !v.neverRandom;
    });
    if (!options.length) return;
    const v = resolvedVars(pick(options)) as PosterVars;
    this.name = v.name ?? this.name;
    this.desc = v.desc ?? this.desc;
    this.iconState = v.iconState ?? this.iconState;
    this.posterItemName = v.posterItemName ?? this.posterItemName;
    this.posterItemDesc = v.posterItemDesc ?? this.posterItemDesc;
    this.posterItemIconState = v.posterItemIconState ?? this.posterItemIconState;
    this.ruined = !!v.ruined;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wirecutter")) {
      item.playSound("sound/items/wirecutter.ogg", 100, true);
      if (this.ruined) {
        user.toChat("<span class='notice'>You remove the remnants of the poster.</span>");
        this.qdel();
      } else {
        user.toChat("<span class='notice'>You carefully remove the poster from the wall.</span>");
        this.rollAndDrop(user.getTurf());
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.ruined) return false;
    this.visibleMessage(`${e(user.name)} rips ${e(this.name)} in a single, decisive motion!`);
    this.playSound("sound/items/poster_ripped.ogg", 100, true);
    const r = world.spawn<PosterSign>("/obj/structure/sign/poster/ripped", this.loc);
    r.pixelX = this.pixelX;
    r.pixelY = this.pixelY;
    world.events.emit("touched", r, user, null);
    this.qdel();
    return true;
  }
  /** roll_and_drop(): back into a rolled-up poster */
  rollAndDrop(at: Atom | null) {
    this.pixelX = this.pixelY = 0;
    const p = world.spawn<PosterItem>("/obj/item/poster", null);
    p.hold(this);
    p.forceMove(at);
    return p;
  }
}

/** The rolled-up poster */
export class PosterItem extends Item {
  override type = "/obj/item/poster";
  structure: PosterSign | null = null;
  override initialize() {
    super.initialize();
    const path = pathOf(resolvedVars(this.type).posterType);
    if (path && typeExists(path) && !this.structure) this.hold(world.spawn<PosterSign>(path, this));
  }
  hold(s: PosterSign) {
    this.structure = s;
    s.forceMove(this);
    this.name = `${s.posterItemName} - ${s.originalName}`;
    this.desc = s.posterItemDesc;
    this.iconState = s.posterItemIconState;
  }
  override qdel() {
    if (this.structure?.loc === this) this.structure.qdel();
    super.qdel();
  }
}

/** place_poster(): up it goes, if the wall isn't too cluttered and you stay put */
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof PosterItem) || !target.isType("/turf/closed/wall")) return;
  out.handled = true;
  const d = item.structure;
  if (!d) return user.toChat(`<span class='warning'>${e(item.name)} has no poster... inside it? Inform a coder!</span>`);
  let stuff = 0;
  for (const o of target.contents) {
    if (o instanceof PosterSign || ++stuff >= 3) return user.toChat("<span class='warning'>The wall is far too cluttered to place a poster!</span>");
  }
  user.toChat("<span class='notice'>You start placing the poster on the wall...</span>");
  const from = user.getTurf();
  item.structure = null;
  user.unequip(item, true);
  item.qdel();
  d.forceMove(target);
  world.fx({ kind: "flick", id: d.id, icon: d.icon, state: "poster_being_set", duration: PLACE_SPEED * 100 }, d);
  d.playSound("sound/items/poster_being_created.ogg", 100, true);
  void user.doAfter(PLACE_SPEED, target).then((ok) => {
    if (d.destroyed) return;
    if (ok && target.isType("/turf/closed/wall") && user.getTurf() === from) return user.toChat("<span class='notice'>You place the poster!</span>");
    user.toChat("<span class='notice'>The poster falls down!</span>");
    d.rollAndDrop(from);
  });
});

registerType("/obj/structure/sign/poster", PosterSign);
registerType("/obj/item/poster", PosterItem);
