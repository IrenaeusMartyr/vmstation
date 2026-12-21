// What the frontier puts on Carrow (a departure, docs/2026-12-21-frontier.md): survey markers and discoveries, set by
// planet_verdance_marks.ts's rules. The dead world pays in what it knows: the ground before the Gate and the floor of
// the star-engine are worth samples, the quarry ore, and the expedition's camp what it would have been paid.
import type { PlanetGrid } from "./planet_builder";
import { called, kind, markWorld, type Find, type Mark } from "./planet_verdance_marks";

const MARKS: Mark[] = [
  { name: "the Threshold", pays: "science", by: kind("/huge/gate_0"), off: [0, -7] },
  { name: "the Engine Floor", pays: "science", by: kind("/huge/engine_0"), off: [0, -4] },
  { name: "the Masons' Quarry", pays: "ore", by: kind("/carrow/crane"), off: [0, -5] },
  { name: "Meridian Camp", pays: "credits", by: kind("/carrow/mast"), off: [0, -4] },
];

const FINDS: Find[] = [
  { worth: 20, by: kind("/huge/lamp_0"), title: "The Great Lamp", note: "This is the fifth circle, the one in the middle, that bread and rest and breath and sight were all for: the fire of a dying star, kept in a glass while the star was mended, and never put out afterwards. There are eleven thousand one hundred and twelve sparks in it, and each of them, if you say something, comes round to your side of the glass." },
  { worth: 10, by: kind("/huge/gate_0"), title: "The Gate That Opens Nowhere", note: "The threshold is worn a hand deep by bare six-toed feet, all of them going in, and the ground behind it has never been trodden at all. The stars seen through it are ours, except for one." },
  { worth: 10, by: kind("/huge/engine_0"), title: "The Star-Engine", note: "Not a weapon and not a drive but a poker, for stirring up a star. The scorching stops in a clean outline behind every seat, so the whole city sat and watched it work, and stayed for the end." },
  { worth: 10, by: called("the Index"), title: "The Archive of Glass", note: "About a million tablets, one to a day, and every one of them says who trimmed the lamp and what there was for supper. The oldest is three thousand and some years old, and the newest is about you." },
  { worth: 10, by: called("the Roll"), title: "The Empty Necropolis", note: "A niche, a name and a lamp for every soul in the city, all of them swept, and none of them ever used. One name on the Roll has nothing beside it but a drawing of a flake of snow." },
  { worth: 5, by: kind("/carrow/mould_full"), title: "The Foundry of Sentinels", note: "They were made to be patient, to tidy, and to judge a stranger only by where they put their feet. The last on the racks is finished but for its light: somebody could not bring themselves to wake one more to an empty house." },
  { worth: 5, by: called("the lung"), title: "The City's Last Breath", note: "When they had no more use for air they let it down gently and froze it, sooner than throw it away. By its isotopes it was first breathed on Verdance and last breathed here, by people who were singing." },
  { worth: 5, by: kind("/carrow/giant_loom"), title: "The Unfinished Cloth", note: "A blanket, in the green wool of a beast that grazes on Verdance, two thirds done and a child's size. The weaver put the shuttle down in the middle of a row, which weavers never do, and went to see what the bell was for." },
];

export const carrowMarks = (g: PlanetGrid) => markWorld(g, MARKS, FINDS);
