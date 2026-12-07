// mind.dm's remove_all_antag() and the remove_<role>() procs it calls: a positronic brain's new mind loses the roles
// the old body held. Only these six roles go; anything else stays.
import type { Mind } from "../mind";
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Changeling } from "./changeling";
import { Traitor } from "./traitor";
import { NukeOp } from "./nukeops";
import { Wizard } from "./wizard";
import { Cultist, removeCultist } from "./cult";
import { Revolutionary } from "./revolution";
import { removeAntagEquip } from "../uplink/uplink";
import { AntagHudKind, leaveAntagHud } from "./antag_hud";

/** remove_all_antag(): "for the lazy amongst us" */
function removeAllAntag(mind: Mind): void {
  if (mind.hasAntagDatum(Changeling)) {
    mind.removeAntagDatum(Changeling);
    mind.specialRole = null;
  }
  mind.removeAntagDatum(Traitor);
  const nuke = mind.hasAntagDatum(NukeOp);
  if (nuke) {
    mind.removeAntagDatum(nuke.constructor as typeof NukeOp);
    mind.specialRole = null;
  }
  mind.removeAntagDatum(Wizard);
  mind.specialRole = null;
  // remove_cultist()
  if (mind.current && mind.hasAntagDatum(Cultist)) removeCultist(mind.current, false, false);
  mind.specialRole = null;
  removeAntagEquip(mind);
  const rev = mind.hasAntagDatum(Revolutionary);
  if (rev) {
    mind.removeAntagDatum(rev.constructor as typeof Revolutionary);
    mind.specialRole = null;
  }
  // update_cult_icons_removed()
  leaveAntagHud(AntagHudKind.Cult, mind.current);
}

world.events.on("removeAllAntag", (brainmob: Mob) => {
  if (brainmob.mind) removeAllAntag(brainmob.mind);
});
