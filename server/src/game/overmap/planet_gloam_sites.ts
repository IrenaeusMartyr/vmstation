// The seven places on Gloam that change quarters every round (a departure, docs/2026-12-21-frontier.md; planet_gloam.ts
// deals them out): the Builders' orrery, the sinkhole, the choir grove, the Table, Field Station Umbra, the Last Match
// and the Larder. Each is drawn from its bottom left corner and says where a way should come to it.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { DISCOVERY, FIELD_SCANNER, SURVEY_MARKER } from "../frontier/parts";
import { Draft, at, type Mark } from "./drafting";
import { PLANET_SIZE, ROCK, named, o, paper, type Obj } from "./planet_parts";
import * as P from "./planet_gloam_parts";
import { G, OUT, piece } from "./planet_gloam_parts";
import type { Gloaming, Pt } from "./planet_gloam";
import { grain, trunkHouse } from "./planet_gloam_village";
import { fbm } from "./planet_builder";
import { pick, prob, rand } from "../util";

/** What a site is told: where the way to it comes from, and which quarter every site was dealt */
export interface Round {
  from: Pt;
  quarter: string;
  where: Record<string, string>;
}
export interface Site {
  id: string;
  w: number;
  h: number;
  /** Quarters it isn't dealt to */
  never?: string[];
  build(L: Gloaming, x0: number, y0: number, R: Round): Pt;
}
const LOAM = G("");
const FOOD = "/obj/item/reagent_containers/food/snacks";
const TABLE = "/obj/structure/table/wood";
const CRATE = "/obj/structure/closet/crate/wooden";
const BONES = "/obj/effect/decal/remains/human";
const discovery = (title: string, worth: number, note: string) => o(DISCOVERY, { title, worth, note });
const marker = (markerName: string, pays: string) => o(SURVEY_MARKER, { markerName, pays });
const objsOf = (m: Mark | undefined): Obj[] => (m === undefined ? [] : typeof m === "string" ? [m] : Array.isArray(m) ? m : [m as Obj]);
/** A point on the edge of a round place, on the side something comes from */
const toward = (c: Pt, from: Pt, r: number): Pt => {
  const a = Math.atan2(from[1] - c[1], from[0] - c[0]);
  return [Math.round(c[0] + Math.cos(a) * r), Math.round(c[1] + Math.sin(a) * r)];
};

