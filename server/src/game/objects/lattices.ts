// Lattices and catwalks (game/objects/structures/lattice.dm). The cog ones are in antag/clock_furniture.ts
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { INDESTRUCTIBLE, NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { STAGE_FOUR } from "../../engine/singularity_stage";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { newStack } from "../items/items";
import type { Rcd } from "../items/rcd";
import { Cable } from "../power/power";
import { RcdMode, type RcdVals } from "../rcd_defines";
import { Structure } from "./structures";

export class Lattice extends Structure {
  override type = "/obj/structure/lattice";
  override density = false;
  numberOfRods = 1;

  override examine(user: Mob) {
    return [...super.examine(user), this.deconstructionHints()];
  }
  /** deconstruction_hints() */
  protected deconstructionHints() {
    return "<span class='notice'>The rods look like they could be <b>cut</b>. There's space for more <i>rods</i> or a <i>tile</i>.</span>";
  }
  /** One to a tile: the newest takes over from the rest */
  override initialize() {
    super.initialize();
    for (const L of this.loc?.contents ?? []) if (L !== this && L instanceof Lattice) L.addTimer(() => L.qdel(), 0);
  }
  /** blob_act(): the blob grows over lattices */
  override blobAct() {
    return undefined;
  }
  ratvarAct(_awakened: boolean) {
    world.spawn("/obj/structure/lattice/clockwork", this.loc);
  }

  /** Anything but wirecutters goes to the turf: plating, catwalks, cables on a catwalk */
  override attackBy(C: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.resistanceFlags & INDESTRUCTIBLE) return false;
    if (C.toolBehaviour === "wirecutter") {
      user.toChat(`<span class='notice'>Slicing ${e(this.name)} joints ...</span>`);
      this.deconstruct();
      return false;
    }
    return this.getTurf()?.attackBy(C, user, params) ?? false;
  }
  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) newStack("/obj/item/stack/rods", this.getTurf(), this.numberOfRods);
    this.qdel();
  }
  /** singularity_pull(): torn apart from STAGE_FOUR, never pulled */
  override singularityPull(_S: Atom, currentSize: number) {
    if (currentSize >= STAGE_FOUR) this.deconstruct();
  }

  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    return rcd.mode === RcdMode.FloorWall && { mode: RcdMode.FloorWall, delay: 0, cost: 2 };
  }
  /** rcd_act(): the floor message comes whether or not the lattice is over space */
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RcdMode.FloorWall) return false;
    user.toChat("<span class='notice'>You build a floor.</span>");
    const T = this.loc;
    if (!T?.isType("/turf/open/space")) return false;
    (T as Turf).placeOnTop("/turf/open/floor/plating");
    this.qdel();
    return true;
  }
}

export class Catwalk extends Lattice {
  override type = "/obj/structure/lattice/catwalk";

  protected override deconstructionHints() {
    return "<span class='notice'>The supporting rods look like they could be <b>cut</b>.</span>";
  }
  override ratvarAct(_awakened: boolean) {
    world.spawn("/obj/structure/lattice/catwalk/clockwork", this.loc);
  }
  /** The cables laid on it go with it */
  private cutCables() {
    for (const C of [...(this.loc?.contents ?? [])]) if (C instanceof Cable) C.deconstruct();
  }
  override step(dir: number, ignoreAnchored = false) {
    this.cutCables();
    return super.step(dir, ignoreAnchored);
  }
  override deconstruct(disassembled = true) {
    this.cutCables();
    super.deconstruct(disassembled);
  }
}

registerType("/obj/structure/lattice", Lattice);
registerType("/obj/structure/lattice/catwalk", Catwalk);
