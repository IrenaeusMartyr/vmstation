// The word to the players that a new version of the game is about to be installed. build/install/update-server.sh gives it
// through the console (`vmstation announceupdate`), then waits for the round to end
import { addConsoleCommand } from "../console/console";
import { world } from "../engine/world";
import { SSticker } from "../game/ticker";
import type { Player } from "../net/player";

const AT_ROUND_END = "The server will be updated when this round ends. The server will be down for a few minutes, and you will be reconnected when it is back.";
const NOW = "The server will be updated. The server will be away for a few minutes, and you will be reconnected when it is back.";
const CALLED_OFF = "The server is no longer being updated and has been called off.";

/** Announced, and waiting for the round to end: whoever joins is told too */
let waiting = false;

const notice = (text: string) => `<span class='boldannounce'>${text}</span>`;

addConsoleCommand({
  name: "announceupdate",
  help: "announceupdate [cancel] - tell the players that an update is installed when the round ends (build/install/update-server.sh does this)",
  run: (a) => {
    if (a[0] === "cancel") {
      if (!waiting) return "no update was announced";
      waiting = false;
      world.broadcast(notice(CALLED_OFF));
      return "called off";
    }
    waiting = true;
    // Between rounds there is none to wait for
    const text = SSticker.phase === "lobby" ? NOW : AT_ROUND_END;
    world.broadcast(notice(text));
    return `told the players: ${text}`;
  },
});

world.events.on("playerConnected", (p: Player) => {
  if (waiting) p.toChat(notice(SSticker.phase === "lobby" ? NOW : AT_ROUND_END));
});
