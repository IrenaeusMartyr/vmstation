// antagonists/brainwashing/brainwashing.dm: brainwash() imprints directives on a mind as a Brainwashed Victim's
// objectives. The brainwashing surgery, the brainwashing implant chair and the mind control nanites give them; brain
// surgery, a lobotomy, a mindshield and the nanites switching off take them away.
import { escapeHtml as e, escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Carbon } from "../mobs/human";
import type { Living } from "../mobs/living";
import { AntagDatum, registerAntag } from "./antag";
import { Objective } from "./objective";
import { SpecialRole } from "./roles";
import { deadchatBroadcast, MAX_MESSAGE_LEN } from "../speech";
import { messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import { prompts } from "../input";
import { englishList } from "../util";
import { log, LogCategory } from "../../log";
import type { Mind } from "../mind";

/** /datum/objective/brainwashing: a directive, done as soon as it is given */
export class BrainwashingObjective extends Objective {
  override name = "brainwashing";
  override completed = true;

  constructor(text: string) {
    super();
    this.explanationText = text;
  }
}

/** /datum/antagonist/brainwashed */
export class Brainwashed extends AntagDatum {
  override type = "/datum/antagonist/brainwashed";
  override name = "Brainwashed Victim";
  override jobRank = SpecialRole.Brainwashed;
  override roundendCategory = "brainwashed victims";
  override showNameInCheckAntagonists = true;

  override greet(): void {
    const current = this.owner?.current;
    if (!current) return;
    current.toChat("<span class='warning'>Your mind reels as it begins focusing on a single purpose...</span>");
    current.toChat("<big><span class='warning'><b>Follow the Directives, at any cost!</b></span></big>");
    this.objectives.forEach((O, i) => current.toChat(`<b>${i + 1}.</b> ${e(O.explanationText)}`));
  }

  override farewell(): void {
    const current = this.owner?.current;
    if (!current) return;
    current.toChat("<span class='warning'>Your mind suddenly clears...</span>");
    current.toChat("<big><span class='warning'><b>You feel the weight of the Directives disappear! You no longer have to obey them.</b></span></big>");
    this.owner!.announceObjectives();
  }

  /** admin_add(): the admin writes the directives one by one, then confirms */
  override adminAdd(newOwner: Mind, admin: Mob): Promise<void> {
    return this.adminBrainwash(newOwner, admin);
  }

  private async adminBrainwash(newOwner: Mind, admin: Mob): Promise<void> {
    const C = newOwner.current;
    if (!(C instanceof Carbon)) return;
    const objectives: string[] = [];
    do {
      const objective = await prompts.text(admin, "Brainwashing", "Add an objective, or leave empty to finish.", MAX_MESSAGE_LEN);
      if (objective) objectives.push(objective);
    } while ((await prompts.alert(admin, "Add another objective?", "More Brainwashing", ["Yes", "No"])) === "Yes");
    if ((await prompts.alert(admin, "Confirm Brainwashing?", "Are you sure?", ["Yes", "No"])) === "No") return;
    if (!objectives.length) return;
    if (C.destroyed) {
      admin.toChat("Mob doesn't exist anymore");
      return;
    }
    brainwash(C, objectives);
    const objList = englishList(objectives);
    messageAdminsHtml(`${e(keyName(admin))} has brainwashed ${e(keyName(C))} with the following objectives: ${e(objList)}.`);
    log(LogCategory.Admin, `${keyName(admin)} has brainwashed ${keyName(C)} with the following objectives: ${objList}.`);
  }
}

/** brainwash(): add the directives to the victim's, or make them one, and tell the dead */
export function brainwash(L: Living, directives: string | string[]): void {
  const M = L.mind;
  if (!M) return;
  const list = typeof directives === "string" ? [directives] : directives;
  const B = M.hasAntagDatum(Brainwashed);
  if (B) {
    for (const O of list) B.objectives.push(new BrainwashingObjective(O));
    B.greet();
  } else {
    const fresh = new Brainwashed();
    for (const O of list) fresh.objectives.push(new BrainwashingObjective(O));
    M.addAntagDatum(fresh);
  }
  deadchatBroadcast(` has been brainwashed with the following objectives: ${escapeHtml(englishList(list))}.`, `<b>${escapeHtml(L.name)}</b>`, { follow: L, turf: L.getTurf() });
}

/** mind.remove_antag_datum(/datum/antagonist/brainwashed), if they are one */
export function unbrainwash(L: Living): void {
  if (L.mind?.hasAntagDatum(Brainwashed)) L.mind.removeAntagDatum(Brainwashed);
}
registerAntag(Brainwashed);
