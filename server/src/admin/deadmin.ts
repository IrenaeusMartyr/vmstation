// Giving up admin powers (/datum/admins/deactivate()): the rank is held back so it can be taken again without a reconnect
import type { Player } from "../net/player";
import { world } from "../engine/world";
import { log, LogCategory } from "../log";
import { messageAdmins } from "../game/announce";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { keyName } from "../game/investigate";
import { holderOf } from "./holder";

/** deactivate(): what the powers gave (the combo HUD) comes off while they still hold them, then the admin panel closes */
export function deactivate(p: Player) {
  const D = holderOf(p);
  if (D && !D.deadmined) return D.deactivate();
  world.events.emit("adminDeactivating", p);
  p.holdRank = p.rank;
  p.rank = null;
  p.closeWindow("admin:panel");
}

/** deadmin(): shed your admin powers, until Readmin. Adminwho doesn't list them meanwhile */
export function deadmin(p: Player) {
  if (!p.rank) return;
  deactivate(p);
  p.toChat("<span class='interface'>You are now a normal player. Readmin, in the Admin tab, makes you an admin again.</span>");
  log(LogCategory.Admin, `${p.key} deadmined themself.`);
  messageAdmins(`${p.key} deadmined themself.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Deadmin");
}

/** readmin(): regain your admin powers, from the deadmins list or the admin datums */
export function readmin(p: Player) {
  const A = holderOf(p);
  if (A) A.associate(p);
  else if (p.holdRank) {
    // a rank given without a datum
    p.rank = p.holdRank;
    p.holdRank = null;
  } else {
    const msg = `${keyName(p.mob ?? p.userkey)} is trying to readmin but they have no deadmin entry`;
    messageAdmins(msg);
    log(LogCategory.AdminPrivate, msg);
    return;
  }
  p.toChat("<span class='interface'>You are now an admin.</span>");
  messageAdmins(`${p.key} re-adminned themselves.`);
  log(LogCategory.Admin, `${p.key} re-adminned themselves.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Readmin");
}

/** auto_deadmin(): the settings or their preferences took their powers for the job or role they got */
export function autoDeadmin(p: Player): true {
  p.toChat("<span class='interface'>You are now a normal player.</span>");
  const oldOwner = p.key;
  deactivate(p);
  messageAdmins(`${oldOwner} deadmined via auto-deadmin config.`);
  log(LogCategory.Admin, `${oldOwner} deadmined via auto-deadmin config.`);
  return true;
}
