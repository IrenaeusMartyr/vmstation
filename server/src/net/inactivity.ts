// The part of controllers/subsystem/server_maint.dm that lets go of players who've been away too long (KICK_INACTIVE
// and AFK_PERIOD). Admins and whoever is waiting in the queue to join stay.
import { world } from "../engine/world";
import { Subsystem, Master } from "../controllers/master";
import { settings } from "../config";
import { SSticker } from "../game/ticker";
import { displayTimeText } from "../game/util";
import { log, LogCategory } from "../log";
import { CloseCode } from "@vmstation/shared";

class ServerMaintSubsystem extends Subsystem {
  override name = "Server Tasks";
  override wait = 6000;
  override fire(): void {
    if (!settings.game.kickInactive || SSticker.phase !== "playing") return;
    const afkPeriod = settings.game.afkPeriod;
    for (const C of [...world.players]) {
      if (!C.conn || C.rank || !C.isAfk(afkPeriod * 1000) || SSticker.queuedPlayers.includes(C)) continue;
      log(LogCategory.Access, `AFK: ${C.userkey}`);
      const reason = `You have been inactive for more than ${displayTimeText(afkPeriod * 1000)} and have been disconnected.`;
      C.toChat(`<span class='userdanger'>${reason}</span>`);
      C.send("kicked", { reason, banned: false });
      C.conn.leave(CloseCode.Kicked);
    }
  }
}
Master.add(new ServerMaintSubsystem());
