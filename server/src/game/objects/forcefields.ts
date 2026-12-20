// Forcefields (objects/effects/forcefields.dm): walls of magic, mime or gel. They go away by themselves after
// timeleft, and hold whatever the subtype says. The cult's and the mime's are all type data. The arena shuttle's
// portals are here as well (modules/admin/fun_balloon.dm).
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Effect } from "../effects/effects";
import { landmarks } from "../jobs";
import { Living } from "../mobs/living";
import { pick } from "../util";
import type { Bloodbath } from "./mines";

export class Forcefield extends Effect {
  override type = "/obj/effect/forcefield";
  override density = true;
  /** Milliseconds it lasts; 0 for a permanent one */
  timeleft = 30000;

  override initialize() {
    super.initialize();
    if (this.timeleft) this.addTimer(() => this.qdel(), this.timeleft);
  }
  override singularityPull() {}
}

const landmarkTurf = (type: string) => {
  const spots = landmarks(type).flatMap((L) => L.getTurf() ?? []);
  return spots.length ? pick(spots) : null;
};

/** The way out of the arena, for whoever drags a severed head to it */
export class ArenaExit extends Forcefield {
  override type = "/obj/effect/forcefield/arena_shuttle";
  override timeleft = 0;

  override bumpedBy(AM: Movable) {
    if (!(AM instanceof Living)) return;
    const offering = AM.pulling as (Atom & { qdel(): void }) | null;
    if (!offering?.isType("/obj/item/bodypart/head")) {
      AM.toChat("You are not yet worthy of passing. Drag a severed head to the barrier to be allowed entry to the hall of champions.");
      return;
    }
    AM.toChat("Your offering is accepted. You may pass.");
    offering.qdel();
    const hall = landmarkTurf("/obj/effect/landmark/shuttle_arena_safe");
    if (hall) AM.forceMove(hall);
    AM.hallucination = 0;
    AM.toChat("<span class='reallybig redtext'>The battle is won. Your bloodlust subsides.</span>");
    for (const I of [...AM.contents]) if (I.isType("/obj/item/twohanded/required/chainsaw/doomslayer")) (I as Item).qdel();
  }
}

/** The way in, which hands everyone the Red Orb's chainsaw and its delusions */
export class ArenaEntrance extends Forcefield {
  override type = "/obj/effect/forcefield/arena_shuttle_entrance";
  override timeleft = 0;

  override bumpedBy(AM: Movable) {
    if (!(AM instanceof Living)) return;
    const arena = landmarkTurf("/obj/effect/landmark/shuttle_arena_entrance");
    if (!arena) return;
    AM.forceMove(arena);
    AM.toChat("<span class='reallybig redtext'>You're trapped in a deadly arena! To escape, you'll need to drag a severed head to the escape portals.</span>");
    void world.spawn<Bloodbath>("/obj/effect/mine/pickup/bloodbath", AM).mineEffect(AM);
  }
}

registerType("/obj/effect/forcefield", Forcefield);
registerType("/obj/effect/forcefield/arena_shuttle", ArenaExit);
registerType("/obj/effect/forcefield/arena_shuttle_entrance", ArenaEntrance);
