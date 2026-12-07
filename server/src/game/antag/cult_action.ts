// cult_comms.dm's /datum/action/innate/cult: the base of the cult's action buttons, usable only by cultists who are
// awake, unbound and on their feet.
import { ActionCheck, InnateAction } from "../action";
import { Living } from "../mobs/living";

/** iscultist(), read off the mind's datums so the cult's modules can load in any order */
function ownerIsCultist(owner: unknown): boolean {
  return owner instanceof Living && !!owner.mind?.antagDatums.some((A) => A.isType("/datum/antagonist/cult"));
}

/** /datum/action/innate/cult */
export abstract class CultAction extends InnateAction {
  override iconIcon = "icons/mob/actions/actions_cult";
  override backgroundIconState = "bg_demon";
  override buttontooltipstyle = "cult";
  override checkFlags = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Conscious;

  override isAvailable(): boolean {
    if (!ownerIsCultist(this.owner)) return false;
    return super.isAvailable();
  }
}
