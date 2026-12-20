// datums/components/chasm.dm: what /turf/open/chasm and its kinds drop into the turf below, or into oblivion
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import { Movable, MovementType } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { globalProc } from "../../engine/datum";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Living } from "../mobs/living";
import { getEdgeTargetTurf, pick, rand } from "../util";
import { escapeHtml as e } from "../../engine/atom";
import type { WormholeJaunter } from "../mining/gear";

/** Atoms currently falling into chasms, and how many times they have */
const fallingAtoms = new Map<Movable, number>();
const FORBIDDEN_TYPES = [
  "/obj/singularity", "/obj/docking_port", "/obj/structure/lattice", "/obj/structure/stone_tile", "/obj/item/projectile",
  "/obj/effect/projectile", "/obj/effect/portal", "/obj/effect/abstract", "/obj/effect/hotspot", "/obj/effect/landmark",
  "/obj/effect/temp_visual", "/obj/effect/light_emitter/tendril", "/obj/effect/collapse", "/obj/effect/particle_effect/ion_trails",
  "/obj/effect/dummy/phased_mob",
];
/** if anything of these is found in the chasm, we don't drop things */
const CHASM_SAFETIES = ["/obj/structure/lattice/catwalk", "/obj/structure/stone_tile"];
const ALLDIRS = [1, 2, 4, 8, 5, 6, 9, 10];
const sleep = (ms: number) => new Promise<void>((resolve) => globalProc.addTimer(resolve, ms));

/** /datum/component/chasm */
export class ChasmComponent {
  targetTurf: Turf | null;
  fallMessage = "GAH! Ah... where are you?";
  oblivionMessage = "You stumble and stare into the abyss before you. It stares back, and you fall into the enveloping dark.";
  destroyed = false;
  readonly parent: Turf;

  constructor(parent: Turf, target: Turf | null) {
    this.parent = parent;
    this.targetTurf = target;
    // process on create, in case stuff is still there
    SSobj.processing.add(this);
  }

  /** Entered(): COMSIG_MOVABLE_CROSSED and COMSIG_ATOM_ENTERED */
  entered(AM: Movable) {
    SSobj.processing.add(this);
    this.dropStuff(AM);
  }

  process(): unknown {
    if (this.parent.destroyed) {
      this.destroyed = true;
      return PROCESS_KILL;
    }
    if (!this.dropStuff()) return PROCESS_KILL;
    return undefined;
  }

  isSafe(): boolean {
    for (const S of this.parent.contents) {
      if (!CHASM_SAFETIES.some((t) => S.isType(t))) continue;
      if (S.isType("/obj/structure/stone_tile") && (S as Atom & { fallen?: boolean }).fallen) continue;
      return true;
    }
    return false;
  }

  dropStuff(AM?: Movable): boolean {
    let any = false;
    if (this.isSafe()) return false;
    const toCheck = AM ? [AM] : [...this.parent.contents];
    for (const thing of toCheck) {
      if (this.droppable(thing as Movable)) {
        any = true;
        void this.drop(thing as Movable);
      }
    }
    return any;
  }

  droppable(AM: Movable): boolean {
    // avoid an infinite loop, but allow falling a large distance
    if ((fallingAtoms.get(AM) ?? 0) > 30) return false;
    if (!(AM instanceof Living) && !AM.isType("/obj")) return false;
    if (FORBIDDEN_TYPES.some((t) => AM.isType(t)) || AM.throwing || AM.movementType & MovementType.Floating) return false;
    // Flies right over the chasm
    if (AM instanceof Mob) {
      const M = AM;
      if (M.buckledTo) {
        const buckledTo = M.buckledTo;
        if ((!(buckledTo instanceof Mob) || buckledTo.buckledTo !== M) && !this.droppable(buckledTo)) return false;
      }
      if (M.movementType & MovementType.Flying) return false;
      if (AM.isType("/mob/living/carbon/human")) {
        const J = (AM as Mob & { slots?: Record<string, Atom | null> }).slots?.belt;
        if (J?.isType("/obj/item/wormhole_jaunter")) {
          // To freak out any bystanders
          AM.visibleMessage(`<span class='boldwarning'>${e(AM.name)} falls into ${e(this.parent.name)}!</span>`);
          (J as WormholeJaunter).chasmReact(AM);
          return false;
        }
      }
    }
    return true;
  }

  async drop(AM: Movable) {
    // Make sure the item is still there after our sleep
    if (!AM || AM.destroyed) return;
    fallingAtoms.set(AM, (fallingAtoms.get(AM) ?? 0) + 1);
    const T = this.targetTurf;
    if (T) {
      // send to the turf below
      AM.visibleMessage(`<span class='boldwarning'>${e(AM.name)} falls into ${e(this.parent.name)}!</span>`, `<span class='userdanger'>${this.fallMessage}</span>`);
      T.visibleMessage(`<span class='boldwarning'>${e(AM.name)} falls from above!</span>`);
      AM.forceMove(T);
      if (AM instanceof Living) {
        AM.paralyze(10000);
        AM.adjustBruteLoss(30);
      }
      fallingAtoms.delete(AM);
      return;
    }
    // send to oblivion
    AM.visibleMessage(`<span class='boldwarning'>${e(AM.name)} falls into ${e(this.parent.name)}!</span>`, `<span class='userdanger'>${this.oblivionMessage}</span>`);
    if (AM instanceof Living) {
      AM.notransform = true;
      AM.stun(20000);
      AM.resting = true;
    }
    const oldcolor = AM.color;
    const oldalpha = AM.alpha;
    // animate(transform = matrix() - matrix(), alpha = 0, color = black, time = 10)
    world.fx({ kind: "animate", id: AM.id, offsets: [{ px: AM.pixelX, py: AM.pixelY, ms: 1000, alpha: 0 }] }, AM);
    for (let i = 0; i < 5; i++) {
      if (AM.destroyed) return;
      AM.pixelY--;
      await sleep(200);
    }
    if (AM.destroyed) return;
    if (AM.isType("/mob/living/silicon/robot")) (AM as Mob & { mmi: Atom | null }).mmi?.qdel();
    fallingAtoms.delete(AM);
    AM.qdel();
    // It's indestructible
    if (!AM.destroyed) {
      this.parent.visibleMessage(`<span class='boldwarning'>${e(this.parent.name)} spits out ${e(AM.name)}!</span>`);
      AM.alpha = oldalpha;
      AM.color = oldcolor;
      world.fx({ kind: "animate", id: AM.id, offsets: [] }, AM);
      AM.throwAt(getEdgeTargetTurf(this.parent, pick(ALLDIRS)), rand(1, 10), rand(1, 10));
    }
  }
}
