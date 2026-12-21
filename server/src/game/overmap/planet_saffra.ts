// Saffra (a departure, docs/2026-12-20-space.md): a hot desert, streaked with the orange spice that opens the mind.
// Nobody lives here. Plenty have tried: the harvester rig Golden Mean lies where its crew stopped wanting to leave,
// its hopper still full and its grinder still turning. Out in the dunes are an oasis and the hermit who kept it,
// a smugglers' strip, a storm shelter cut into a spire of rock, the burrows of the goldgrubs, the bones of
// something far too big, a ring of the blue-eyed dead, and a shrine with an eye over its door. Sandstorms cross it
// and leave fresh spice behind them (planet_life.ts), and what lives under the sand comes to the sound of digging.
import { NORTH, SOUTH, WEST } from "@vmstation/shared";
import { PlanetGrid, fbm, type Legend } from "./planet_builder";
import { A, F, ROCK, PLAIN_ROCK, ORE_ROCK, HEART, PAD, PAD_X, PAD_Y, cave, clearFor, edges, hills, landingPad, middle, named, o, paper, path, scatter, spotIn, sprinkle, zones, type Zone } from "./planet_parts";
import { pick } from "../util";

const sand = F("sand");
const plating = F("desert_plating");
const stone = F("desert_stone");
const area = A("desert");
const rig = `${area}/building`;
const ruin = `${area}/ruin`;
const isGround = (t: string) => t === sand;
const SPICE = "/obj/item/reagent_containers/food/snacks/spice";
const BLOOM = "/obj/structure/spice_deposit";
const spice = (n: number) => new Array<string>(n).fill(SPICE);

export function buildSaffra(g: PlanetGrid, seed: number) {
  edges(g, seed, "/turf/closed/indestructible/rock", ROCK("desert"), 10);
  hills(g, seed, ROCK("desert"), 0.72, isGround);
  // The spice blooms in fields where the noise is high
  const field = (x: number, y: number) => fbm(x, y, 11, seed + 31);
  scatter(g, isGround, (x, y) => (field(x, y) > 0.66 ? 0.3 : 0), () => BLOOM);
  scatter(g, isGround, () => 0.012, () => pick(["/obj/structure/flora/rock", "/obj/structure/flora/rock/pile", "/obj/structure/flora/ash/cacti", "/obj/structure/flora/ash/cacti", "/obj/effect/decal/remains/human"]));

  landingPad(g, F("desert_pad"), "saffra_pad", "Saffra landing strip", area);
  const [hx, hy] = [HEART.x0 + 8, HEART.y0 + 6];
  clearFor(g, hx, hy, 33, 9, sand, area);
  harvester(g, hx, hy);
  path(g, PAD_X, PAD_Y + PAD.height + 2, PAD_X, hy, stone, isGround);
  g.add(PAD_X + 1, PAD_Y + PAD.height + 3, "/obj/structure/sign/warning", { name: "hand-painted board", desc: "NO WATER. NO SHADE. NO LAW. Walk soft and dig once. If the sand hums, RUN FOR ROCK. Under it, in another hand and orange paint: it is worth it." });

  const [zOasis, zStrip, zShelter, zBurrow, zBones, zCircle, zShrine] = zones();
  oasis(g, zOasis, seed);
  strip(g, zStrip);
  shelter(g, zShelter, seed);
  burrows(g, zBurrow, seed);
  bones(g, zBones);
  circle(g, zCircle);
  shrine(g, zShrine);
}

