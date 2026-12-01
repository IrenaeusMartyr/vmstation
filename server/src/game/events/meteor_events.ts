// The meteor events, from modules/events/meteor_wave.dm, major_dust.dm, meateor_wave.dm, dust.dm (space dust and
// the sandstorm). A wave announces itself, then throws five meteors every third event tick for two minutes.
import { world } from "../../engine/world";
import { priorityAnnounce } from "../announce";
import { spawnMeteors, METEORS_NORMAL, METEORS_THREATENING, METEORS_CATASTROPHIC, METEORS_MEATY, METEORS_DUST, METEORS_SPOOKY } from "../gamemodes/meteor";
import { registerEvent, eventHooks } from "./events";
import { runTimedEvent, stopTimedEvents } from "./round_event";
import { pick } from "../util";
import { HALLOWEEN } from "../holidays";

type Wave = "normal" | "threatening" | "catastrophic" | "meaty" | "space dust";

function waveTable(name: Wave) {
  switch (name) {
    case "threatening": return METEORS_THREATENING;
    case "catastrophic": return eventHooks.holidayActive(HALLOWEEN) ? METEORS_SPOOKY : METEORS_CATASTROPHIC;
    case "meaty": return METEORS_MEATY;
    case "space dust": return METEORS_DUST;
    default: return METEORS_NORMAL;
  }
}

const meteorAlert = () => priorityAnnounce("Meteors have been detected on collision course with the station.", "Meteor Alert", "sound/ai/meteors");

/** /datum/round_event/meteor_wave: startWhen 6, endWhen 66, announceWhen 1 */
export function meteorWave(name: Wave, announce: () => void = meteorAlert) {
  const table = waveTable(name);
  runTimedEvent({
    startWhen: 6,
    endWhen: 66,
    announceWhen: 1,
    announce,
    tick: (activeFor) => {
      if (activeFor % 3 === 0) spawnMeteors(5, table);
    },
  });
}

registerEvent({ id: "meteor_wave", name: "Meteor Wave: Normal", path: "/datum/round_event_control/meteor_wave", fallbackWeight: 4, minPlayers: 15, maxOccurrences: 3, earliest: 25, run: () => meteorWave("normal") });
registerEvent({ id: "meteor_wave_threatening", name: "Meteor Wave: Threatening", path: "/datum/round_event_control/meteor_wave/threatening", fallbackWeight: 5, minPlayers: 20, maxOccurrences: 3, earliest: 35, run: () => meteorWave("threatening") });
registerEvent({ id: "meteor_wave_catastrophic", name: "Meteor Wave: Catastrophic", path: "/datum/round_event_control/meteor_wave/catastrophic", fallbackWeight: 7, minPlayers: 25, maxOccurrences: 3, earliest: 45, run: () => meteorWave("catastrophic") });
registerEvent({ id: "meteor_wave_meaty", name: "Meteor Wave: Meaty", path: "/datum/round_event_control/meteor_wave/meaty", fallbackWeight: 2, maxOccurrences: 1, minPlayers: 15, earliest: 25, run: () => meteorWave("meaty", () => priorityAnnounce("Meaty ores have been detected on collision course with the station.", "Oh crap, get the mop.", "sound/ai/meteors")) });
registerEvent({ id: "major_dust", name: "Major Space Dust", path: "/datum/round_event_control/meteor_wave/major_dust", fallbackWeight: 8, minPlayers: 15, earliest: 25, run: () => meteorWave("space dust", () => {
  const reason = pick([
    "The station is passing through a debris cloud, expect minor damage to external fittings and fixtures.",
    `Nanotrasen Superweapons Division is testing a new prototype ${pick(["field", "projection", "nova", "super-colliding", "reactive"])} ${pick(["cannon", "artillery", "tank", "cruiser", "[REDACTED]"])}, some mild debris is expected.`,
    "A neighbouring station is throwing rocks at you. (Perhaps they've grown tired of your messages.)",
  ]);
  priorityAnnounce(reason, "Collision Alert");
}) });
registerEvent({ id: "space_dust", name: "Minor Space Dust", path: "/datum/round_event_control/space_dust", fallbackWeight: 200, maxOccurrences: 1000, run: () => runTimedEvent({ startWhen: 1, endWhen: 2, start: () => spawnMeteors(1, METEORS_DUST) }) });
registerEvent({ id: "sandstorm", name: "Sandstorm", path: "/datum/round_event_control/sandstorm", fallbackWeight: 0, maxOccurrences: 0, run: () => runTimedEvent({ startWhen: 1, endWhen: 150, tick: () => spawnMeteors(10, METEORS_DUST) }) });

world.events.on("roundStart", () => stopTimedEvents());
