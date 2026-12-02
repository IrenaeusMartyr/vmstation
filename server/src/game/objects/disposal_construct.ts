// The loose disposal pipe segment (modules/recycling/disposal/construction.dm), built by the RPD and the disposal
// pipe dispenser. Wrench it down over the plating, then weld it into a real pipe. It is replaced by the full
// re-port of the disposals system.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";

/** disposal segments from the RPD: wrench + weld to finish (original disposalconstruct) */
export class DisposalConstruct extends Item {
  override type = "/obj/structure/disposalconstruct";
  pipeType = "/obj/structure/disposalpipe/segment";
  anchoredDown = false;
  override attackSelf(user: Mob) {
    this.dir = [1, 4, 2, 8, 5, 6, 10, 9][([1, 4, 2, 8, 5, 6, 10, 9].indexOf(this.dir) + 1) % 8];
    user.toChat(`<span class='notice'>You rotate ${escapeHtml(this.name)}.</span>`);
  }
  async wrenchAct(user: Mob, tool: Item) {
    if (!this.loc?.isTurf()) return false;
    if (!(await tool.useTool(this, user, 5, 50))) return true;
    this.anchoredDown = !this.anchoredDown;
    this.anchored = this.anchoredDown;
    user.toChat(`<span class='notice'>You ${this.anchoredDown ? "attach" : "detach"} ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  async welderAct(user: Mob, tool: Item) {
    if (!this.anchoredDown) return user.toChat("<span class='warning'>You need to attach it to the plating first!</span>"), true;
    if (!(await tool.useTool(this, user, 8, 50))) return true;
    const t = this.getTurf();
    if (!t) return true;
    const p = world.spawn(this.pipeType, t, { dir: this.dir });
    p.dir = this.dir;
    (p as Atom & { computeDirs?: () => void }).computeDirs?.();
    (p as Atom & { lateInitialize?: () => void }).lateInitialize?.();
    for (const c of t.contents) if (c !== p) (c as Atom & { lateInitialize?: () => void }).lateInitialize?.();
    user.toChat(`<span class='notice'>You weld ${escapeHtml(this.name)} in place.</span>`);
    this.qdel();
    return true;
  }
}

registerType("/obj/structure/disposalconstruct", DisposalConstruct);