// ---- the Golden Mean ----
/** A spice harvester the size of a street, stopped dead. Her reactor still ticks over, and so does her grinder */
function harvester(g: PlanetGrid, x0: number, y0: number) {
  const hull = "/turf/closed/wall/mineral/titanium";
  const deck = (objs: Legend["objs"] = [], a = ruin): Legend => ({ turf: plating, area: a, clear: true, objs });
  const works = (objs: Legend["objs"] = []) => deck(objs, rig);
  const door = (name: string) => deck([o("/obj/machinery/door/airlock/titanium", { name })], rig);
  const crate = (n: number) => deck([named("/obj/structure/closet/crate", "sealed spice crate"), ...spice(n)]);
  g.stamp(x0, y0, [
    "..#####g########g#######g#####...",
    "e.#k_k_s#b_b_b_#G__h__L_#o__c#...",
    "e.#_____#______#________#____#...",
    "..#_____D______D________D___r#g..",
    "e.#_____#______#________#____#...",
    "e.#s_K_k#b_R_b_#G__j__l_#o__t#...",
    "..###g####1######g##2#####g###...",
    "..........,.........,............",
  ], {
    "#": { turf: hull, area: ruin, clear: true },
    g: deck(["/obj/structure/girder"]),
    _: deck(),
    ",": { turf: stone, clear: true },
    e: { turf: sand, clear: true, objs: [named("/obj/structure/shuttle/engine/propulsion/burst", "drive unit", "One of the rig's crawler drives, sanded to bare metal on the windward side.")] },
    D: door("Golden Mean"),
    1: door("Crew Deck"),
    2: door("Processing Deck"),
    // The hopper
    k: crate(4),
    K: crate(6),
    s: deck(spice(3)),
    // The bunks
    b: deck(["/obj/structure/bed", "/obj/item/bedsheet/yellow"]),
    R: deck(["/obj/effect/decal/remains/human", "/obj/item/paper/spice_journal", "/obj/item/clothing/glasses/sunglasses"]),
    // The processing deck: powered still, and everything a harvest needs
    G: works(["/obj/machinery/reagentgrinder"]),
    h: works(["/obj/machinery/chem_master"]),
    L: works(["/obj/structure/table", "/obj/item/reagent_containers/glass/beaker/large", "/obj/item/reagent_containers/glass/beaker/large", "/obj/item/reagent_containers/glass/beaker", "/obj/item/storage/pill_bottle", "/obj/item/storage/pill_bottle"]),
    l: works([named("/obj/structure/closet/crate", "empty spice crates"), "/obj/item/storage/bag/plants", "/obj/item/storage/bag/plants", "/obj/item/storage/backpack/duffelbag", "/obj/item/storage/backpack/duffelbag"]),
    j: works(["/obj/structure/rack", "/obj/item/shovel", "/obj/item/shovel", "/obj/item/shovel", "/obj/item/clothing/mask/bandana/gold", "/obj/item/clothing/mask/bandana/gold", "/obj/item/clothing/mask/bandana/gold", "/obj/item/clothing/mask/gas/explorer", "/obj/item/clothing/glasses/sunglasses", "/obj/item/clothing/glasses/sunglasses", "/obj/item/gps", "/obj/item/twohanded/binoculars"]),
    // The cab
    o: deck(["/obj/structure/frame/computer"]),
    c: deck([o("/obj/structure/chair/comfy/shuttle", { dir: WEST })]),
    r: deck([o("/obj/structure/chair/comfy/shuttle", { dir: WEST }), "/obj/effect/decal/remains/human", "/obj/item/clothing/head/hardhat/orange", paper("rig master's last entry", "<b>HARVESTER RIG GOLDEN MEAN, INDEPENDENT CHARTER</b><br><br>For whoever finds her.<br><br>The hopper is full. Forty crates, near enough. One crate is a year's pay on any dock in the sector, and the company would give a fleet for the map of where it came from.<br><br>We are not going to sell it. We stopped wanting to round about the second week. You will understand when you have had some.<br><br><b>What we learned, so you live longer than the first crew did:</b><br>1. Cover your face when the wind gets up. The sand takes skin.<br>2. After a storm the dunes are orange again. It comes up from below. Something down there <i>makes</i> it.<br>3. That something hears digging. Scoop once and walk on, and it sleeps. Scoop and scoop and scoop in one place and the sand starts to hum. When it hums you have a minute and a half.<br>4. It does not come onto rock. It does not come onto steel. Stand on the rig.<br><br>The drives are sound. She only wants fuel. We just never fed her again.")]),
    t: deck(["/obj/structure/table", "/obj/item/claim_flag/settlers", "/obj/item/claim_flag/settlers", "/obj/item/radio", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare"]),
  });
}

// ---- out in the dunes ----
/** Water, shade, and the old man who kept both */
function oasis(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  const water = "/turf/open/water/planetary/oasis";
  for (let y = cy - 7; y <= cy + 7; y++) {
    for (let x = cx - 9; x <= cx + 9; x++) {
      const d = ((x - cx) / 6) ** 2 + ((y - cy) / 4) ** 2 + (fbm(x, y, 4, seed + 5) - 0.5) * 0.6;
      if (d >= 2.2 || !g.inside(x, y)) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, d < 1 ? water : sand);
      g.setArea(x, y, area);
      if (d >= 1 && d < 1.7 && Math.random() < 0.3) g.add(x, y, pick(["/obj/structure/flora/tree/palm", "/obj/structure/flora/ausbushes/reedbush", "/obj/structure/flora/ausbushes/sunnybush", "/obj/structure/flora/ausbushes/fernybush"]));
    }
  }
  // The hermit's camp on the east bank
  const camp = (objs: Legend["objs"] = []): Legend => ({ turf: sand, clear: true, objs });
  g.stamp(cx + 9, cy - 2, [
    ".u...",
    "b.f.c",
    "k.w..",
  ], {
    u: camp(["/obj/structure/fluff/beach_umbrella"]),
    b: camp(["/obj/structure/bed", "/obj/item/bedsheet/brown", "/obj/effect/decal/remains/human", "/obj/item/clothing/suit/hooded/chaplainsuit/monkfrock", "/obj/item/clothing/glasses/blindfold"]),
    f: camp(["/obj/structure/bonfire"]),
    c: camp([o("/obj/structure/chair/wood", { dir: WEST })]),
    k: camp([named("/obj/structure/closet/crate/wooden", "hermit's box"), ...spice(4), "/obj/item/reagent_containers/glass/bucket", "/obj/item/reagent_containers/glass/bucket", "/obj/item/seeds/lavaland/cactus", "/obj/item/kitchen/knife", "/obj/item/flashlight/lantern"]),
    w: camp([paper("the hermit's sayings", "<i>Written small, on both sides, by somebody with a great deal of time.</i><br><br>I came for the powder like the rest. I stayed for the quiet.<br><br>They ask how I have lived here eleven years when the rig's crew lasted a season. It is simple. <b>I never dig twice in the same hour.</b> The old one under the sand keeps count. One scoop is the wind. Two is an animal. Four, five, six in a minute is a meal ringing a bell.<br><br>My eyes went blue in the third year. All of them, even the white. After that I could feel it turning in its sleep, miles off, and I stopped being afraid.<br><br>There is a house of stone out in the dunes with an eye cut over the door. I went once. The crates in it are not all crates.<br><br>If you take the powder, take a little. A pinch and you hear your neighbour thinking. A handful and you can lift a cup without touching it. Three handfuls and your voice has weight, and men do what it says. More than that and you see everything at once, and it is too much, and that is how the rig's crew died smiling.")]),
  });
  sprinkle(g, 3, isGround, () => "/mob/living/simple_animal/hostile/retaliate/frog", { x0: cx - 9, y0: cy - 6, x1: cx + 9, y1: cy + 6 });
}

/** Somebody else's landing strip: a tarp, a stack of crates and a price list */
function strip(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 15, 9);
  clearFor(g, x0, y0, 15, 9, sand, area);
  const pad = (objs: Legend["objs"] = []): Legend => ({ turf: plating, clear: true, objs });
  const dune = (objs: Legend["objs"] = []): Legend => ({ turf: sand, clear: true, objs });
  g.stamp(x0, y0, [
    "m.........m....",
    ".=========.sss.",
    ".=========.u.k.",
    ".=========.t.K.",
    ".=========.c.w.",
    ".=========.sss.",
    "m.........m....",
  ], {
    "=": pad(),
    m: dune([named("/obj/structure/marker_beacon", "strip light", "A marker light on a stake, so that a ship coming in low and dark can find the strip.")]),
    s: dune(["/obj/structure/barricade/sandbags"]),
    u: dune(["/obj/structure/fluff/beach_umbrella/syndi"]),
    t: dune(["/obj/structure/table", "/obj/item/radio/off", "/obj/item/twohanded/binoculars", paper("price list", "<b>ORANGE, PER HANDFUL</b><br><br>Station cargo, through the export scanner, no questions: <b>250</b>.<br>The trader at the dock: 300 if he's sober.<br>The red ships: 500 and they want the map. Don't give them the map.<br>The lizards: won't touch it. Say it's blasphemy. Say the worm is holy.<br><br>Crates go out on the dark of the storm. Strip lights on for ten minutes, no longer.<br><br><b>DO NOT SAMPLE THE CARGO.</b> We lost Marek to it. He's not dead. He just sits by the water and smiles.")]),
    c: dune([o("/obj/structure/chair/stool", {})]),
    k: dune([named("/obj/structure/closet/crate/secure/weapon", "locked crate"), "/obj/item/gun/ballistic/shotgun/doublebarrel", "/obj/item/storage/box/beanbag", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/ammo_box/magazine/m10mm"]),
    K: dune([named("/obj/structure/closet/crate/large", "outbound orange"), ...spice(8), "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c500"]),
    w: dune([named("/obj/structure/closet/crate/internals", "water and air"), "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/reagent_containers/glass/beaker/waterbottle", "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full", "/obj/item/clothing/mask/bandana/black", "/obj/item/clothing/mask/bandana/black"]),
  });
}

/** A spire of rock with a room cut into it: the one place on Saffra to sit out a storm, or a worm */
function shelter(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  const den = `${area}/cave`;
  cave(g, cx, cy, 5, 4, stone, PLAIN_ROCK("desert"), den, seed + 91);
  for (let y = cy - 10; y <= cy - 3; y++) if (g.getTurf(cx, y)?.startsWith("/turf/closed/mineral")) g.setTurf(cx, y, stone);
  const put = (dx: number, dy: number, ...what: (string | { type: string; vars?: Record<string, unknown> })[]) => {
    for (const w of what) typeof w === "string" ? g.add(cx + dx, cy + dy, w) : g.add(cx + dx, cy + dy, w.type, w.vars);
  };
  put(-3, 1, "/obj/structure/bed", "/obj/item/bedsheet/brown");
  put(-3, -1, "/obj/structure/bed", "/obj/item/bedsheet/brown");
  put(3, 1, named("/obj/structure/closet/crate/internals", "storm stores"), "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/storage/box/donkpockets", "/obj/item/storage/firstaid/regular", "/obj/item/clothing/mask/bandana/gold", "/obj/item/clothing/mask/bandana/gold", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare");
  put(3, -1, "/obj/structure/rack", "/obj/item/shovel", "/obj/item/pickaxe", "/obj/item/storage/bag/ore", "/obj/item/flashlight/lantern");
  put(0, 2, "/obj/structure/bonfire");
  put(0, 0, "/obj/structure/table/wood", paper("carved into the table", "STORM: stay in. It passes in a minute or two and the dunes are orange after.<br>WORM: stay in. It will not come onto rock. It forgets you in a while.<br>BOTH: you should have stayed home.<br><br>Leave the stores as you found them. Somebody left them for you."));
  g.add(cx, cy - 11, "/obj/structure/sign/warning/securearea", { name: "SHELTER", desc: "An arrow, and the word, cut into the rock by the mouth of the cave." });
}

/** Where the goldgrubs live, and the gold they haven't eaten yet */
function burrows(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  cave(g, cx, cy, 8, 5, sand, ROCK("desert"), `${area}/cave`, seed + 77);
  for (let y = cy - 12; y <= cy - 4; y++) for (const x of [cx, cx + 1]) if (g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) g.setTurf(x, y, sand);
  for (const [dx, dy, ore] of [[-7, 2, "gold"], [6, -3, "gold"], [-5, -4, "gold"], [7, 2, "uranium"], [0, 5, "gold"], [-2, 5, "diamond"]] as const) g.setTurf(cx + dx, cy + dy, ORE_ROCK(ore, "desert"));
  for (const [dx, dy] of [[-3, 1], [2, -1], [4, 2], [-1, -2]]) g.add(cx + dx, cy + dy, "/mob/living/simple_animal/hostile/asteroid/goldgrub");
  g.add(cx + 1, cy + 1, "/obj/effect/decal/remains/human");
  g.add(cx + 1, cy + 1, "/obj/item/pickaxe/drill");
  g.add(cx + 1, cy + 1, "/obj/item/stack/sheet/mineral/gold", { amount: 8 });
}

/** The bones of a worm: ribs like the frames of a ship, and somebody who came to take a tooth */
function bones(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 21, 9);
  clearFor(g, x0, y0, 21, 9, sand, area);
  const dune = (objs: Legend["objs"] = []): Legend => ({ turf: sand, clear: true, objs });
  const rib = (dir: number) => dune([o("/obj/structure/flora/rock", { name: "worm rib", desc: "A rib taller than a man, bleached white and worn smooth by the sand. There are dozens of them, in two rows, going on and on.", color: "#f3ead2", dir })]);
  g.stamp(x0, y0, [
    "..r.r.r.r.r.r.r.r....",
    ".....................",
    "v.v.v.v.v.v.v.v.v.Sd.",
    ".....................",
    "..R.R.R.R.R.R.R.R....",
  ], {
    r: rib(NORTH),
    R: rib(SOUTH),
    v: dune([o("/obj/structure/flora/rock/pile", { name: "worm vertebra", desc: "A knuckle of bone the size of an ore box.", color: "#f3ead2" })]),
    S: dune([o("/obj/structure/flora/rock", { name: "worm skull", desc: "A ring of bone you could walk a mule through, set all round with sockets where teeth as long as your arm used to be. One tooth is left. No: one tooth has been taken, recently.", color: "#f3ead2", resize: 1.6 })]),
    d: dune(["/obj/effect/decal/remains/human", "/obj/item/kitchen/knife/wormtooth", "/obj/item/clothing/suit/hooded/explorer", "/obj/item/crowbar", paper("tooth hunter's note", "Got it. Took all day with a crowbar.<br><br>It's not a fossil. The bone's still greasy in the middle. This one died maybe ten years back, and it died <i>old</i>. So there are young ones.<br><br>The sand's humming. I've been hammering on a skull all day like a dinner gong.<br><br>Oh.")]),
  });
}

/** Seven who took the spice together, to see where it led. They are still sitting there */
function circle(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 9, 9);
  clearFor(g, x0, y0, 9, 9, sand, area);
  const dune = (objs: Legend["objs"] = []): Legend => ({ turf: sand, clear: true, objs });
  const seated = dune(["/obj/effect/decal/remains/human", "/obj/item/clothing/suit/hooded/chaplainsuit/monkfrock", SPICE]);
  g.stamp(x0, y0, [
    "...s.s...",
    ".........",
    ".s.....s.",
    "....B....",
    ".s.....s.",
    ".........",
    "....w....",
  ], {
    s: seated,
    B: dune([named("/obj/structure/closet/crate/wooden", "offering bowl"), ...spice(10), "/obj/item/reagent_containers/glass/bowl"]),
    w: dune(["/obj/effect/decal/remains/human", "/obj/item/pen", paper("what we saw", "<i>The handwriting starts neat and does not stay that way.</i><br><br>Seven of us, three handfuls each, at sunset. I am to write it down.<br><br>We see the four worlds and the thread between them. We see who strung them: tall, narrow, long in the hands. They made a garden to eat from and a cold room to sleep in and a sky to burn. And here, last, they made an <b>eye</b>.<br><br>The powder is not a mineral. It is what the old one under the sand leaves behind it. They bred the worm to make the powder, and they took the powder to see <i>ahead</i>, so that they would know when to wake.<br><br>We can see ahead now too. We see the ships coming. Red ones, grey ones, ones like bronze knives. We see flags going up on all four worlds and coming down again.<br><br>We see the sleepers in the white world open their eyes.<br><br>We are not going to get up. There is no need. It is all already")]),
  });
}

/** A house of stone with an eye over the door. Not all of its crates are crates */
function shrine(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 15, 12);
  clearFor(g, x0, y0, 15, 12, sand, area);
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: stone, area: ruin, clear: true, objs });
  const statue = named("/obj/structure/statue/sandstone/venus", "figure in sandstone", "Tall, narrow, long in the hands. The face has been worn off by the wind, all but the eyes, which are inlaid with something blue.");
  g.stamp(x0, y0, [
    "..###########..",
    "..#c_M_N_m_C#..",
    "..#_________#..",
    "..#p___T___p#..",
    "..#_________#..",
    "..#p_______p#..",
    "..#####D#####..",
    "....S..,..S....",
    ".......,.......",
  ], {
    "#": { turf: "/turf/closed/wall/mineral/sandstone", area: ruin, clear: true },
    _: inside(),
    ",": { turf: stone, clear: true },
    D: inside([o("/obj/structure/mineral_door/sandstone", { name: "door under the eye", desc: "A slab of sandstone on a pivot. Over it an open eye is cut into the lintel, a hand across, and inlaid with blue." })]),
    S: { turf: sand, clear: true, objs: [statue] },
    p: inside([statue]),
    N: inside([named("/obj/structure/builders_pillar/saffra", "obelisk", "A pillar that gives off a little light. Four circles are cut into it round a fifth, and the one with the open eye is worn deepest.")]),
    T: inside([named("/obj/structure/table/wood/fancy", "offering table", "A block of sandstone with a shallow dish worn into it. There is orange dust in the dish."), SPICE, SPICE, paper("tablet rubbing (orange world)", "<i>A rubbing in orange dust and spit, on the back of a cargo manifest.</i><br><br>Four circles round a fifth.<br>Here the fourth is cut deepest, the open eye: <b>sight</b>.<br><br>Under it the long thing with the round mouth, drawn again and again, and from its tail a line of dots that the small figures gather up and put to their faces. Above each figure that has done so, the eye, open.<br><br>And the fifth circle, the one in the middle of the others, that none of the four worlds is: on this stone alone it is not empty. There is a star in it, and beside the star a small square thing with rings round it, drawn in a different hand, much later, by somebody who had looked up and seen <b>the station</b>.")]),
    c: inside([named("/obj/structure/closet/crate/goldcrate", "votive chest"), "/obj/item/coin/gold", "/obj/item/coin/gold", "/obj/item/coin/gold", "/obj/item/stack/sheet/mineral/gold"]),
    C: inside([named("/obj/structure/closet/crate/silvercrate", "votive chest"), "/obj/item/coin/silver", "/obj/item/coin/silver", "/obj/item/coin/diamond", "/obj/item/clothing/glasses/sunglasses"]),
    M: inside(["/mob/living/simple_animal/hostile/mimic/crate"]),
    m: inside(["/mob/living/simple_animal/hostile/mimic/crate"]),
  });
}
