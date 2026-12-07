// Renaming a mob everywhere its name is written down, ported from fully_replace_character_name() and
// replace_identification_name() in modules/mob/mob.dm.
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { IdCard, Pda } from "../items/items";
import { getAccount } from "../economy";
import { minds } from "../mind";
import { log, LogCategory } from "../../log";

/** fully_replace_character_name(): the new name on the mob, its mind, its ID and PDA, and any objective about it */
export function fullyReplaceCharacterName(M: Mob, oldname: string | null, newname: string): boolean {
  log(LogCategory.Game, `${M.realName} name changed from ${oldname} to ${newname}`);
  if (!newname) return false;
  M.realName = newname;
  M.name = newname;
  if (M.mind) M.mind.name = newname;
  if (oldname) {
    replaceIdentificationName(M, oldname, newname);
    for (const T of minds) {
      for (const obj of T.getAllObjectives()) {
        // Only update if this mob is a target
        if (obj.target?.current?.realName === M.name) obj.updateExplanationText();
      }
    }
  }
  return true;
}

/** replace_identification_name(): the first ID and the first PDA carried that bear the old name */
function replaceIdentificationName(M: Mob, oldname: string, newname: string): void {
  let searchId = true;
  let searchPda = true;
  const searching: Atom[] = [M];
  for (let i = 0; i < searching.length && (searchId || searchPda); i++) {
    const A = searching[i];
    searching.push(...A.contents);
    if (searchId && A instanceof IdCard) {
      if (A.registeredName !== oldname) continue;
      A.registeredName = newname;
      A.updateLabel();
      const account = getAccount(A.account);
      if (account?.holder === oldname) account.holder = newname;
      searchId = false;
    } else if (searchPda && A instanceof Pda) {
      if (A.owner !== oldname) continue;
      A.setOwner(newname, A.ownjob ?? "");
      searchPda = false;
    }
  }
}
