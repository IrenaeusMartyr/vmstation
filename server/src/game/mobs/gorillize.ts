// gorillize() (modules/mob/transform_procs.dm): magillitis, or far too much radiation in a monkey
import { world } from "../../engine/world";
import { Intent } from "../../engine/mob";
import { FeedbackType, SSblackbox } from "../blackbox";
import type { Carbon } from "./human";
import type { Living } from "./living";

const INVISIBILITY_MAXIMUM = 100;

/** Everything they had falls to the floor, and they become an angry gorilla */
export function gorillize(C: Carbon): Living | null {
  const T = C.getTurf();
  if (C.notransform || !T) return null;
  C.notransform = true;
  C.paralyze(100);
  SSblackbox.recordFeedback(FeedbackType.Amount, "gorillas_created", 1);
  for (const W of [...C.getEquippedItems(true), ...C.held]) {
    if (!W) continue;
    // dropItemToGround(W, TRUE): even what won't come off
    C.unequip(W, true);
    W.forceMove(T);
  }
  C.invisibility = INVISIBILITY_MAXIMUM;
  const gorilla = world.spawn<Living>("/mob/living/simple_animal/hostile/gorilla", T);
  gorilla.intent = Intent.Harm;
  if (C.mind) C.mind.transferTo(gorilla);
  else gorilla.userkey = C.userkey;
  gorilla.toChat("<B>You are now a gorilla. Ooga ooga!</B>");
  C.qdel();
  return gorilla;
}
