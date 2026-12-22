// What people have left about the Dandelion in forty years (a departure, docs/2026-12-21-frontier.md): the middles of
// the rooms that work goes on in. The hold's bays, the gun crews' tables, the things that were put down for a minute.
import { THINGS } from "../candlewick_parts";
import { FR, NOTE, at, crate, many, mug, o, table, tea, type Obj } from "./common";
import type { Keel } from "./kit";

const stool = "/obj/structure/chair/stool";
const pylon = "/obj/structure/coolant_pylon";
const boots = "/obj/item/clothing/shoes/workboots";
const wood50 = "/obj/item/stack/sheet/mineral/wood/fifty";
const glass50 = "/obj/item/stack/sheet/glass/fifty";
const metal50 = "/obj/item/stack/sheet/metal/fifty";

export function dress(D: Keel) {
  const stand = (c: number, r: number, ...objs: Obj[]) => {
    if (D.wall(c, r) || D.space(c, r) || D.busy(c, r)) throw new Error(`the Dandelion: something already stands at ${c},${r}`);
    D.put(c, r, ...objs);
  };

  // ================= the gun decks =================
  stand(24, 13, table, at("/obj/item/weldingtool", -5, 4), NOTE("bow battery bets", "<b>Which goes off first, in a scrap:</b><br>Good Morning - 6<br>Good Night - 5<br>The kettle - 9"));
  stand(23, 16, ...crate("shell cases, empty, polished", "/obj/item/stack/rods/fifty"));
  stand(20, 16, "/obj/structure/target_stake");
  stand(87, 13, table, at(mug, -5, 4), at("/obj/item/toy/cards/deck", 6, 3));
  stand(87, 14, stool);
  stand(88, 16, ...crate("wadding (quilts, retired)", ...many("/obj/item/bedsheet", 3)));
  stand(91, 16, "/obj/structure/target_stake");
  stand(9, 76, pylon), stand(12, 77, table, at("/obj/item/multitool", 5, 5), NOTE("beam log, port", "Warm-up: 58 seconds. Record: 51.<br>Whistle: B flat.<br><br><b>Kettle Cup: PORT 19, STARBOARD 19.</b>"));
  stand(12, 78, stool);
  stand(102, 76, pylon), stand(99, 77, table, at("/obj/item/analyzer", 5, 5), NOTE("beam log, starboard", "Warm-up: 57 seconds. Record: 50.<br>Whistle: B. A proper B.<br><br><b>Port says 51 is a record. Port has a slow clock.</b>"));
  stand(99, 78, stool);

  // ================= the works =================
  stand(94, 88, table, at("/obj/item/storage/toolbox/electrical", 0, 5));
  stand(95, 88, table, NOTE("on the generators", "The big one hums. The small one hums back.<br><br>If they stop taking turns, fetch somebody. If they <b>harmonise</b>, fetch everybody."));
  stand(94, 89, stool);
  stand(98, 87, ...crate("fuses, sorted", "/obj/item/stack/cable_coil"));
  stand(97, 87, ...crate("fuses, not sorted", "/obj/item/stack/cable_coil"));
  stand(52, 157, pylon), stand(58, 157, pylon), stand(52, 161, pylon), stand(58, 161, pylon);
  stand(61, 158, table, at(tea, 0, 4)), stand(61, 159, stool);
  stand(68, 158, table, at("/obj/item/storage/toolbox/electrical", 0, 5));
  stand(69, 158, table, at("/obj/item/multitool", -5, 4), NOTE("half a robot", "Its name is going to be Gerald as well.<br><br>We are running out of names. Nobody is naming the <i>baby</i> Gerald."));
  stand(69, 159, stool), stand(70, 158, "/obj/structure/girder");
  stand(42, 157, "/obj/structure/algae_tank"), stand(42, 159, "/obj/structure/algae_tank");
  stand(43, 158, table, NOTE("algae rota", "Stir it. Compliment it. Do <b>not</b> name it.<br><br><i>Its name is Gerald.</i>"));

  // ================= the great hold: a colony, in the order it was thought of =================
  const bay = (kind: string) => (name: string, ...objs: Obj[]): Obj[] => [o(`/obj/structure/closet/crate${kind}`, { name }), ...objs];
  const [b, l, w] = [bay(""), bay("/large"), bay("/wooden")];
  type Row = (Obj[] | null)[];
  const port: Row[] = [
    [l("windows, with curtains", glass50, glass50), l("a bridge, short", metal50, "/obj/item/stack/rods/fifty"), null, w("fence, one mile", wood50), w("fence, the other mile", wood50), l("a well (bring your own hole)", metal50)],
    [l("more windows", glass50), b("paint: blue, green, and the yellow nobody ordered", ...many("/obj/item/toy/crayon/yellow", 3)), null, w("boots, left", ...many(boots, 2)), w("boots, right", ...many(boots, 2)), l("chimneys", metal50)],
    [],
    [b("lamps for a street", ...many("/obj/item/flashlight/lantern", 4)), b("nails", "/obj/item/stack/rods/fifty"), null, l("a mill, minus the river", wood50, metal50), b("saws, axes, second thoughts", ...many("/obj/item/hatchet", 3)), l("bricks", metal50)],
    [[THINGS.cask], [THINGS.cask], null, l("a bandstand, small", wood50), [THINGS.rope], [THINGS.pots]],
  ];
  const starboard: Row[] = [
    [b("beehive frames", wood50), w("fishing nets, for when there is a sea", "/obj/item/stack/cable_coil"), null, b("a library, light reading", ...many("/obj/item/book/random", 3)), b("a library, heavy reading", ...many("/obj/item/book/random", 3)), [THINGS.cloth]],
    [w("three clocks, all arguing", metal50), w("chess sets, and one queen, spare", "/obj/item/toy/figure"), null, b("blankets", ...many("/obj/item/bedsheet", 4)), b("spare blankets", ...many("/obj/item/bedsheet", 4)), [THINGS.cloth]],
    [],
    [b("tents, dry", "/obj/item/survivalcapsule"), b("tents, damp", "/obj/item/survivalcapsule"), null, [THINGS.pots], b("air, bottled, for emergencies", ...many("/obj/item/tank/internals/oxygen", 3), ...many("/obj/item/clothing/mask/gas", 3)), b("lifejackets (see: sea)", ...many("/obj/item/clothing/suit/hooded/wintercoat", 2))],
    [[THINGS.pots], [THINGS.rope], null, w("one grand piano (kindly do not stack)", wood50), b("spare Barneys (it is just hats)", ...many("/obj/item/clothing/head/fedora", 3)), b("this end up", glass50)],
  ];
  for (const [c0, rows] of [[47, port], [59, starboard]] as const) {
    D.stripes(c0, 141, c0 + 5, 145, "white");
    rows.forEach((row, i) => row.forEach((objs, j) => objs && stand(c0 + j, 141 + i, ...objs)));
  }
}
