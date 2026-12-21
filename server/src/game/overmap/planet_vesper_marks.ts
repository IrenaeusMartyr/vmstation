// What the frontier puts on Vesper IX (a departure, docs/2026-12-21-frontier.md): survey markers and discoveries, set
// by planet_verdance_marks.ts's rules. This is the world a fleet refuels from: the wells and the tank farm are worth
// more than all the rest of it, and there is a fence round one of them.
import type { PlanetGrid } from "./planet_builder";
import { called, kind, markWorld, type Find, type Mark } from "./planet_verdance_marks";

const MARKS: Mark[] = [
  { name: "Nine Wells", pays: "fuel", by: kind("/vesper/wellhead"), off: [4, 3] },
  { name: "Tank Farm", pays: "fuel", by: called("TANK FARM"), off: [0, 2] },
  { name: "Site 9 Gate", pays: "credits", by: called("SITE 9"), off: [-2, -4] },
  { name: "Pit Head", pays: "ore", by: called("SUMP"), off: [0, -4] },
  { name: "Keepers' Threshold", pays: "science", by: called("boundary stele"), off: [2, -4] },
];

const FINDS: Find[] = [
  { worth: 20, by: kind("/obj/structure/vesper_heart"), title: "The Heart of Vesper", note: "It beats eleven times a minute, and with each beat every plasma seam on the planet brightens by the same small amount. This is the third circle, breath: not a deposit or a god but a pair of lungs, built to fill a sky for lungs that were never like ours." },
  { worth: 10, by: kind("/builders_pillar/vesper"), title: "The Pillar in Shaft 3", note: "The flame is worn deepest here, and there is an empty socket at the foot of the pillar where a stone was levered out. Shaft 3 was not dug into a mine but into a machine, and the machine began at once to mend itself with whoever was standing nearest." },
  { worth: 5, by: called("keeper in crystal"), title: "A Keeper in Crystal", note: "Grown, not carved, from the feet up, and it took a century or so. The face has been left until last, and it is not afraid." },
  { worth: 5, by: called("navigation table"), title: "The Wreck of the Second Shift", note: "Her course was laid for home and then altered by hand, three times, back towards the Halls. The pilot's seat has a violet dust in its seams that turns out to be fingerprints." },
  { worth: 5, by: kind("/claim_flag/lizard"), title: "The Bronze Dais", note: "Twelve cairns for twelve scouts of the Ninth Empress, who landed, claimed the sky, and could not breathe it. They noted a fifth circle on their charts, by the star, and wrote beside it: lamp?" },
  { worth: 5, by: kind("/geyser/random"), title: "The Breathing Vents", note: "Every vent in the field blows together, eleven times a minute, and between blows they draw. The company logged them as geysers, which only ever breathe out." },
  { worth: 5, by: called("wrecked pit loader"), title: "The Self-Healing Pit", note: "Crystal has closed a third of the workings since the last shift left, working inward from the oldest cuts. It grows round the abandoned machines without touching them, as skin does round a splinter." },
];

export const vesperMarks = (g: PlanetGrid) => markWorld(g, MARKS, FINDS);
