// The field manual (a departure, docs/2026-12-21-frontier.md): how the frontier is played, in a window anyone can open
// from the lobby, the OOC tab or the line that welcomes them aboard. The words are in the client
// (client/src/game/frontier/manual.ts); the figures in them are the game's own, from here.
import { settings } from "../../config";
import { initial } from "../../engine/typetree";
import type { Player } from "../../net/player";
import { registerUI } from "../ui";
import { addVerb } from "../verbs";
import { GUNS, POD_RANGE, TRUCE } from "./combat";
import { FACTIONS, SHIP_SPECS, postKind, postOfTitle } from "./factions";
import { CRATE_TIME } from "./markers";
import { isFrontier } from "./mode";
import { SHELL } from "./parts";
import { signOnAgain } from "./respawn";

export function openManual(p: Player) {
  const who = postOfTitle((p.mind ?? p.mob?.mind)?.assignedRole);
  const F = who && FACTIONS[who.faction];
  p.openWindow({
    id: "field_manual", kind: "field_manual", title: "Field manual", width: 780, height: 620,
    data: {
      target: settings.game.frontierInfluence, minutes: settings.game.frontierMinutes, respawn: settings.game.frontierRespawnMinutes, crate: CRATE_TIME / 600, pod: POD_RANGE, truce: TRUCE,
      post: who && F ? { title: F.titles[who.post], ship: SHIP_SPECS.find((S) => S.faction === who.faction && S.flagship)!.name, brief: postKind(who.post).brief, color: F.color } : null,
      guns: Object.values(GUNS).map((G) => ({ name: G.label, range: G.range, reload: G.reload, takes: G.takes.map((k) => `${String(initial(`${SHELL}/${k}`, "name"))}s`) })),
    },
  });
}
if (isFrontier()) {
  addVerb({ name: "field_manual", label: "Field Manual", category: "OOC", run: openManual });
  registerUI("frontier", (p, action) => {
    if (action === "manual") openManual(p);
    else if (action === "signon") signOnAgain(p);
  });
}
