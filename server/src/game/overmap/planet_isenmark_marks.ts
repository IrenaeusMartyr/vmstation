// What the frontier puts on Isenmark (a departure, docs/2026-12-21-frontier.md): survey markers and discoveries, set
// by planet_verdance_marks.ts's rules. The white world pays in what was left on it: a wreck's metal, a post's
// instruments, and whatever is asleep in the barrow.
import type { PlanetGrid } from "./planet_builder";
import { called, kind, markWorld, type Find, type Mark } from "./planet_verdance_marks";

const MARKS: Mark[] = [
  { name: "Fishing Ice", pays: "food", by: called("the day's catch"), off: [2, -3] },
  { name: "Post Isenmark-2", pays: "science", by: called("weather mast"), off: [-3, -4] },
  { name: "Promise's Keel", pays: "ore", by: called("helm"), off: [-3, -6] },
  { name: "Barrow Steps", pays: "science", by: called("door of clear ice"), off: [0, -6] },
  { name: "Warm Pools", pays: "fuel", by: called("spring cairn"), off: [2, 0] },
];

const FINDS: Find[] = [
  { worth: 20, by: kind("/builders_pillar/isenmark"), title: "The Pillar of Rest", note: "Four circles round a fifth, and here the flake of snow is worn deepest, by a ring of footprints a finger deep in solid stone. The green world was sown to feed somebody, and this is where they lay down afterwards." },
  { worth: 10, by: called("sleeper in the ice"), title: "The Sleeper in the Ice", note: "Not dead, and not a coffin: the ice is a fraction warmer than the barrow round it, and it has a pulse of about one beat in a day. There are niches in the walls for hundreds more, all empty, and swept." },
  { worth: 10, by: kind("/holdfast/grave_board"), title: "Ansgar's Promise", note: "She came down with a valve jammed open and one woman holding it shut, and everybody in Holdfast is descended from the people behind that door. They say a light under the ice showed them where to land." },
  { worth: 5, by: kind("/holdfast/nest"), title: "The Rookery on the Ice", note: "Birds that walk, in a colony of a few dozen that has never grown or shrunk in all the years Holdfast has counted it. The settlers take eggs, and by the next morning there are as many eggs as before." },
  { worth: 5, by: called("spring cairn"), title: "Green Things in Hot Water", note: "The moss round these pools is the same species as the moss on Verdance's standing stones, to the last cell. Somebody carried it here, and kept one warm place on a frozen world for it to grow in." },
  { worth: 5, by: (a) => ["bears' bed", "clawed pine"].includes(String(a.vars?.name)), title: "A Den of White Bears", note: "Cousins to the brown bears of the green world, some nine thousand years apart. Every claw mark on the pines outside faces the barrow, like sentries' graffiti." },
  { worth: 5, by: called("weather mast"), title: "What the Post Recorded", note: "Two months of weather, and the blizzards come round too evenly to be weather at all. Plotted, the snow falls thickest wherever the ice over the barrow has begun to thin." },
];

export const isenmarkMarks = (g: PlanetGrid) => markWorld(g, MARKS, FINDS);