// ================= the orrery =================
/** The rotunda is twenty-five across, with the disc in it; two rooms off it, and a way in between columns */
const orrery: Site = {
  id: "orrery", w: 37, h: 31, never: ["southwest", "southeast"],
  build(L, x0, y0) {
    const { g } = L;
    const [cx, cy] = [x0 + 18, y0 + 18];
    const floor = (x: number, y: number, ...objs: Obj[]) => {
      g.clearObjs(x, y);
      g.setTurf(x, y, G("flag"), piece("flag", x, y));
      g.setArea(x, y, P.ORRERY);
      L.keep(x, y);
      if (objs.length) L.put(x, y, ...objs);
    };
    const wall = (x: number, y: number) => {
      g.clearObjs(x, y);
      g.setTurf(x, y, P.BLACKSTONE, (x + 2 * y) % 4 === 0 ? { lightRange: 2.6, lightPower: 0.5, lightColor: P.TEAL } : {});
      g.setArea(x, y, P.ORRERY);
      L.keep(x, y);
    };
    L.openBox(x0, y0, x0 + 36, y0 + 30, 2);
    L.keepBox(x0, y0, x0 + 36, y0 + 30, 1);
    // The two rooms first; the round wall is cut through them
    for (const s of [-1, 1]) {
      for (let y = cy - 4; y <= cy + 4; y++) for (let k = 11; k <= 18; k++) Math.abs(y - cy) === 4 || k === 18 ? wall(cx + s * k, y) : floor(cx + s * k, y);
    }
    for (let dy = -13; dy <= 13; dy++) {
      for (let dx = -13; dx <= 13; dx++) {
        const d = Math.hypot(dx, dy);
        if (d >= 13) continue;
        if (d >= 11.7) wall(cx + dx, cy + dy);
        else floor(cx + dx, cy + dy);
        if (Math.abs(dx) <= 10 && Math.abs(dy) <= 10 && d < 11.6) g.setTurf(cx + dx, cy + dy, G("orrery"), { iconState: `o${dx + 10}_${10 - dy}`, ...((!dx || !dy) && (dx + dy) % 3 === 0 ? { lightRange: 3.5, lightPower: 0.6, lightColor: P.TEAL } : d > 8.6 && (dx + 3 * dy + 60) % 5 === 0 ? { lightRange: 3.2, lightPower: 0.55, lightColor: "#ffc870" } : {}) });
      }
    }
    // The ways through: a wide one south, and an arch to each room
    for (const dx of [-1, 0, 1]) for (const dy of [-12, -13]) floor(cx + dx, cy + dy);
    for (const s of [-1, 1]) for (const k of [12, 13]) floor(cx + s * k, cy);
    // The avenue
    for (let y = y0; y <= cy - 13; y++) for (let dx = -2; dx <= 2; dx++) if (Math.abs(dx) < 2 || y > y0) floor(cx + dx, y);
    for (const dx of [-3, 3]) for (const y of [y0 + 1, y0 + 4]) floor(cx + dx, y, P.COLUMN);
    for (const dx of [-6, 6]) L.put(cx + dx, y0 + 2, dx < 0 ? P.TABLET : P.TABLET2);

    // The Lantern, and its nine worlds, each somewhere on its ring
    L.put(cx, cy, P.SUN, discovery("The Orrery of Gloam", 20, "A working model of the Reach older than any ship in it, wound by the living mycelium beneath the floor. It has a socket for a tenth world, closest in, and the record in the side room says where that world went."));
    P.GLOBES_OF.forEach(([id], i) => {
      const ring = i + 2;
      const tiles = P.ringTiles(ring);
      const phase = rand(0, tiles.length - 1);
      const [dx, dy] = tiles[phase];
      L.put(cx + dx, cy + dy, o(`${P.GLOBE}/${id}`, { cx, cy, ring, phase }));
    });
    L.put(cx + 1, cy + 1, P.SOCKET);
    L.put(cx, cy - 11, marker("The Orrery", "science"));
    for (const [dx, dy] of [[-8, 8], [8, 8], [-8, -8], [8, -8]] as Pt[]) L.put(cx + dx, cy + dy, P.COLUMN);

    // West: the record. The lamp-makers read it here, and left what they read
    const w = cx - 16;
    L.put(w - 1, cy + 2, P.TABLET);
    L.put(w + 1, cy + 2, P.TABLET2);
    L.put(w - 1, cy - 2, P.TABLET2);
    L.put(w + 1, cy - 2, "/obj/structure/table/reinforced", P.LANTERN, paper("the stones, as Hesper read them", "<b>THE STONES BY THE BLACK HOUSE</b><br><i>set down by Hesper Tallow, who had it one word at a time over forty years</i><br><br>We came to an old lamp with ten worlds about it, and it was going out.<br>We are menders. We do not leave a lamp.<br>We asked the ten. Nine had only ground to give. The nearest had people, and the people said yes.<br>So there are nine; and the lamp burns.<br>It will burn low again. We have set a wheel to say when, and a root to turn the wheel, and a post on every world so that whoever comes will know the ground is spoken for.<br><i>When the notes come slow, look at which is nearest.</i><br><br>In the margin: <i>Nearest now is Saffra. There are people on Saffra.</i>"));
    L.put(w, cy, "/obj/structure/chair/wood", P.CAPS_VIOLET);
    // East: where whatever wound the wheel left its tools
    const e = cx + 16;
    L.put(e + 1, cy + 3, "/obj/structure/closet/crate/secure/loot");
    L.put(e, cy + 3, "/obj/structure/table/reinforced", P.KEY, o("/obj/item/stack/sheet/mineral/diamond", { amount: 4 }));
    L.put(e - 1, cy + 3, "/obj/structure/table/reinforced", o("/obj/item/stack/sheet/mineral/gold", { amount: 12 }), "/obj/item/stock_parts/cell/bluespace");
    L.put(e + 1, cy - 3, P.COCOONS[0]);
    L.put(e - 1, cy - 3, P.CAPS_TEAL, paper("last page of a field book", "Day 40-something. Ruo has stopped coming back to camp to sleep and I don't blame them, it is so <i>quiet</i> in here.<br><br>Put my palm on the outer ring at 21:00 and again at 21:00 and measured. It lost four seconds in a day. The stones by the door give the rate it is supposed to have. If I run it back at this rate it was right two hundred years ago. If I run it forward it stops in about thirty.<br><br>I don't know what it means when it stops. I think the root does. I think that's what it wants to tell us, and why it is so keen that somebody stay and listen.<br><br><i>O. Varga, Field Station Umbra</i>"));
    return [cx, y0];
  },
};

