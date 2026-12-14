// Giving up admin powers (/datum/admins/deactivate()): the rank is held back so it can be taken again without a reconnect
import type { Player } from "../net/player";
import { world } from "../engine/world";
import { log, LogCategory } from "../log";
import { messageAdmins } from "../game/announce";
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

/** auto_deadmin(): the settings or their preferences took their powers for the job or role they got */
export function autoDeadmin(p: Player): true {
  p.toChat("<span class='interface'>You are now a normal player.</span>");
  const oldOwner = p.key;
  deactivate(p);
  messageAdmins(`${oldOwner} deadmined via auto-deadmin config.`);
  log(LogCategory.Admin, `${oldOwner} deadmined via auto-deadmin config.`);
  return true;
}
