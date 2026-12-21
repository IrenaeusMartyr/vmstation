// What the frontier puts on Saffra (a departure, docs/2026-12-21-frontier.md): survey markers and discoveries, set by
// planet_verdance_marks.ts's rules. Spice is money, so the orange world mostly pays in it.
import type { PlanetGrid } from "./planet_builder";
import { called, kind, markWorld, type Find, type Mark } from "./planet_verdance_marks";

const MARKS: Mark[] = [
  { name: "Golden Mean", pays: "credits", by: called("Golden Mean"), off: [3, -5] },
  { name: "Salt Strip", pays: "credits", by: called("outbound orange"), off: [2, -4] },
  { name: "Hermit's Water", pays: "food", by: called("hermit's box"), off: [0, -3] },
  { name: "Goldgrub Burrows", pays: "ore", by: called("ore sledge"), off: [0, -4] },
  { name: "Worm's Jaw", pays: "science", by: kind("/saffra/skull_22"), off: [4, 1] },
];

const FINDS: Find[] = [
  { worth: 20, by: kind("/builders_pillar/saffra"), title: "The Pillar of Sight", note: "The eye is worn deepest here, and on this pillar alone the fifth circle is not empty: there is a star in it, and a lamp beside the star. Bread, rest, breath and sight, and all of it was for whoever keeps the light on Candlewick." },
  { worth: 10, by: kind("/saffra/skull_11"), title: "The Bones of a Great Worm", note: "Four hundred years old at the least, and every tooth in the jaw is the same age, so it was made full grown. The spice begins in a gland behind the skull that does nothing whatever for the worm." },
  { worth: 10, by: called("offering bowl"), title: "The Seven Who Looked", note: "They sat down together, took the spice from one bowl, and did not get up. All seven face the same patch of empty sky, and if you wait until midnight the Lantern's fifth light rises in the middle of it." },
  { worth: 5, by: called("hermit's box"), title: "The Hermit's Garden", note: "Wheat, in a desert, from seed that can only have come off Verdance, thriving in sand and spoonfuls of water. He kept a tally of the harvests and shared them with nobody, there being nobody." },
  { worth: 5, by: called("remains of the rig master"), title: "The Rig Golden Mean", note: "Her carryall dropped her at the first sign of a worm, and the worm never came. It circled her for nine days at the same distance, by the tracks, the way a dog minds a gate." },
  { worth: 5, by: called("remains of a pilot"), title: "Oduya's Thopter", note: "The wing failed in a storm that the slate times at two hundred feet and no wind. Sand in the bearings has been melted to glass, from the inside." },
  { worth: 5, by: called("ore sledge"), title: "Goldgrub Burrows", note: "The grubs eat gold and leave it in neat veins behind them, finer than any smelter's. Whoever wanted gold on Saffra did not mean to dig for it themselves." },
];

export const saffraMarks = (g: PlanetGrid) => markWorld(g, MARKS, FINDS);