// ================= the sinkhole =================
const sink: Site = {
  id: "sink", w: 31, h: 31,
  build(L, x0, y0, R) {
    const { g } = L;
    const c: Pt = [x0 + 15, y0 + 15];
    const th = Math.atan2(R.from[1] - c[1], R.from[0] - c[0]);
    // Where each ledge is let down: never one below the other, so that the way winds
    const rings: [number, number][] = [[13.4, th], [9.2, th + 2.5], [5.1, th - 1.6]];
    L.openBox(x0 - 1, y0 - 1, x0 + 31, y0 + 31, 2);
    for (let dy = -15; dy <= 15; dy++) {
      for (let dx = -15; dx <= 15; dx++) {
        const d = Math.hypot(dx, dy);
        if (d > 14.6) continue;
        const [x, y] = [c[0] + dx, c[1] + dy];
        g.clearObjs(x, y);
        L.keep(x, y);
        const ring = rings.findIndex(([r]) => d >= r - 0.62 && d < r + 0.62);
        const level = d < 5.1 ? "c" : d < 9.2 ? "b" : "a";
        if (ring >= 0) {
          let da = Math.atan2(dy, dx) - rings[ring][1];
          da = Math.atan2(Math.sin(da), Math.cos(da));
          const gap = Math.abs(da) * rings[ring][0] < 1.6;
          if (gap) {
            g.setTurf(x, y, G(`sink_${level}`), piece(`sink${level}`, x, y));
            L.put(x, y, P.STEPS);
          } else g.setTurf(x, y, P.LEDGE);
        } else if (d < 13.6 && d >= 4.5) g.setTurf(x, y, G(`sink_${level}`), { ...piece(`sink${level}`, x, y), ...((x + 2 * y) % 5 === 0 ? { lightRange: 3, lightPower: level === "a" ? 0.34 : 0.46, lightColor: level === "a" ? "#7c9cff" : P.TEAL } : {}) });
      }
    }
    L.disc("pool", c[0] - 0.2, c[1] - 0.2, 3.1, 0.1);
    L.put(c[0], c[1], marker("The Bottom Stair", "fuel"), discovery("The Bottom Stair", 10, "Three ledges cut by hand into a natural sinkhole, with every strand of the mycelium running down them to one lit pool. What comes back up the strands is a pulse: this is the mainspring of something."));
    for (const [a, ob] of [[0.8, P.TABLET], [2.4, P.TABLET2], [3.9, P.TABLET], [5.5, P.TABLET2]] as [number, string][]) L.put(Math.round(c[0] + Math.cos(th + a) * 4), Math.round(c[1] + Math.sin(th + a) * 4), ob);
    for (let i = 0; i < 40; i++) {
      const a = i * 0.7 + 0.2;
      const [x, y] = [Math.round(c[0] + Math.cos(a) * (i % 2 ? 13.4 : 9.2)), Math.round(c[1] + Math.sin(a) * (i % 2 ? 13.4 : 9.2))];
      if (g.getTurf(x, y) === P.LEDGE && g.getTurf(x, y - 1)?.startsWith("/turf/open") && !g.objsAt(x, y - 1).length) g.add(x, y - 1, pick([P.LICHENS[0], P.LICHENS[0], P.SHELVES[0], P.LICHENS[1]]), { pixelY: 24 });
    }
    // What stands on the ledges
    const on = (r: number, a: number, ...objs: Obj[]) => {
      const [x, y] = [Math.round(c[0] + Math.cos(a) * r), Math.round(c[1] + Math.sin(a) * r)];
      if (g.getTurf(x, y)?.includes("gloam_sink") && !g.objsAt(x, y).length) L.put(x, y, ...objs);
    };
    on(11.3, th + 1.35, CRATE, "/obj/item/twohanded/required/kirbyplants/random", o("/obj/item/stack/sheet/mineral/silver", { amount: 10 }), P.LANTERN, "/obj/item/pickaxe");
    on(11.3, th + 1.55, P.MOSSBED);
    on(11.3, th + 1.75, paper("scratched on stem bark", "Down here you can feel the count in your knees. My brother says it is the wheel, I say it is the well, my aunt says those are one thing. She put her ear to the last stone and she cried. She won't say what it said.<br><br>She says: it said thank you."), "/obj/item/candle");
    on(11.3, th - 1.4, P.COCOONS[0]);
    on(7.1, th + 0.4, P.COCOONS[1], "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full");
    on(7.1, th - 0.4, "/obj/structure/closet/crate/engineering", o("/obj/item/stack/sheet/mineral/plasma", { amount: 25 }), o("/obj/item/stack/sheet/mineral/uranium", { amount: 8 }));
    on(7.1, th + 1.4, P.SNAIL);
    on(11.3, th + 3.1, P.SNAIL);
    on(11.3, th - 0.9, P.MOTHS[0]);
    // Ten strands of the mycelium come down over the ledges to the pool, and things grow thickest along them
    for (let i = 0; i < 10; i++) {
      const a = th + 0.314 + i * 0.628;
      for (const r of [12.3, 11, 8, 7]) on(r, a + (prob(50) ? 0.05 : -0.05), pick([...P.ROOTS, ...P.ROOTS, P.THREADS]));
      on(11.8, a + 0.17, pick([P.CAPS_TEAL, P.CAPS_VIOLET, P.CAPS_AMBER, P.CORALS[1], ...P.FERNS]));
      on(10.3, a - 0.2, pick([P.CAPS_TEAL, P.CAPS_VIOLET, P.CORALS[0], P.DRIFT, P.PUFFS, ...P.FERNS]));
      on(7.6, a + 0.28, pick([P.CAPS_TEAL, P.CAPS_TEAL, P.CAPS_VIOLET, P.CORALS[1], P.DRIFT, ...P.FERNS]));
    }
    const mouth = toward(c, R.from, 15);
    for (const s of [-0.16, 0.16]) {
      const [x, y] = [Math.round(c[0] + Math.cos(th + s) * 16), Math.round(c[1] + Math.sin(th + s) * 16)];
      if (g.getTurf(x, y) === LOAM) L.put(x, y, P.LAMPPOST);
    }
    return mouth;
  },
};

