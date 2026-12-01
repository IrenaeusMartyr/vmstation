// Holographic sign projectors, ported from game/objects/items/holosign_creator.dm and structures/holosign.dm:
// click a floor to project the projector's sign there (some take a few seconds), click the sign to switch it off,
// use the projector in hand to clear them all. Barriers block the way except to people walking
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Structure } from "../objects/structures";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** is_blocked_turf(T, exclude_mobs = TRUE) */
function blocked(t: Turf) {
  return t.density || t.contents.some((c) => c.density && !(c instanceof Mob));
}

export class Holosign extends Structure {
  override type = "/obj/structure/holosign";
  projector: HolosignCreator | null = null;
  /** Barriers: walking people can pass */
  allowWalk = 0;
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    if (this.allowWalk && mover instanceof Mob && mover.moveIntent === "walk") return true;
    return super.canPass(mover, target, from);
  }
  override destroy() {
    this.projector?.signs.delete(this);
    this.projector = null;
    super.destroy();
  }
}

export class HolosignCreator extends Item {
  override type = "/obj/item/holosign_creator";
  maxSigns = 10;
  /** Deciseconds to project one */
  creationTime = 0;
  holosignType: unknown = "/obj/structure/holosign/wetsign";
  holocreatorBusy = false;
  signs = new Set<Holosign>();

  signPath() {
    return pathOf(this.holosignType) ?? "/obj/structure/holosign/wetsign";
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const t = target.getTurf();
    if (!t) return;
    const existing = t.contents.find((c) => c instanceof Holosign && c.isType(this.signPath()));
    if (existing) {
      user.toChat(`<span class='notice'>You use ${e(this.name)} to deactivate ${e(existing.name)}.</span>`);
      existing.qdel();
      return;
    }
    if (blocked(t)) {
      user.toChat(`<span class='notice'>${e(this.name)} can't place a hologram there.</span>`);
      return;
    }
    this.requestSign(t, user);
  }

  /** Projectors that need something from the user first (the royal scepter's mandate) override this */
  requestSign(t: Turf, user: Mob) {
    void this.place(t, user);
  }

  /** Project a sign onto `t`. Returns it, or null if that didn't happen */
  async place(t: Turf, user: Mob): Promise<Holosign | null> {
    if (this.holocreatorBusy) {
      user.toChat(`<span class='notice'>${e(this.name)} is busy creating a hologram.</span>`);
      return null;
    }
    if (this.signs.size >= this.maxSigns) {
      user.toChat(`<span class='notice'>${e(this.name)} is projecting at max capacity!</span>`);
      return null;
    }
    this.playSound("sound/machines/click.ogg", 20, true);
    if (this.creationTime) {
      this.holocreatorBusy = true;
      const ok = await user.doAfter(this.creationTime, t);
      this.holocreatorBusy = false;
      // Don't let anything dense sneak onto the tile during the wait
      if (!ok || this.signs.size >= this.maxSigns || blocked(t)) return null;
    }
    const path = this.signPath();
    if (!typeExists(path)) return null;
    const sign = world.spawn<Holosign>(path, t);
    sign.projector = this;
    this.signs.add(sign);
    user.toChat(`<span class='notice'>You create ${e(sign.name)} with ${e(this.name)}.</span>`);
    return sign;
  }

  // Projectors don't bludgeon people
  override attack() {}

  override attackSelf(user: Mob) {
    if (!this.signs.size) return;
    for (const s of [...this.signs]) s.qdel();
    user.toChat("<span class='notice'>You clear all active holograms.</span>");
  }

  override destroy() {
    for (const s of [...this.signs]) s.qdel();
    super.destroy();
  }
}

registerType("/obj/item/holosign_creator", HolosignCreator);
registerType("/obj/structure/holosign", Holosign);