// ================= the grove =================
const grove: Site = {
  id: "grove", w: 27, h: 27,
  build(L, x0, y0, R) {
    const c: Pt = [x0 + 13, y0 + 13];
    const th = Math.atan2(R.from[1] - c[1], R.from[0] - c[0]);
    L.openBox(x0, y0, x0 + 26, y0 + 26, 2);
    // Threads run in to the middle from every side
    L.disc("web", c[0], c[1], 10.5, 0.3);
    for (let i = 0; i < 10; i++) for (let r = 9; r < 14; r++) L.disc("web", c[0] + Math.cos(th + 0.31 + i * 0.628) * r, c[1] + Math.sin(th + 0.31 + i * 0.628) * r, 1.5 - (r - 9) * 0.13, 0.1);
    L.disc("pool", c[0] - 0.2, c[1] - 0.2, 2.3, 0.1);
    for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) if (Math.hypot(dx, dy) < 12) L.keep(c[0] + dx, c[1] + dy, Math.hypot(dx, dy) < 10 ? 2 : 1);
    // Nine of them in a ring, and a gap where a tenth would be: that is the way in
    for (let i = 1; i <= 9; i++) {
      const a = th + (i / 10) * Math.PI * 2;
      const [x, y] = [Math.round(c[0] + Math.cos(a) * 8), Math.round(c[1] + Math.sin(a) * 8)];
      L.put(x, y, o(P.CHOIRS[Math.cos(a) > 0 ? 1 : 0], { note: i }));
    }
    const spot = (r: number, a: number, ...objs: Obj[]) => {
      const [x, y] = [Math.round(c[0] + Math.cos(th + a) * r), Math.round(c[1] + Math.sin(th + a) * r)];
      if (!L.g.objsAt(x, y).length) L.put(x, y, ...objs);
    };
    spot(4.2, 0, P.TABLET, discovery("The Choir Grove", 10, "Nine great caps in a ring sound nine notes in turn, and leave a rest exactly where a tenth would come. The interval is slowing, and has been for two hundred years."));
    for (let i = 0; i < 22; i++) spot(3.6 + (i % 4) * 1.6, i * 0.9 + 0.4, pick([P.CAPS_VIOLET, P.CAPS_VIOLET, P.THREADS, P.CORALS[1], ...P.ROOTS, P.DRIFT, P.FERNS[2]]));
    // Somebody was listening
    spot(5.6, 0.62, P.RECORDER);
    spot(5.4, 0.86, "/obj/structure/chair/stool", "/obj/item/taperecorder", "/obj/item/clothing/head/hardhat/orange");
    spot(6.4, 0.78, "/obj/structure/closet/crate/internals", "/obj/item/tank/internals/oxygen", FIELD_SCANNER, "/obj/item/reagent_containers/food/drinks/coffee", paper("transcript, grove, night 31", "<b>TRANSCRIPT, GROVE, NIGHT 31</b> <i>(I. Pell)</i><br><br>21:04 one. two. three. four. five. six. seven. eight. nine. [rest]<br>21:06 one. two. three. four. five. six. seven. eight. nine. [rest]<br>21:07 I hummed in the rest. I don't know why I did it. It was just such a well-shaped hole.<br>21:07 They stopped. All of them. For a full minute. Imre, I swear they were <i>listening</i>.<br>21:08 one. two. three. four. five. six. seven. eight. nine. [rest]<br>21:10 the rest is longer now. They're waiting for me to do it again.<br><br><i>There are eleven more pages. By the last they are only numbers, one to ten.</i>"));
    spot(6.5, 3.4, P.COCOONS[0], o("/obj/item/card/id", { registeredName: "I. Pell", assignment: "Acoustics" }));
    spot(3.4, 2.6, P.MOTHS[1]);
    spot(9.6, 1.9, P.MOTHS[1]);
    return toward(c, R.from, 11);
  },
};

// ================= the Table =================
const table: Site = {
  id: "table", w: 27, h: 26,
  build(L, x0, y0, R) {
    const { g } = L;
    L.openBox(x0, y0, x0 + 26, y0 + 25, 2);
    // The picture of the cap runs on into the loam round it, so it has to sit where the loam's picture begins
    const align = (v: number, m: number) => v + ((((m - v) % 4) + 4) % 4);
    const tx = align(x0 + 8, 0);
    const top = align(y0 + 11, 0);
    const [cx, cy] = [tx + 5, top - 5];
    for (let r = 0; r < 11; r++) {
      for (let c = 0; c < 11; c++) {
        const [x, y] = [tx + c, top - r];
        g.clearObjs(x, y);
        const d = Math.hypot(c - 5, r - 5);
        g.setTurf(x, y, G("table"), { iconState: `table_${c}_${r}`, ...(d < 5 && (c + 2 * r) % 5 === 0 ? { lightRange: 3, lightPower: 0.5, lightColor: "#8ce8e0" } : {}) });
        L.keep(x, y);
      }
    }
    L.keepBox(tx - 2, top - 12, tx + 12, top + 2, 0);
    L.put(cx, cy, marker("The Table", "food"), discovery("The Table", 5, "The cap of one mushroom, eleven paces across, down on its side of the world for the better part of a century and still putting out buttons. A person could live on it, and one did."));
    for (const [dx, dy, ob] of [[-3, 2, P.CAPS_AMBER], [3, -2, P.CAPS_TEAL], [-2, -3, P.CAPS_TEAL], [3, 3, P.CAPS_VIOLET], [-4, -1, P.CAPS_AMBER], [1, 4, P.CAPS_TEAL], [0, -4, P.FERNS[3]]] as [number, number, string][]) L.put(cx + dx, cy + dy, ob);
    L.put(cx + 2, cy + 1, TABLE, at("/obj/item/reagent_containers/glass/bowl", 0, 4), at("/obj/item/kitchen/knife", 9, 2));
    L.put(cx + 1, cy + 1, o("/obj/structure/chair/wood", { dir: EAST }));
    L.put(cx + 3, cy + 1, o("/obj/structure/chair/wood", { dir: WEST }), paper("set at the empty place", "I lay two places. I know how it looks.<br><br>Every so often one of the tall ones with the lamp comes to the edge of the light and stands there, and I say, you can come and sit if you leave your manners outside, and it goes away again. It has been years and neither of us has moved an inch on it."));
    // The stem it came off, hollowed out: Osk's house, at the north side of it
    const hx = cx - 4;
    const hy = top + 2;
    trunkHouse(L, hx, hy, [
      ".#######.",
      "##bmkvl##",
      "#c     f#",
      "#s     j#",
      "#t      #",
      "##  r  ##",
      ".###D###.",
    ], {
      b: P.MOSSBED, m: "/obj/structure/closet/cabinet", k: "/obj/structure/bookcase/random/fiction", v: P.VAT, l: P.BEDLAMPS, c: [CRATE, `${FOOD}/store/bread/plain`, P.CAP_TEAL, P.CAP_AMBER, "/obj/item/storage/bag/plants"], f: "/obj/structure/fireplace",
      s: "/obj/structure/chair/wood", j: [TABLE, at(P.JAR_AMBER, -4, 2), at(P.JAR_AMBER, 7, 4)], t: [TABLE, o(P.LANTERN, { on: true }), paper("Osk's daybook, the end of it", "<b>OSK'S DAYBOOK</b><br><br><i>Year 164.</i> Tarred folk came by, very polite, to put out the Mother. I said they would have to go round me. They are good children really. I taught two of them to swim. They went round to the slab instead and sat in their ship, and it has been quiet since.<br><br><i>Year 171.</i> Blue-coats from the company. They measure everything. I told them don't stay past forty nights, the root gets fond of people. They wrote it down.<br><br><i>Year 172.</i> Should have told them louder.<br><br><i>Year 173.</i> I have worked out what I would say, if anybody asked. Hesper is right that it is owed. The port is right that you don't pay it by turning the lights out on people. If the Lantern wants another world it can have an <u>empty</u> one, and there are nine to pick from, and that wants ships, and ships want a light to steer by.<br><br>So keep the light on, and <i>get on with it.</i> That's all. I'm going for a lie down on the Table.")], r: "/obj/item/clothing/suit/hooded/wintercoat", " ": [],
    }, P.HOME, "Osk's house");
    L.put(cx - 1, cy + 4, BONES, "/obj/item/clothing/under/homespun", P.LANTERN);
    for (const dx of [-3, 3]) L.put(cx + dx, top + 1, P.LAMPPOST);
    // What grazes round it, and what gives it shade
    for (const [dx, dy] of [[-8, -1], [-8, 2], [8, 0]] as Pt[]) if (L.inland(cx + dx, cy + dy, 6)) L.put(cx + dx, cy + dy, P.MOSSHORN);
    L.disc("moss", cx - 9, cy, 4.5, 0.3);
    L.disc("moss", cx + 9, cy, 4.5, 0.3);
    for (const [dx, dy, t] of [[-9, 6, P.PARASOLS[0]], [9, 7, P.PARASOLS[1]], [-10, -5, P.HONEYCAP], [9, -5, P.SKYLIGHTS[0]]] as [number, number, string][]) if (L.inland(cx + dx, cy + dy, 5)) L.put(cx + dx, cy + dy, t);
    return [cx, top - 11];
  },
};

// ================= Field Station Umbra =================
const camp: Site = {
  id: "camp", w: 31, h: 25,
  build(L, x0, y0) {
    const { g } = L;
    L.openBox(x0, y0, x0 + 30, y0 + 24, 2);
    L.disc("web", x0 + 15, y0 + 12, 12, 0.45, 1.3);
    const room = (turf: string, ...objs: Obj[]) => ({ turf, area: P.CAMP, clear: true, objs });
    const W = { turf: "/turf/closed/wall", area: P.CAMP, clear: true };
    const WIN = { turf: G("plating"), area: P.CAMP, clear: true, objs: ["/obj/effect/spawner/structure/window/reinforced"] };
    // The laboratory: two prefabricated modules bolted together. The far wall has been opened from the outside
    const lab = new Draft(g, x0 + 2, y0 + 14, [
      "#WW####WW##",
      "#____#____=",
      "#____#____,",
      "#____D____=",
      "#____#____#",
      "##D########",
    ], "Umbra's laboratory");
    lab.lay({ "#": W, W: WIN, _: room(G("white")), "=": { turf: LOAM, area: P.CAMP, clear: true, objs: ["/obj/structure/girder/displaced"] }, ",": { turf: LOAM, area: P.CAMP, clear: true, objs: [P.ROOTS[0]] }, D: room(G("white"), named("/obj/machinery/door/airlock/medical/glass", "Umbra Laboratory")) });
    const notes = paper("culture log, abridged", "<b>FIELD STATION UMBRA: CULTURE LOG</b><br><i>O. Varga, lead</i><br><br><u>Night 6.</u> Sample 1 took to the agar in an hour. It is the same organism as Sample 2, and Sample 2 is from eleven miles away.<br><u>Night 15.</u> There is only one sample. There has only ever been one sample. We are camped on it.<br><u>Night 22.</u> It responds to us. Not like a plant to light. Like a <i>room</i> does when you walk in.<br><u>Night 34.</u> Imre has a cap growing behind the ear. It doesn't hurt. Imre says to leave it.<br><u>Night 41.</u> Supply ship hailed. We said everything was fine. All of us said it, at the same time.<br><u>Night 46.</u> It doesn't want to hurt anybody. It has a very old message and nobody to give it to, and it has decided the trouble is that we keep <i>leaving</i>.");
    lab.lay({
      s: P.SAMPLES, t: ["/obj/structure/table/glass", "/obj/item/reagent_containers/glass/beaker/large"], T: ["/obj/structure/table/glass", notes, "/obj/item/pen"], m: "/obj/structure/closet/secure_closet/medical1", f: "/obj/structure/closet/crate/freezer", c: "/obj/structure/chair/office/light", k: P.COCOONS[0], x: P.CAPS_TEAL,
      g: P.GROWN, v: P.CAPS_VIOLET, d: discovery("Field Station Umbra", 5, "A Nanotrasen mycology team of four camped here for forty-six nights and told their supply ship that everything was fine. The growth in the laboratory shares its structure with every other sample ever taken on this world, and with the staff."), r: ["/obj/structure/rack", "/obj/item/storage/box/beakers", "/obj/item/healthanalyzer", "/obj/item/storage/firstaid/toxin"], C: ["/obj/structure/closet/crate/secure/loot"], w: P.ROOTS[1],
    }, [
      "           ",
      " ssTc rC x ",
      " d    w g  ",
      " t x    v x",
      " m f  k w  ",
      "           ",
    ], "the laboratory's furniture");
    // The generator shed
    const shed = new Draft(g, x0 + 22, y0 + 15, ["######", "#____#", "#____#", "##D###"], "Umbra's generator shed");
    shed.lay({ "#": W, _: room(G("plating")), D: room(G("plating"), named("/obj/machinery/door/airlock/engineering", "Umbra Power")) });
    shed.lay({ p: "/obj/machinery/power/port_gen/pacman", c: ["/obj/structure/closet/crate/engineering", o("/obj/item/stack/sheet/mineral/plasma", { amount: 15 }), "/obj/item/stack/cable_coil"], f: "/obj/structure/reagent_dispensers/fueltank", t: ["/obj/structure/closet/toolcloset"], x: P.CAPS_AMBER }, ["      ", " pfct ", "  x   ", "      "], "the shed's furniture");
    L.keepBox(x0 + 2, y0 + 14, x0 + 12, y0 + 19, 1);
    L.keepBox(x0 + 22, y0 + 15, x0 + 27, y0 + 18, 1);
    // The tents, the fire, and the table they ate at
    for (const [dx, dy, k] of [[5, 9, 1], [11, 10, 0], [19, 10, 1], [25, 9, 1]] as [number, number, number][]) L.put(x0 + dx, y0 + dy, P.TENTS[k]);
    L.put(x0 + 15, y0 + 7, "/obj/structure/bonfire");
    L.put(x0 + 13, y0 + 7, "/obj/structure/chair/stool", BONES, "/obj/item/clothing/under/rank/rnd/scientist");
    L.put(x0 + 17, y0 + 7, "/obj/structure/chair/stool", "/obj/item/reagent_containers/food/drinks/mug/coco");
    L.put(x0 + 15, y0 + 5, "/obj/structure/chair/stool", P.CAPS_TEAL);
    L.put(x0 + 21, y0 + 6, "/obj/structure/table", "/obj/item/storage/box/donkpockets", at("/obj/item/storage/firstaid/regular", 0, 8), "/obj/item/camera");
    L.put(x0 + 22, y0 + 6, "/obj/structure/table", "/obj/item/analyzer", at("/obj/item/gps", 5, 5), paper("duty rota", "<b>DUTY ROTA, UMBRA</b><br><br>Mon: Varga cooks. Pell listens.<br>Tue: Imre cooks. Pell listens.<br>Wed: Ruo cooks. Pell listens.<br>Thu: Pell listens.<br>Fri: we listen.<br>Sat: we listen.<br>Sun: <i>we</i>"));
    L.put(x0 + 14, y0 + 14, P.SAMPLES);
    L.put(x0 + 16, y0 + 14, "/obj/structure/closet/crate/internals", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/gas", "/obj/item/clothing/suit/bio_suit/general");
    L.put(x0 + 18, y0 + 15, "/obj/structure/reagent_dispensers/watertank");
    L.put(x0 + 14, y0 + 3, named("/obj/structure/sign/nanotrasen", "FIELD STATION UMBRA", "NANOTRASEN MYCOLOGY. FOUR STAFF. The four has been crossed out, and a one written in, and round the one a circle."));
    // The fence, where it still stands
    for (let dx = 1; dx <= 29; dx++) {
      if (Math.abs(dx - 15) <= 2) continue;
      const cut = (dx * 7) % 11 < 4;
      if (g.getTurf(x0 + dx, y0 + 2)?.startsWith("/turf/open") && !g.objsAt(x0 + dx, y0 + 2).length) L.put(x0 + dx, y0 + 2, cut ? pick([P.ROOTS[2], P.CAPS_VIOLET, "/obj/structure/fence/cut/large"]) : "/obj/structure/fence");
    }
    // And the staff
    for (const [dx, dy] of [[9, 6], [22, 12], [16, 11]] as Pt[]) L.put(x0 + dx, y0 + dy, P.GROWN);
    for (const [dx, dy] of [[7, 5], [24, 4], [4, 12], [27, 12], [20, 21], [15, 20], [28, 7]] as Pt[]) if (L.free(x0 + dx, y0 + dy)) L.put(x0 + dx, y0 + dy, pick([P.COCOONS[1], P.CAPS_VIOLET, P.THREADS, P.ROOTS[1], P.CORALS[1]]));
    for (const dx of [12, 18]) L.put(x0 + dx, y0 + 1, P.LAMPPOST);
    return [x0 + 15, y0 + 1];
  },
};

// ================= the Last Match =================
const hideout: Site = {
  id: "hideout", w: 31, h: 19,
  build(L, x0, y0, R) {
    const { g } = L;
    L.openBox(x0, y0, x0 + 30, y0 + 18, 2);
    const HULL = "/turf/closed/wall/mineral/plastitanium/nodiagonal";
    const room = (turf: string, ...objs: Obj[]) => ({ turf, area: P.HULL, clear: true, objs });
    const d = new Draft(g, x0 + 3, y0 + 5, [
      "...#####......########...",
      "..##bbb##,..###eeeeee##..",
      "###qbbbq#,,.#ggDeeeeee###",
      "Wcccq_qq#=,,=gg#eeeeeepnn",
      "Wccc____Dppppgg#eeeeeepnn",
      "Wccc____#pppggg#eeeeee###",
      "###hhhhh#=,,gggDeeeee##..",
      "..##hhh##,..=ggg######...",
      "...#####....###d##.......",
    ], "the Last Match");
    d.lay({
      "#": { turf: HULL, area: P.HULL, clear: true }, W: { turf: G("plating"), area: P.HULL, clear: true, objs: ["/obj/structure/grille/broken", "/obj/item/shard"] },
      b: room(G("pod")), c: room(G("dark")), q: room(G("pod")), h: room(G("pod")), _: room(G("pod")), p: { turf: G("plating"), turfVars: { iconState: "platingdmg1" }, area: P.HULL, clear: true }, g: room(G("plating")), e: room(G("plating")),
      n: { turf: LOAM, clear: true, objs: [] }, ",": { turf: LOAM, clear: true, objs: [] }, "=": { turf: G("plating"), area: P.HULL, clear: true, objs: ["/obj/structure/girder/displaced"] },
      D: room(G("dark"), named("/obj/structure/plasticflaps", "tarred curtain")), d: room(G("dark"), named("/obj/machinery/door/airlock/hatch", "The Last Match")),
    });
    const log = paper("the captain's log, such as it is", "<b>LAST MATCH</b><br><br>We came for the oldest lamp there is. Put that one out, they said, and the port will follow.<br><br>We came in dark, no running lights, as you do. Which is how we met the ridge.<br><br>Night 3. Walked to the village with tar. There she was. Vance sat down on the steps. Then the rest did. We came back with the tar still in the bucket.<br><br>Night 9. Went again. Same.<br><br>Night 20. Put out every lamp on the way between, so it would be easier. They come back. You tar them and they come back lit in a month. My grandmother's side never mentioned that.<br><br>Night 60. My grandmother's side came <i>from</i> here. There's a house with our sign on the wall and a list of thumbprints, and one's got her scar.<br><br>Night 61. I don't want to talk about it. Shoot at anything with a light.");
    d.lay({
      b: "/obj/structure/bed", B: ["/obj/structure/bed", "/obj/item/bedsheet/black"], l: "/obj/structure/closet/crate/secure/gear", k: ["/obj/structure/frame/computer"], K: "/obj/structure/chair/comfy/shuttle", t: [TABLE, log, "/obj/item/pen"], c: "/obj/structure/chair/stool", s: P.SNUFFER_SIGN,
      r: ["/obj/structure/rack", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/ammo_box/magazine/m10mm", "/obj/item/ammo_box/magazine/m10mm"], R: ["/obj/structure/rack", "/obj/item/clothing/suit/armor/vest", "/obj/item/melee/baton/cattleprod"], L: P.DEAD_LAMPS, W: P.WAKING_LAMPS, G: "/obj/structure/shell_rack/breacher", H: "/obj/structure/shell_rack/slug", M: ["/obj/structure/closet/crate/large"],
      $: ["/obj/structure/closet/crate/secure/loot"], T: ["/obj/structure/closet/crate", "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c500", o("/obj/item/stack/sheet/mineral/titanium", { amount: 20 })], "1": P.SNUFFERS[0], "2": P.SNUFFERS[1], E: [o("/obj/structure/shuttle/engine/heater", { dir: WEST })], P: [o("/obj/structure/shuttle/engine/propulsion/burst", { dir: WEST })],
      f: "/obj/structure/reagent_dispensers/fueltank", o: "/obj/effect/decal/cleanable/oil", x: "/obj/effect/decal/cleanable/blood/old", v: discovery("The Last Match", 5, "A Snuffer ship that came down in the dark because it was showing no lights. The crew's own log says that the first of the Snuffers were lamp-makers, and had their reasons."), O: P.CAPS_AMBER, y: ["/obj/item/reagent_containers/glass/bucket", "/obj/effect/decal/cleanable/oil"],
    }, [
      "                         ",
      "    Bbl        GG WL     ",
      "   s            o   L    ",
      " k   v       O      2 EP ",
      " kK 1 tc     o  T  o  EP ",
      " k   x           $       ",
      "        O    y  LW  M    ",
      "    rRW       f          ",
      "                         ",
    ], "what is aboard");
    L.keepBox(x0 + 3, y0 + 5, x0 + 27, y0 + 13, 1);
    // The furrow it made coming in, and what it knocked down
    for (let i = 0; i < 9; i++) for (const dy of [-1, 0, 1]) if (L.inland(x0 + 28 + i, y0 + 9 + dy, 5) && i < 3) L.keep(x0 + 28 + i, y0 + 9 + dy);
    for (const [dx, dy, ob] of [[29, 8, P.ROOTS[2]], [28, 12, P.TRUNKS[1]], [1, 14, P.HEARTHCAPS[0]], [27, 3, P.WAKING_LAMPS], [13, 3, P.LAMPPOST_OUT], [23, 3, P.LAMPPOST_BROKEN], [12, 15, P.CAPS_AMBER], [2, 7, "/obj/item/shard"]] as [number, number, string][]) if (g.getTurf(x0 + dx, y0 + dy) === LOAM) L.put(x0 + dx, y0 + dy, ob);
    // Outside: where they sit. The fire is banked under a lid
    L.put(x0 + 10, y0 + 2, "/obj/structure/bonfire/prelit");
    L.put(x0 + 8, y0 + 2, "/obj/structure/chair/stool", P.SNUFFERS[prob(50) ? 0 : 1]);
    L.put(x0 + 12, y0 + 2, "/obj/structure/chair/stool", "/obj/item/reagent_containers/food/drinks/bottle/vodka");
    void R;
    return [x0 + 18, y0 + 3];
  },
};

// ================= the Larder =================
const larder: Site = {
  id: "larder", w: 27, h: 23,
  build(L, x0, y0, R) {
    const { g, seed } = L;
    const c: Pt = [x0 + 13, y0 + 12];
    L.openBox(x0, y0, x0 + 26, y0 + 22, 1);
    // A hill of rock with three rooms in it, one opening off another
    const rooms: [number, number, number, number][] = [[c[0], c[1] - 3, 5.4, 3.6], [c[0] - 6, c[1] + 4, 3.8, 3.2], [c[0] + 5, c[1] + 4, 4.6, 3.4]];
    for (let y = y0 + 1; y <= y0 + 22; y++) {
      for (let x = x0; x <= x0 + 26; x++) {
        const n = (fbm(x, y, 4, seed + 400) - 0.5) * 0.55;
        const hill = Math.hypot((x - c[0]) / 13, (y - c[1]) / 10.4) + n * 0.5;
        if (hill > 1 || !L.inland(x, y)) continue;
        g.clearObjs(x, y);
        L.keep(x, y);
        const inside = rooms.some(([rx, ry, w, h]) => Math.hypot((x - rx) / w, (y - ry) / h) + n < 1);
        g.setArea(x, y, P.LARDER);
        g.setTurf(x, y, inside ? LOAM : ROCK("gloam"));
      }
    }
    const cut = (a: Pt, b: Pt, r: number) => {
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2);
      for (let i = 0; i <= n; i++) L.open(Math.round(a[0] + ((b[0] - a[0]) * i) / n), Math.round(a[1] + ((b[1] - a[1]) * i) / n), r);
    };
    cut([c[0], y0], [c[0], c[1] - 3], 1.2);
    cut([c[0], c[1] - 3], [c[0] - 6, c[1] + 4], 1.1);
    cut([c[0], c[1] - 2], [c[0] + 5, c[1] + 4], 1.1);
    const inRoom = (k: number, dx: number, dy: number, ...objs: Obj[]) => {
      const [x, y] = [rooms[k][0] + dx, rooms[k][1] + dy];
      if (g.getTurf(x, y) === LOAM && !g.objsAt(x, y).length) L.put(x, y, ...objs);
    };
    L.disc("web", rooms[1][0], rooms[1][1], 3.4, 0.2);
    L.disc("web", rooms[2][0], rooms[2][1], 4, 0.2);
    // The first room: what you can see from outside
    inRoom(0, 0, 1, o(P.LANTERN, { on: true }), BONES);
    inRoom(0, -3, 0, P.COCOONS[0]);
    inRoom(0, 3, 1, P.COCOONS[0]);
    inRoom(0, 2, -1, P.STALKER);
    inRoom(0, -2, -2, P.CORALS[0]);
    inRoom(0, 4, -1, P.ROOTS[0]);
    // West: the shrouds, side by side
    for (const [dx, dy, k] of [[-2, 1, 1], [-2, 0, 1], [-2, -1, 1], [0, 2, 0], [2, 1, 1]] as [number, number, number][]) inRoom(1, dx, dy, P.COCOONS[k], ...(prob(50) ? [pick(["/obj/item/storage/belt/utility/full", "/obj/item/clothing/suit/armor/vest", "/obj/item/storage/firstaid/regular", "/obj/item/stack/spacecash/c500", "/obj/item/card/id"])] : []));
    inRoom(1, 0, 0, discovery("The Larder", 5, "A wickstalker den, with its stores laid down in rows and wrapped in living thread. The animals carry a cultivated strain of lamp culture: something, once, bred them to bring people in out of the dark."), paper("last entries", "I have been here two days, I think. I'm not dead, I've been <i>put by</i>.<br><br>Things I know about them now:<br>- They can't see. They feel the light on their faces like we feel the sun, and they don't like it.<br>- Four steps from a good lamp they stop. Every time.<br>- Hit them and they forget all about it, so don't.<br>- There is a collar on the big one. An old bronze collar, grown right in. <i>Somebody used to send these out to fetch lost children home.</i><br><br>My lantern's by the door where I dropped it. It's still on. I can see it from here."));
    inRoom(1, 1, -1, P.CAPS_VIOLET);
    // East: the big one's
    inRoom(2, 1, 0, o(P.STALKER, { name: "collared wickstalker", desc: "Bigger than the others and grey at the joints, with a bronze collar grown into its neck. It holds its lamp very steady.", maxHealth: 230, health: 230, lightRange: 3 }));
    inRoom(2, -1, 1, "/obj/structure/closet/crate/secure/loot");
    inRoom(2, 0, 2, CRATE, o("/obj/item/stack/sheet/mineral/gold", { amount: 10 }), o("/obj/item/stack/sheet/mineral/diamond", { amount: 2 }), "/obj/item/gun/energy/e_gun", "/obj/item/twohanded/spear");
    inRoom(2, 3, 1, BONES, "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva");
    inRoom(2, 3, -1, P.HEARTHCAPS[0]);
    inRoom(2, -2, -1, P.ROOTS[2]);
    // The bait: honey caps by the door, and one good lamp
    for (const [dx, dy, ob] of [[-3, 0, P.CAPS_AMBER], [3, 1, P.CAPS_AMBER], [-4, 1, BONES], [4, 0, P.SNARE], [2, -1, P.SNARE]] as [number, number, string][]) if (L.inland(c[0] + dx, y0 + dy) && g.getTurf(c[0] + dx, y0 + dy) === LOAM) L.put(c[0] + dx, y0 + dy, ob);
    void R;
    return [c[0], y0];
  },
};

export const SITES: Site[] = [orrery, sink, grove, table, camp, hideout, larder];
void [NORTH, SOUTH, OUT, PLANET_SIZE, grain, objsOf];
