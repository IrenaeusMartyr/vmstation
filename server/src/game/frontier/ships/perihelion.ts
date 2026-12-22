// NTV Perihelion, Nanotrasen's survey cruiser and flagship in the Reach (a departure, docs/2026-12-21-frontier.md):
// a company laboratory with a warship folded underneath it. The bow is one large window with the survey lab behind it;
// the bridge looks out through the lab, because the Survey Division had the drawings first. Under the bridge a blue
// carpeted promenade shows visitors what the company has found; below that the wards, the asset protection office and
// a boarding bay, the gun decks either side of the mess and the bunks, the hold, and engineering across the stern.
//
// Her docking port is amidships. Sprites: tools/scripts/art/make_frontier_nanotrasen_icons.py.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { MapJson } from "../../../engine/world";
import { defineType } from "../../../engine/typetree";
import { HELM } from "../../overmap/helm";
import { FUEL_PORT } from "../../overmap/engines";
import { PORT, SHIP_TEMPLATES } from "../../overmap/ships";
import { Draft, at, bulb, light, many, mount, named, o, paper, type Mark, type Mount, type Obj } from "../../overmap/drafting";
import type { Legend } from "../../overmap/planet_builder";
import { shipAccess } from "../access";
import type { PostId } from "../factions";
import * as FR from "../parts";

const NAME = "NTV Perihelion";
const AREA = "/area/shuttle/perihelion";
export const A = shipAccess("nanotrasen");

const DECK = (id: string, name: string) => {
  const type = `${AREA}/${id}`;
  defineType(type, AREA, { name: `${NAME}: ${name}`, canSmoothWithAreas: AREA });
  return type;
};
defineType(AREA, "/area/shuttle", { name: `${NAME}: Promenade`, requiresPower: true, canSmoothWithAreas: AREA });
const K = {
  spine: AREA,
  lab: DECK("lab", "Survey Laboratory"),
  bridge: DECK("bridge", "Bridge"),
  command: DECK("command", "Command Deck"),
  medical: DECK("medical", "Medical"),
  security: DECK("security", "Asset Protection"),
  guns: DECK("guns", "Gun Decks"),
  mess: DECK("mess", "Mess and Hydroponics"),
  crew: DECK("crew", "Crew Quarters"),
  hold: DECK("hold", "Hold"),
  engineering: DECK("engineering", "Engineering"),
};

// ---- what the Survey Division furnishes its ships with ----
export const NT_ICONS = "icons/vm/space/fr_nanotrasen";
const FIT = "/obj/structure/survey_fitting";
defineType(FIT, "/obj/structure", { name: "survey fitting", desc: "Company property.", icon: NT_ICONS, iconState: "plinth", anchored: true, density: true, maxIntegrity: 150 });
const fitting = (id: string, name: string, desc: string, vars: Record<string, unknown> = {}) => {
  defineType(`${FIT}/${id}`, FIT, { name, desc, iconState: id, ...vars });
  return `${FIT}/${id}`;
};
const TELESCOPE = fitting("telescope", "survey telescope", "A brass and white enamel refractor on a pillar. It can read a flag on the ground from orbit. The eyepiece has been polished by a great many eyebrows.");
const SPECTROGRAPH = fitting("spectrograph", "spectrograph", "It takes the light off a world and says what the world is made of. It has never been wrong and has never once been thanked.", { lightRange: 1, lightPower: 0.5, lightColor: "#b48cff" });
const CORES = fitting("core_rack", "core rack", "Rock cores in numbered trays, each one a kilometre of somebody's planet the width of a wrist.");
const PLINTH = fitting("plinth", "plinth", "A white plinth with a brass plate. The plate says RESERVED.");
const REGISTER = fitting("register", "register of claims", "A book the size of a door, open on a lectern: everything the Survey Division has ever filed, in ink, because ink holds up in court. The last page used is headed THE LANTERN REACH. It has eight lines ruled on it.");
const SAMPLES = fitting("sample_fridge", "sample refrigerator", "Eleven shelves of labelled jars. A notice on the door says that food stored here will be catalogued.", { lightRange: 1, lightPower: 0.4, lightColor: "#bfe6ff" });
const CASE_SHELL = fitting("case_shell", "specimen case", "A spiral shell as long as a forearm, from the tide flats of Merrow. THE COMPANY'S FIRST CLAIM IN THE REACH, says the card. Somebody has added: pending.");
const CASE_LEAF = fitting("case_leaf", "specimen case", "A pressed leaf from Verdance, still green after nine years under glass. Nobody has been able to say why, and there have been meetings.");
const CASE_CRYSTAL = fitting("case_crystal", "specimen case", "Plasma crystal, Vesper IX. DO NOT TAP, says the card, in four languages.", { lightRange: 1, lightPower: 0.6, lightColor: "#c58bff" });
const CASE_TABLET = fitting("case_tablet", "specimen case", "A piece of grey stone with four circles cut in it round a fifth. The card has been left blank. It has been left blank by three different curators.");
const sign = (id: string, name: string, desc: string) => {
  defineType(`/obj/structure/sign/survey_${id}`, "/obj/structure/sign", { name, desc, icon: NT_ICONS, iconState: id });
  return `/obj/structure/sign/survey_${id}`;
};
const BANNER = sign("banner", "Survey Division banner", "Company blue and white, with the ship's sun at its nearest. Underneath: FIRST TO FILE.");
const PLAQUE = sign("plaque", "commissioning plaque", "NTV PERIHELION. Laid down for the survey of the Lantern Reach. She is named for the point of an orbit nearest the fire.");
const POSTER_FILE = sign("poster_file", "company poster", "IF IT ISN'T FILED, IT ISN'T FOUND.");
const POSTER_SMILE = sign("poster_smile", "company poster", "A SMILE IS A UNIFORM ITEM. Below it, a drawing of one being issued.");
const POSTER_SIGN = sign("poster_sign", "company poster", "HAVE YOU SIGNED FOR IT?");
/** Used by the Footnote too */
export const NT_SIGNS = { BANNER, PLAQUE, POSTER_FILE, POSTER_SMILE, POSTER_SIGN };
const BUNK = "/obj/structure/bed/survey_bunk";
defineType(BUNK, "/obj/structure/bed", { name: "crew bunk", desc: "A white shell with a mattress in it, a reading lamp, and a drawer that belongs to whoever is off shift.", icon: NT_ICONS, iconState: "bunk" });
export const NT_BUNK = BUNK;
const SEAL = "/obj/effect/turf_decal/survey_seal";
for (let i = 0; i < 9; i++) defineType(`${SEAL}/t${i}`, "/obj/effect/turf_decal", { icon: NT_ICONS, iconState: `seal_${i}` });
const RUNNER = "/obj/effect/turf_decal/survey_runner";
for (let i = 0; i < 16; i++) defineType(`${RUNNER}/m${i}`, "/obj/effect/turf_decal", { icon: NT_ICONS, iconState: `runner_${i}` });
/** Lays company blue carpet on these tiles, its white edge wherever the next tile hasn't any */
export function layRunner(D: Draft, tiles: Set<string>) {
  for (const k of tiles) {
    const [c, r] = k.split(",").map(Number);
    let m = 15;
    for (const [bit, dc, dr] of [[1, 0, -1], [2, 0, 1], [4, 1, 0], [8, -1, 0]]) if (tiles.has(`${c + dc},${r + dr}`)) m &= ~bit;
    D.put(c, r, `${RUNNER}/m${m}`);
  }
}

// ---- how a ship's rooms are filled, for both of the company's ships ----
export const table = "/obj/structure/table/reinforced";
export const glass = "/obj/structure/table/glass";
export const wood = "/obj/structure/table/wood";
export const rack = "/obj/structure/rack";
export const plant = "/obj/item/twohanded/required/kirbyplants/random";
export const seat = (dir: number, name?: string) => o("/obj/structure/chair/comfy/shuttle", name ? { dir, name } : { dir });
export const stool = (dir: number) => o("/obj/structure/chair/office/light", { dir });
export const comp = (type: string, name: string, dir = SOUTH) => o(`/obj/machinery/computer/${type}`, { name, dir });
export const crate = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate", { name }), ...objs];
export const big = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate/large", { name }), ...objs];
export const sheets = (type: string, amount: number) => o(type, { amount });
export const door = (type: string, name: string, ...access: number[]): Obj[] => [o(`/obj/machinery/door/airlock/${type}`, access.length ? { name, reqAccess: access } : { name }), "/obj/machinery/door/firedoor"];
export const locker = (name: string, access: number, look: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/secure_closet", { name, reqAccess: [access], iconState: look }), ...objs];
export const lock = (name: string, inward: number): Obj[] => [o("/obj/machinery/door/airlock/external", { name, reqAccess: [A.crew] }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: inward })];
export const start = (post: PostId) => o(FR.CREW_START, { post });
export const FLAG = "/obj/item/claim_flag/nanotrasen";
export const PLASMA = "/obj/item/stack/sheet/mineral/plasma";
export const VENT = "/obj/machinery/atmospherics/components/unary/vent_pump/on";
export const SCRUBBER = "/obj/machinery/atmospherics/components/unary/vent_scrubber/on/layer1";
export const OUTLET = "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer1";
export const TANK = "/obj/machinery/atmospherics/components/unary/tank/air";
export const HEATER: Obj[] = ["/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })];

/** A drawing whose rooms are each filled from a small layer of their own, its corner at a column and row of the plan */
export class Rooms {
  constructor(readonly D: Draft, readonly what: string) {}
  private pad(c0: number, r0: number, rows: string[]) {
    const out = Array.from({ length: this.D.h }, () => " ".repeat(this.D.w));
    rows.forEach((row, i) => {
      out[r0 + i] = (" ".repeat(c0) + row).padEnd(this.D.w);
    });
    return out;
  }
  room(what: string, c0: number, r0: number, legend: Record<string, Mark>, ...rows: string[]): this {
    this.D.lay(legend, this.pad(c0, r0, rows), what);
    return this;
  }
  /** One decal where the rows have a mark */
  mark(type: string, vars: Record<string, unknown> | undefined, c0: number, r0: number, ...rows: string[]): this {
    this.D.decal("x", this.pad(c0, r0, rows), type, vars);
    return this;
  }
  stripes(kind: string, c0: number, r0: number, ...rows: string[]): this {
    this.D.stripes("x", this.pad(c0, r0, rows), kind);
    return this;
  }
  /** A fitting at each of these tiles, on the wall to that side */
  hang(m: (side: number) => Mount, side: number, ...tiles: [number, number][]): this {
    for (const [c, r] of tiles) this.D.hang({ x: m(side) }, this.pad(c, r, ["x"]), `${this.what}: ${m(side).type}`);
    return this;
  }
}
/** A layer drawn by its lines, for pipes and cables */
export class Lines {
  private g: string[][];
  constructor(w: number, h: number) {
    this.g = Array.from({ length: h }, () => new Array<string>(w).fill(" "));
  }
  h(c0: number, c1: number, r: number): this {
    for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) this.g[r][c] = "-";
    return this;
  }
  v(c: number, r0: number, r1: number): this {
    for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) this.g[r][c] = "-";
    return this;
  }
  dot(ch: string, ...tiles: [number, number][]): this {
    for (const [c, r] of tiles) this.g[r][c] = ch;
    return this;
  }
  rows(): string[] {
    return this.g.map((r) => r.join(""));
  }
}
/** The waste pipes run on the lower layer, so that the two mains may cross */
export function scrubberPipes(D: Draft, rows: string[]) {
  const before = new Set<unknown>();
  for (const list of D.g.objs.values()) for (const a of list) before.add(a);
  D.pipes(rows, { s: SCRUBBER, O: OUTLET }, { colour: "scrubbers" });
  for (const list of D.g.objs.values()) for (const a of list) if (!before.has(a) && a.type.startsWith("/obj/machinery/atmospherics/pipe/")) a.type += "/layer1";
}
export const F = {
  light: (s: number) => light(s),
  bulb: (s: number) => bulb(s),
  alarm: (s: number) => mount("/obj/machinery/airalarm/all_access", "alarm", undefined, s),
  fire: (s: number) => mount("/obj/machinery/firealarm", "fire", undefined, s),
  apc: (s: number) => mount("/obj/machinery/power/apc", "apc", undefined, s),
  cabinet: (s: number) => mount("/obj/structure/extinguisher_cabinet", "cabinet", undefined, s),
  intercom: (s: number) => mount("/obj/item/radio/intercom", "intercom", undefined, s),
  sign: (type: string) => (s: number) => mount(type, "sign", undefined, s),
};
export const pipe = (D: Draft) => new Lines(D.w, D.h);

// ---- what her crew have written down ----
const ORDERS = "<center><b>NANOTRASEN SURVEY DIVISION</b><br>SAILING ORDERS, NTV PERIHELION</center><br>You will proceed to the Lantern Reach and survey it. For the avoidance of doubt, <i>survey</i> means: find what is there, write it down, plant the company's flag beside it, and be there when somebody objects.<br><br>Three other parties are known to be in the Reach. None has filed. <b>A claim that is not filed is an opinion.</b><br><br>You carry two cannon and two beam projectors. They are described in the public accounts as <i>range-finding equipment</i>. Please find the range.<br><br><i>First to file.</i>";
const WATCH_BILL = "<b>Helm:</b> coasting is free. Lifting off a world costs three times what leaving a dock does. Do not put her down on anything you haven't looked at; she is forty-five metres across and most clearings aren't.<br><b>Sensors:</b> survey each world from orbit before anyone goes down. It counts, and it is warmer.<br><b>Fire control:</b> say which side. Both gun decks answer the intercom at once otherwise.<br><b>Everyone:</b> the lab is in front of us. That is glass. We did ask.";
const SIGNALS = "<b>Candlewick:</b> prices, then weather, then prices.<br><b>The Dandelion</b> (Free Colonies): polite. Asked us how long we had been here. Told them nine years. They went quiet for a while.<br><b>The Empire:</b> challenged us to name our sun. Legal is drafting a reply.<br><b>The Syndicate:</b> offered to buy the ship. Offered again. Sent an invoice for the offer.<br><br><b>Unattributed, once a day, from each marked world, under the noise:</b> four tones, a gap, then a fifth. I have checked it isn't us. I have checked it isn't Candlewick. It is a little earlier each day.";
const REGISTRY_NOTE = "<b>To file a claim</b> a flag has to be standing on a world, in a marker for preference, and it has to still be standing when they come to check.<br><br>The company did not make the markers. Nobody has said so to Head Office, who believe we did, and have sent a bill for them.<br><br>The steel has no maker's name, no rust and no seams. The socket fits our flagstaff. It also fits the Empire's, the Syndicate's and the Colonies', and all four of those are different sizes.";
const CAPTAIN = "<b>Private log.</b><br><br>Head Office asks for a forecast. I have written <i>eight worlds by the end of the quarter</i>, as one does.<br><br>The previous survey ship was the <i>Aphelion</i>. Nobody aboard mentions her, and the crew are too polite to ask why the promenade has a card saying nine years on it when we have been here for one month. She filed one claim, sent home four crates, and the last thing in her log is a drawing: four circles round a fifth, and an arrow to the middle one marked <b>us?</b><br><br>I have the drawing in my safe. I have told the mate it is a doodle.";
const REVIEW = "<b>Performance review: the ship's company</b><br><br><b>Helm:</b> exceeds expectations, and on one occasion the pad.<br><b>Fire control:</b> meets expectations. Loudly.<br><b>Systems:</b> asks for parts. Gets a form. Has begun returning the form filled in with a drawing of the part.<br><b>Medical:</b> one of them hums during surgery. Patients have asked that it continue.<br><b>Field science:</b> must be reminded that the company's interest in lichen has a ceiling.<br><b>Asset protection:</b> consider themselves assets. Correct.<br><b>Associates:</b> six good people I would not trade for the other three ships.";
const LAB_NOTES = "<b>Pillars.</b> One on each world, always the same: four circles cut round a fifth.<br><br>I assumed a picture of a star with planets. But there are eight worlds, not four. So: four <i>what</i>?<br><br>I laid the pillars' bearings on the chart last night. Each faces a point in space with nothing in it. The <b>same</b> point, if you allow for how the worlds have moved, and you have to allow for about eleven thousand years.<br><br>I have asked the bridge to take us past it. The bridge has asked me what I will be putting it down as. I said <i>the middle one</i>.";
const LAB_RULES = "<b>Field scanners:</b> four, in the rack. They tick faster near anything nobody has logged. Get within two paces and use the scanner on it. The first ship to log a thing is the one that found it, forever.<br><br><b>Bring back:</b> rock, water, leaves, notes.<br><b>Do not bring back:</b> eggs. We have had this conversation.";
const ARTEFACTS = "<b>Store register</b><br>1. Crystal, Vesper IX. Warm. Kept away from 3.<br>2. Tablet, four circles. No tool marks at any magnification.<br>3. Core, Saffra, 900 metres. There is a <b>floor</b> in it.<br>4. <i>Crossed out.</i><br>5. Bell, Isenmark. Do not ring. We rang it. 4 rang back.<br>6. Empty plinth. The label was here when we opened the crate from the Aphelion. It says <i>the fifth</i>.";
const SURGERY = "<b>Before you cut:</b> gloves, mask, the right patient.<br><b>While you cut:</b> somebody hold the lamp.<br><b>After:</b> count the tools. Then count them again, aloud, in front of a witness. It is on the form because of the Aphelion's quartermaster, who is perfectly well and sets off doors.";
const PROTECTION = "<b>ASSET PROTECTION: STANDING ORDERS</b><br><br><b>One.</b> People first, samples second, ship third. The company's printed version has these in another order. Ours is on the wall.<br><b>Two.</b> Nobody goes down alone.<br><b>Three.</b> The boarding pod seats four and goes one way. Drop their shields first or you will be four very surprised people in a tin.<br><b>Four.</b> Prisoners get a blanket, a meal and a receipt.<br><b>Five.</b> We do not shoot first at anyone who is reading a form.";
const GUN_DRILL = "<b>The drill</b><br>1. Open the breech.<br>2. Shell in. Point goes <b>outwards</b>.<br>3. Close the breech and take your hands with you.<br>4. Stand clear of the red line and say READY into the intercom.<br><br><b>Slugs</b> for the hull, <b>breachers</b> to let the air out, <b>ion</b> to stop the lights. The projector eats power, not shells: brings shields down, tickles hulls.<br><br>These are range-finding equipment. The range is <b>theirs</b>.";
const MENU = "<b>MESS, THIS WEEK</b><br>Monday: soup.<br>Tuesday: soup, reviewed.<br>Wednesday: whatever Hydroponics can spare.<br>Thursday: donk-pockets and an apology.<br>Friday: soup, following feedback.<br><br><i>Suggestions go in the box. The box is the disposal unit's friend.</i>";
const GARDEN = "Seed is in the crate. Plant what feeds people first, what smells nice second.<br><br>The cutting from Verdance is in tray two. It does not need water. It does not need light. It turns to face the hull a little further round each day. I have been turning it back. <b>Stop turning it back</b>: I plotted it, and it points at the same place as the pillars.";
const BUNKS = "<b>BUNK RULES</b><br>Ten bunks, twenty-one of us. Work it out like adults.<br>Lamp off at the bell. Boots off always.<br>Whoever is drawing circles on the wall above bunk four: we have painted over it twice. It's good, but stop.<br>If it isn't anybody, please also stop.";
const CARGO = "<b>LOGISTICS</b><br><br>The pad: orders come down on it, goods go up from it. <b>Keep it clear.</b> A crate has no brakes.<br><br><b>North shelves:</b> metal and glass, power, fittings, tools, ore gear, flags and markers.<br><b>South shelves:</b> suits, air, medical, food, seed, shelter, plasma, shells.<br><br>Contracts come from Candlewick. Ore, spice, crystals and paperwork all sell. So does the lab's furniture; I am told I may not.<br><br>Everything is signed for. <i>Everything.</i>";
const PLANT = "<b>Systems, handover</b><br><br><b>Reactor:</b> middle of the hall. Feeds the trunk under the spine, a breaker a deck. The hum is normal. If the hum stops, that isn't.<br><b>What's left over</b> goes where the engineering station says: engines, shields, guns, sensors. There is never enough for all four. Ask the bridge which one they'll shout least about.<br><b>Shield generator and sensor works:</b> starboard room.<br><b>Air plant:</b> port room. Two tanks on the header, spare canisters beside it.<br><b>Engines:</b> five a side, a fuel port each side with a canister standing on it. <b>Wrench it down</b> before you need it.<br><br>The air plant logs one breath more than there are people aboard. It's a rounding error. It has been the same rounding error since we entered the Reach.";
const EXEC = "<b>Ship's company</b><br>Survey Captain, Executive Officer, Flight Officer, Fire Control Officer, Chief Systems Engineer, two Systems Engineers, two Medical Officers, two Field Scientists, three Asset Protection Officers, a Logistics Officer, six Survey Associates, and more by capsule as they are assigned.<br><br><b>Tender:</b> NTV <i>Footnote</i>, docked separately. She is the one that lands where we can't.<br><br><b>Flags:</b> eight in the hold, and one or two in the packs of whoever goes down first. The captain has asked for more. Head Office has asked what happened to the last eight.";

function perihelion(): MapJson {
  const D = Draft.ship(NAME, [
    "..............#GGGGGGGGGGGGGGG#..............",
    "............#GlllllllllllllllllG#............",
    "..........#GlllllllllllllllllllllG#..........",
    ".........#lllllllllllllllll%%%%%%%%#.........",
    "........Gllllllllllllllllll%ooooooooG........",
    "........GllllllllllllllllllOooooooooG........",
    "........Gllllllllllllllllll%ooooooooG........",
    "...######%%%LL%WWWWWWWWWWWWWWW%&&%%%######...",
    "...#qqqqqqq%aa%bbbbbdddddbbbbb%aa%zzzzzzz#...",
    "...Gqqqqqqq%aa%bbbbbdddddbbbbb%aa%zzzzzzzG...",
    "...#qqqqqqq%aa%bbbbbdddddbbbbb%aa%zzzzzzz#...",
    "...#%%%1%%%%aa%bbbbbbbbbbbbbbb%aa%%%%4%%%#...",
    "...#QQQQQQQ%aa%%%WW%%%B%%%WW%%%aa%xxxxxxx#...",
    "...GQQQQQQQ2aaaaaaaaaaaaaaaaaaaaa3xxxxxxxG...",
    "...#QQQQQQQ%aaaaaaaaaaaaaaaaaaaaa%xxxxxxx#...",
    ".#%%%%%%%%%%%%%%%%%%%CCC%%%%%%%%%%%%%%%%%%%#.",
    ".#mmmmmm%nnnnnnnnnnn%ccc%sssssWPPP%yyyy%jjj#.",
    ".Gmmmmmm8nnnnnnnnnnnDcXcSsssssWPPP%yyyy%jjj#.",
    ".Gmmmmmm%nnnnnnnnnnn%ccc%sssss%WTW%%K%%%jjj#.",
    ".#mmmmmm%nnnnnnnnnnn%ccc%ssssssssssssssJjjj#.",
    "#%%%%%%%%%%%%%%%%%%%%CCC%%%%%%%%%%%%%%%%%%%%#",
    "#gggg%hhhhWtttkkkkkk%ccc%uuuuuuuuu%wwww%gggg#",
    "#gggg%hhhh!tttkkkkkk9ccc0uuuuuuuuu%wwww%gggg#",
    "#gggg%hhhhWtttkkkkkk%ccc%uuuuuuuuu7wwww%gggg#",
    "#gggg%hhhhWtttkkkkkk%ccc%uuuuuuuuu%wwww%gggg#",
    "#gggg%%%%%%%%%%%%%%%%CCC%%%%%%%%%%%%%%%%gggg#",
    "#gggg5HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH6gggg#",
    "#gggg%HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH%gggg#",
    "#%%%%%HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH%%%%%#",
    "<iiiiIHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHYiiii>",
    "#%%%%%%%%%%%%%%%%%%%%%N%%%%%%%%%%%%%%%%%%%%%#",
    ".#eeeeeee%pppppp%rrrrrrrrrrr%ffffff%eeeeeee#.",
    ".#eeeeeee{ppppppArrrrrrrrrrrFffffff}eeeeeee#.",
    ".#eeeeeee%pppppp%rrrrrrrrrrr%ffffff%eeeeeee#.",
    ".##ZZZZZ#%pppppp%rrrrrrrrrrr%ffffff%#ZZZZZ##.",
    "...EEEEEv########VVV#VVV#VVV########.EEEEE...",
  ]);
  const R = new Rooms(D, NAME);

  // ---- what she is made of ----
  const HULL = "/turf/closed/wall/mineral/titanium";
  const WHITE = "/turf/open/floor/mineral/titanium/white";
  const BLUE = "/turf/open/floor/mineral/titanium/blue";
  const YELLOW = "/turf/open/floor/mineral/titanium/yellow";
  const PLATING = "/turf/open/floor/plating";
  const AIRLESS = "/turf/open/floor/plating/airless";
  const DARK = "/turf/open/floor/plasteel/dark";
  const STEEL = "/turf/open/floor/plasteel";
  const LAB = "/turf/open/floor/plasteel/white";
  const PLANK = "/turf/open/floor/wood";
  const floor = (turf: string, area: string, ...objs: (Obj | Obj[])[]): Legend => ({ turf, area, objs: objs.flat() });
  const PORTHOLE = "/obj/effect/spawner/structure/window/shuttle";
  const PANE = "/obj/effect/spawner/structure/window/reinforced";
  D.lay({
    "#": { turf: HULL, area: AREA },
    "%": { turf: `${HULL}/nodiagonal`, area: AREA },
    G: floor(PLATING, AREA, PORTHOLE),
    V: floor(PLATING, K.engineering, PORTHOLE),
    W: floor(PLATING, AREA, PANE),
    // The survey lab, and the store for what it can't explain
    l: floor(LAB, K.lab),
    L: floor(LAB, K.lab, door("research/glass", "Survey Laboratory")),
    o: floor("/turf/open/floor/circuit", K.lab),
    O: floor(DARK, K.lab, door("vault", "Artefact Store", A.medical)),
    "&": floor(DARK, K.lab, door("vault", "Artefact Store", A.medical)),
    // The bridge, and a dais for the chair
    b: floor(BLUE, K.bridge),
    d: floor(DARK, K.bridge),
    B: floor(BLUE, K.bridge, door("command/glass", "Bridge", A.command)),
    // Cabins and offices either side of it
    q: floor("/turf/open/floor/carpet/black", K.command),
    Q: floor(PLANK, K.command),
    z: floor(DARK, K.command),
    x: floor(WHITE, K.command),
    1: floor(PLANK, K.command, door("wood", "Captain's Cabin", A.command)),
    2: floor(PLANK, K.command, door("command", "Ready Room", A.command)),
    3: floor(WHITE, K.command, door("command/glass", "Executive Office", A.command)),
    4: floor(DARK, K.command, door("command", "Registry of Claims", A.command)),
    // The promenade, the galleries that run forward from it, and the spine
    a: floor(WHITE, K.spine),
    c: floor(WHITE, K.spine),
    C: floor(DARK, K.spine, "/obj/machinery/door/firedoor"),
    X: floor(WHITE, K.spine, o("/obj/docking_port/mobile", { ...PORT, id: "perihelion", name: NAME, callTime: 250, ignitionTime: 100 })),
    // Medical
    m: floor("/turf/open/floor/plasteel/freezer", K.medical),
    n: floor(LAB, K.medical),
    D: floor(LAB, K.medical, door("medical/glass", "Medical")),
    8: floor(LAB, K.medical, door("medical", "Surgery", A.medical)),
    // Asset protection: the office, a holding cell, the armoury and the boarding bay
    s: floor(DARK, K.security),
    P: floor(STEEL, K.security),
    y: floor("/turf/open/floor/vault", K.security),
    j: floor(PLATING, K.security),
    S: floor(DARK, K.security, door("security/glass", "Asset Protection", A.security)),
    T: floor(DARK, K.security, door("security/glass", "Holding Cell", A.security)),
    K: floor(DARK, K.security, door("highsecurity", "Armoury", A.security)),
    J: floor(DARK, K.security, door("security/glass", "Boarding Bay", A.security)),
    // Guns, garden, galley, mess, bunks and washroom
    g: floor(DARK, K.guns),
    5: floor(DARK, K.guns, door("engineering/glass", "Port Gun Deck", A.crew)),
    6: floor(DARK, K.guns, door("engineering/glass", "Starboard Gun Deck", A.crew)),
    h: floor("/turf/open/floor/grass", K.mess),
    "!": floor(STEEL, K.mess, door("public/glass", "Hydroponics")),
    t: floor("/turf/open/floor/plasteel/cafeteria", K.mess),
    k: floor(PLANK, K.mess),
    9: floor(PLANK, K.mess, door("public/glass", "Mess")),
    u: floor(BLUE, K.crew),
    0: floor(BLUE, K.crew, door("public/glass", "Crew Quarters")),
    w: floor("/turf/open/floor/plasteel/freezer", K.crew),
    7: floor("/turf/open/floor/plasteel/freezer", K.crew, door("public", "Washroom")),
    // The hold and its two locks
    H: floor(STEEL, K.hold),
    i: floor(PLATING, K.hold),
    "<": floor(PLATING, K.hold, lock("port lock", EAST)),
    I: floor(PLATING, K.hold, lock("port inner hatch", WEST)),
    Y: floor(PLATING, K.hold, lock("starboard inner hatch", EAST)),
    ">": floor(PLATING, K.hold, lock("starboard lock", WEST)),
    // Engineering
    N: floor(YELLOW, K.engineering, door("engineering/glass", "Engineering", A.engineering)),
    p: floor(DARK, K.engineering),
    A: floor(DARK, K.engineering, door("atmos/glass", "Air Plant", A.engineering)),
    r: floor("/turf/open/floor/engine", K.engineering),
    f: floor(DARK, K.engineering),
    F: floor(DARK, K.engineering, door("engineering/glass", "Shields and Sensors", A.engineering)),
    e: floor(PLATING, K.engineering),
    "{": floor(PLATING, K.engineering, door("engineering", "Port Engine Room", A.engineering)),
    "}": floor(PLATING, K.engineering, door("engineering", "Starboard Engine Room", A.engineering)),
    Z: floor(PLATING, K.engineering, HEATER),
    E: floor(AIRLESS, K.engineering, "/obj/structure/shuttle/engine/propulsion/burst"),
    v: floor(AIRLESS, K.engineering),
  });

  // ---- paint ----
  D.trim("l", "purple").trim("b", "blue").trim("d", "blue", "other").trim("x", "blue").trim("z", "neutral").trim("ac", "blue");
  D.trim("n", "blue").trim("s", "red").trim("P", "red").trim("g", "red").trim("t", "neutral").trim("H", "brown").trim("p", "blue").trim("f", "yellow").trim("r", "yellow");
  // Company carpet along the promenade, up both galleries and down the spine to the hold
  const carpet = new Set<string>();
  for (let c = 12; c <= 32; c++) for (const r of [13, 14]) carpet.add(`${c},${r}`);
  for (const c of [12, 13, 31, 32]) for (let r = 8; r <= 12; r++) carpet.add(`${c},${r}`);
  for (let r = 15; r <= 25; r++) if (r < 16 || r > 18) carpet.add(`22,${r}`);
  layRunner(D, carpet);
  for (let i = 0; i < 9; i++) D.put(21 + (i % 3), 16 + Math.floor(i / 3), `${SEAL}/t${i}`);

  // ================= the survey laboratory =================
  const scanners: Obj[] = [rack, ...[-9, -3, 3, 9].map((x) => at(FR.FIELD_SCANNER, x, x % 2 ? 2 : -2))];
  R.room("the lab", 9, 1, {
    T: TELESCOPE, S: SPECTROGRAPH, R: CORES, F: SAMPLES, G: PLINTH,
    p: plant,
    c: seat(NORTH, "observer's couch"),
    t: [glass, at("/obj/item/twohanded/binoculars", -4, 4), at("/obj/item/folder/white", 6, -2)],
    v: [glass, at("/obj/item/reagent_containers/food/drinks/mug/tea", 4, 6), at("/obj/item/camera", -6, -2), at("/obj/item/camera_film", 6, -6)],
    h: stool(NORTH), H: stool(SOUTH), "<": stool(WEST), ">": stool(EAST),
    1: [table, at("/obj/item/reagent_containers/glass/beaker/large", -8, 6), at("/obj/item/reagent_containers/glass/beaker", 2, 8), at("/obj/item/reagent_containers/glass/beaker", 8, 4)],
    2: [table, at("/obj/item/folder/white", -4, 2), paper("notes on the pillars", LAB_NOTES)],
    3: [table, at("/obj/item/analyzer", -6, 0), at("/obj/item/hand_labeler", 6, 6), at("/obj/item/pen", 4, -6)],
    4: [table, at("/obj/item/flashlight/lamp", -6, 8), at("/obj/item/paper_bin", 6, 2)],
    5: [table, at("/obj/item/storage/box/beakers", -6, 4), at("/obj/item/storage/box/gloves", 6, 0)],
    6: [table, at("/obj/item/taperecorder", -6, 2), at("/obj/item/stack/marker_beacon/ten", 6, -2), paper("laboratory rules", LAB_RULES)],
    s: scanners,
    r: [rack, "/obj/item/pickaxe/mini", "/obj/item/pickaxe/mini", "/obj/item/shovel/spade", "/obj/item/shovel/spade", "/obj/item/mining_scanner", "/obj/item/gps", "/obj/item/gps"],
    g: "/obj/machinery/reagentgrinder",
    y: comp("crew", "field party monitor", NORTH),
    b: "/obj/structure/bookcase/random/reference",
    f: "/obj/structure/filingcabinet/chestdrawer",
    w: "/obj/structure/reagent_dispensers/water_cooler",
    k: [named("/obj/structure/closet/crate", "field kit"), "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/toxin", "/obj/item/clothing/mask/gas", "/obj/item/clothing/mask/gas", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/survivalcapsule"],
    a: start("surveyor"),
  },
    "     p tcv   T S vct p",
    "   Rp        h        pR",
    " b g12  343  56  ",
    "RF  h   hhh  h  sr",
    "R      h   h      ",
    "fbF   123456 ykwG ",
  );
  R.room("the lab's field scientists", 9, 1, { a: start("surveyor") }, "", "", "", "", "         a   a");
  // The store: what came out of the Aphelion's crates, and one plinth that arrived empty
  R.room("the artefact store", 28, 4, {
    c: CASE_CRYSTAL, t: CASE_TABLET, R: CORES, P: PLINTH,
    b: [PLINTH, named("/obj/item/toy/figure", "small bronze bell", "It has no clapper. Do not ring it, says the label. The label is underlined.")],
    k: [table, at("/obj/item/flashlight/lamp", -6, 8), at("/obj/item/clipboard", 6, 4), paper("store register", ARTEFACTS)],
    s: [o("/obj/structure/closet/crate/secure/gear", { name: "crate from the Aphelion", reqAccess: [A.medical] }), sheets("/obj/item/stack/sheet/mineral/uranium", 5), sheets("/obj/item/stack/sheet/mineral/diamond", 2), FR.FIELD_SCANNER],
    f: "/obj/structure/filingcabinet",
  },
    "RcRtRbRk",
    "",
    "sf   PfR",
  );

  // ================= the bridge =================
  R.room("the bridge", 15, 8, {
    H: o(HELM, { dir: SOUTH }), S: o(FR.SENSORS, { dir: SOUTH }), T: o(FR.TACTICAL, { dir: SOUTH }), E: o(FR.ENGINEERING, { dir: SOUTH }),
    c: comp("crew", "crew monitor"), a: comp("station_alert", "ship's alarms"), o: comp("communications", "communications console"), m: comp("monitor", "power monitor"),
    1: [glass, at("/obj/item/megaphone", -4, 4), paper("sailing orders", ORDERS)],
    2: [glass, at("/obj/item/twohanded/binoculars", -6, 4), paper("bridge watch bill", WATCH_BILL)],
    3: [glass, at("/obj/item/gps", -6, 2), at("/obj/item/folder/blue", 4, 0), at("/obj/item/pen", 4, 2)],
    4: [glass, at("/obj/item/radio", -6, 4), at("/obj/item/reagent_containers/food/drinks/mug", 6, 0)],
    j: "/obj/structure/filingcabinet/chestdrawer",
    h: [seat(NORTH, "helm seat"), start("helm")], g: [seat(NORTH, "fire control seat"), start("gunner")], s: seat(NORTH, "sensors seat"), e: seat(NORTH, "systems seat"),
    C: [seat(NORTH, "captain's chair"), start("captain")], M: start("mate"), "<": seat(EAST, "port observer's seat"), ">": seat(WEST, "starboard observer's seat"),
    W: FR.WAR_TABLE, v: "/obj/machinery/holopad", p: plant,
    f: "/obj/structure/closet/firecloset", k: ["/obj/structure/closet/emcloset", "/obj/item/tank/internals/emergency_oxygen/engi"],
  },
    "paSo2T1H3E4mcjp",
    "  s  g h e     ",
    "<   v  C  W   >",
    "k     M       f",
  );

  // ================= the captain's cabin and the ready room =================
  R.room("the captain's cabin", 4, 8, {
    b: ["/obj/structure/bed", "/obj/item/bedsheet/captain"],
    n: [wood, at("/obj/item/flashlight/lamp/green", -4, 6), paper("private log", CAPTAIN)],
    d: "/obj/structure/dresser",
    k: locker("captain's locker", A.command, "cap", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/neck/cloak/cap", "/obj/item/clothing/suit/armor/laserproof", "/obj/item/card/id/gold", FLAG, FLAG),
    B: "/obj/structure/bookcase/random/reference",
    s: [o("/obj/structure/safe", { name: "captain's safe" }), ...many("/obj/item/stack/spacecash/c1000", 3), named("/obj/item/photo", "a drawing on ruled paper", "Four circles round a fifth, in pencil, with an arrow to the middle one. Under the arrow, very small: us?")],
    c: o("/obj/structure/chair/comfy/brown", { dir: WEST }),
    t: [o("/obj/structure/table/wood/fancy", { name: "low table" }), at("/obj/item/reagent_containers/food/drinks/bottle/whiskey", -4, 8), at("/obj/item/reagent_containers/food/drinks/drinkingglass", 6, 4)],
    p: plant,
  },
    "bndBBsk",
    "",
    "p     c",
  );
  R.room("the low table", 4, 10, { t: [o("/obj/structure/table/wood/fancy", { name: "low table" }), at("/obj/item/reagent_containers/food/drinks/bottle/whiskey", -4, 8), at("/obj/item/reagent_containers/food/drinks/drinkingglass", 6, 4)] }, "     t ");
  R.room("the ready room", 4, 12, {
    B: "/obj/structure/bookcase/random/nonfiction",
    t: [wood, at("/obj/item/paper_bin", -8, 4), at("/obj/item/pen/fountain", 2, 6), at("/obj/item/stamp", 9, 4), paper("performance review", REVIEW)],
    T: [wood, at("/obj/item/flashlight/lamp/green", -4, 8), at("/obj/item/folder/blue", 4, 0), "/obj/item/clothing/accessory/medal/gold/captain"],
    y: o("/obj/structure/chair/comfy/brown", { dir: EAST }),
    v: o("/obj/structure/chair/comfy/teal", { dir: WEST }),
    x: "/obj/structure/displaycase",
    p: plant, f: "/obj/structure/filingcabinet", h: "/obj/machinery/holopad",
  },
    "B   x f",
    " yt vh ",
    "p TB   ",
  );

  // ================= the registry of claims and the executive office =================
  R.room("the registry", 34, 8, {
    r: REGISTER,
    c: comp("ship/contracts", "claims telegraph"),
    f: "/obj/structure/filingcabinet", j: "/obj/structure/filingcabinet/chestdrawer",
    t: [table, at("/obj/item/folder/red", -6, 4), at("/obj/item/folder/yellow", 0, 2), at("/obj/item/folder/blue", 6, 0), paper("on filing", REGISTRY_NOTE)],
    T: [table, at("/obj/item/radio", -6, 4), at("/obj/item/taperecorder", 6, 2), paper("signals log", SIGNALS)],
    y: stool(NORTH), p: "/obj/machinery/photocopier",
    g: [rack, FLAG, FLAG, "/obj/item/stack/marker_beacon/ten", "/obj/item/camera"],
  },
    "ffjr Tt",
    "     yy",
    "pg    j",
  );
  R.room("the executive office", 34, 12, {
    t: [glass, at("/obj/item/paper_bin", -8, 4), at("/obj/item/stamp", 8, 6), at("/obj/item/clipboard", 2, 0), paper("ship's company", EXEC)],
    u: [glass, at("/obj/item/flashlight/lamp", -6, 8), at("/obj/item/folder/blue", 4, 2)],
    y: stool(WEST), Y: o("/obj/structure/chair/comfy/teal", { dir: EAST }),
    k: locker("executive officer's locker", A.command, "hop", "/obj/item/megaphone", "/obj/item/clothing/suit/armor/vest", "/obj/item/storage/box/ids", "/obj/item/hand_labeler", "/obj/item/gps", FLAG),
    p: plant, h: "/obj/machinery/holopad", w: "/obj/structure/reagent_dispensers/water_cooler", b: "/obj/structure/bookcase/random/reference",
  },
    "b w  pk",
    "  Y ty ",
    "ph  u b",
  );

  // ================= the promenade =================
  D.put(13, 9, CASE_SHELL).put(13, 11, CASE_LEAF).put(31, 9, CASE_CRYSTAL).put(31, 11, CASE_TABLET);
  R.room("the promenade", 12, 13, {
    p: plant, b: o("/obj/structure/chair/comfy/teal", { dir: NORTH }),
    c: "/obj/machinery/vending/coffee", s: "/obj/machinery/vending/snack",
  }, "  p               p  ", "p sbb         bbc   p");

  D.put(21, 19, plant).put(23, 19, plant).put(21, 24, "/obj/structure/closet/emcloset");

  // ================= medical =================
  R.room("surgery", 2, 16, {
    O: "/obj/structure/table/optable", c: comp("operating", "operating computer", EAST),
    a: ["/obj/machinery/iv_drip", "/obj/item/reagent_containers/blood/OMinus"],
    t: [glass, "/obj/item/storage/backpack/duffelbag/med/surgery", at("/obj/item/storage/box/gloves", 6, 6)],
    u: [glass, at("/obj/item/storage/box/masks", -4, 6), at("/obj/item/reagent_containers/glass/bottle/morphine", 6, 2), paper("over the table", SURGERY)],
    f: [named("/obj/structure/closet/crate/freezer/blood", "blood freezer"), ...many("/obj/item/reagent_containers/blood/OMinus", 3)],
    M: "/obj/structure/bodycontainer/morgue", o: "/obj/machinery/smartfridge/organ",
    b: "/obj/structure/closet/crate/bin", s: start("surgeon"),
  },
    "tu  fo",
    "  s  ",
    "cOa   ",
    "  b   ",
  );
  R.room("the ward", 9, 16, {
    b: ["/obj/structure/bed", "/obj/item/bedsheet/medical"], r: ["/obj/structure/bed/roller"],
    S: o("/obj/machinery/sleeper", { dir: SOUTH }), Z: "/obj/machinery/stasis",
    i: "/obj/machinery/iv_drip", n: [glass, at("/obj/item/healthanalyzer", -4, 4), at("/obj/item/reagent_containers/food/drinks/mug", 6, 0)],
    m: "/obj/machinery/vending/medical", x: "/obj/machinery/chem_dispenser", X: "/obj/machinery/chem_master",
    y: comp("med_data", "medical records", NORTH), Y: stool(SOUTH), s: start("surgeon"),
    t: [glass, at("/obj/item/storage/firstaid/fire", -6, 6), at("/obj/item/storage/firstaid/brute", 2, 2), at("/obj/item/storage/firstaid/o2", 8, -4)],
    d: [glass, "/obj/item/defibrillator/loaded", at("/obj/item/stack/medical/gauze", 8, 6), at("/obj/item/stack/medical/ointment", -8, -4)],
    k: locker("medical officers' locker", A.medical, "med", "/obj/item/storage/firstaid/advanced", "/obj/item/storage/box/bodybags", "/obj/item/storage/box/syringes", "/obj/item/storage/box/beakers", "/obj/item/clothing/suit/space/hardsuit/medical", "/obj/item/tank/internals/oxygen", "/obj/item/reagent_containers/hypospray"),
    l: named("/obj/structure/curtain", "ward curtain"),
  },
    "mxX bibib S",
    "     l l l ",
    "    s      ",
    "kdt yY  rZ ",
  );
  // ================= asset protection =================
  R.room("asset protection", 25, 16, {
    c: comp("secure_data", "asset records"), v: comp("security", "camera console"),
    t: [table, at("/obj/machinery/recharger", -4, 4), at("/obj/item/folder/red", 6, 0)],
    p: [table, at("/obj/item/restraints/handcuffs", -6, 4), at("/obj/item/restraints/handcuffs", 4, 6), paper("standing orders", PROTECTION)],
    y: [stool(NORTH), start("marine")], l: "/obj/machinery/vending/security",
    k: ["/obj/structure/closet/emcloset"], b: "/obj/structure/punching_bag", w: "/obj/structure/weightmachine",
    m: start("marine"), f: "/obj/structure/filingcabinet",
  },
    "cvtpl",
    " y  f",
    "b   m",
    "  m   ",
  );
  R.room("the holding cell", 31, 16, {
    b: [BUNK, "/obj/item/bedsheet/blue"], t: "/obj/structure/toilet", r: ["/obj/structure/table", at("/obj/item/storage/box/donkpockets", 0, 4), paper("receipt", "<b>RECEIVED:</b> one person, in good order.<br><b>By:</b> Asset Protection, NTV Perihelion.<br><b>To be returned:</b> yes.<br><br>Please keep this. You will be asked for it on the way out.")],
  }, "b r", "  t");
  R.room("the armoury", 35, 16, {
    e: [rack, at("/obj/item/gun/energy/e_gun", 0, 6), at("/obj/item/gun/energy/e_gun", 0, 0), at("/obj/item/gun/energy/laser", 0, -6)],
    g: [rack, at("/obj/item/gun/ballistic/shotgun/riot", 0, 4), at("/obj/item/gun/ballistic/shotgun/riot", 0, -2), at("/obj/item/storage/box/rubbershot", -6, 0), at("/obj/item/storage/box/flashbangs", 6, 2)],
    s: [rack, "/obj/item/shield/riot", "/obj/item/clothing/suit/armor/riot", "/obj/item/clothing/head/helmet/riot", "/obj/item/clothing/suit/armor/bulletproof"],
    h: "/obj/machinery/suit_storage_unit/security",
    r: [table, at("/obj/machinery/recharger", -4, 2), at("/obj/item/storage/box/handcuffs", 8, 4)],
  }, "egsh", "h  r");
  R.room("the boarding bay", 40, 16, {
    T: o(FR.POD_TUBE, { dir: EAST, name: "boarding pod" }),
    r: [rack, "/obj/item/clothing/mask/gas", "/obj/item/clothing/mask/gas", "/obj/item/tank/internals/emergency_oxygen/engi", "/obj/item/tank/internals/emergency_oxygen/engi", "/obj/item/tank/internals/emergency_oxygen/engi", "/obj/item/crowbar", "/obj/item/crowbar"],
    d: "/obj/structure/tank_dispenser/oxygen",
  }, "rd ", "", "  T");

  // ================= the gun decks =================
  const drill = [table, at("/obj/item/clothing/ears/earmuffs", -6, 4), at("/obj/item/clothing/ears/earmuffs", 6, 4), paper("the drill", GUN_DRILL)];
  const deck = (dir: number, side: string): Record<string, Mark> => ({
    L: o(`${FR.GUN}/laser`, { dir, name: `${side} beam projector` }), C: o(`${FR.GUN}/cannon`, { dir, name: `${side} cannon` }),
    s: `${FR.SHELL_RACK}/slug`, b: `${FR.SHELL_RACK}/breacher`, i: `${FR.SHELL_RACK}/ion`,
    t: drill, f: "/obj/structure/closet/firecloset", w: "/obj/structure/reagent_dispensers/watertank",
    x: [rack, "/obj/item/storage/toolbox/mechanical", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/extinguisher"],
  });
  R.room("the port gun deck", 1, 21, deck(WEST, "port"), "   t", "L  x", "   s", "   b", "C  i", "", "f   ");
  R.room("the starboard gun deck", 40, 21, deck(EAST, "starboard"), "t   ", "x  L", "s   ", "b   ", "i  C", "", "   f");

  // ================= the garden, the galley and the mess =================
  R.room("hydroponics", 6, 21, {
    y: "/obj/machinery/hydroponics/constructable", n: "/obj/machinery/vending/hydronutrients", b: "/obj/machinery/biogenerator", e: "/obj/machinery/seed_extractor",
    c: crate("seed and tools", ...["wheat", "tomato", "potato", "carrot", "soya", "tea", "coffee", "apple", "corn", "tower", "orange", "sunflower"].map((s) => `/obj/item/seeds/${s}`), "/obj/item/cultivator", "/obj/item/shovel/spade", "/obj/item/storage/bag/plants", "/obj/item/reagent_containers/glass/bucket", paper("gardener's note", GARDEN)),
    w: "/obj/structure/reagent_dispensers/watertank",
  }, "yyyn", "    ", "yyy ", "bewc");
  R.room("the galley", 11, 21, {
    f: "/obj/structure/closet/secure_closet/freezer/fridge", m: ["/obj/structure/table", "/obj/machinery/microwave"],
    p: "/obj/machinery/processor", d: "/obj/machinery/deepfryer", v: "/obj/machinery/vending/dinnerware",
    c: ["/obj/structure/table", at("/obj/item/kitchen/knife", -6, 4), at("/obj/item/kitchen/rollingpin", 4, 0), at("/obj/item/reagent_containers/food/condiment/flour", 8, 8)],
    k: [table, at("/obj/item/storage/box/donkpockets", 0, 6)], K: [table, at("/obj/item/reagent_containers/food/drinks/mug", -6, 6), at("/obj/item/reagent_containers/food/drinks/mug", 4, 6), paper("menu", MENU)],
    z: locker("cold store", A.crew, "freezer", "/obj/item/storage/fancy/egg_box", ...many("/obj/item/reagent_containers/food/snacks/meat/slab", 6), "/obj/item/reagent_containers/food/condiment/enzyme"),
  }, "fmv", "   ", "  k", "zcK");
  R.room("the mess", 14, 21, {
    t: [wood, at("/obj/item/reagent_containers/food/drinks/mug/coco", -6, 4)], T: [wood, at("/obj/item/toy/cards/deck", 0, 2)], u: [wood, at("/obj/item/reagent_containers/food/drinks/coffee", 6, 4)],
    a: [o("/obj/structure/chair/stool", {}), start("hand")], b: "/obj/structure/chair/stool", j: "/obj/machinery/jukebox", d: "/obj/machinery/vending/boozeomat", c: "/obj/machinery/vending/cola", p: plant,
    B: "/obj/structure/chair/stool/bar",
  }, " bab c", " tTu  ", "Bbab  ", "B   jd");

  // ================= the bunks and the washroom =================
  const kit = (n: number): Obj[] => [o("/obj/structure/closet", { name: `kit locker ${n}` }), "/obj/item/clothing/under/survey", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/storage/box/survival", "/obj/item/tank/internals/emergency_oxygen/engi"];
  R.room("the bunks", 25, 21, {
    b: [BUNK, "/obj/item/bedsheet/blue"], a: [BUNK, "/obj/item/bedsheet/blue", start("hand")],
    1: kit(1), 2: kit(2), 3: kit(3), 4: kit(4),
    t: [glass, at("/obj/item/flashlight/lamp", -4, 8), paper("bunk rules", BUNKS)], c: "/obj/structure/chair/stool",
    V: FR.CREW_ARRIVAL, p: plant, e: "/obj/machinery/computer/arcade/battle",
  }, "p1a2b3a4b", "    V V V", "", "te bbb bb");
  R.room("the washroom", 35, 21, {
    s: o("/obj/machinery/shower", { dir: SOUTH }), t: o("/obj/structure/toilet", { dir: WEST }), w: "/obj/machinery/washing_machine", b: "/obj/structure/bedsheetbin", d: ["/obj/item/bikehorn/rubberducky", "/obj/item/soap/nanotrasen"],
  }, "ssbw", "   ", "   t", " d t");

  // ================= the hold =================
  const suit = "/obj/machinery/suit_storage_unit";
  R.room("the hold", 6, 26, {
    a: big("building stock", ...many("/obj/item/stack/sheet/metal/fifty", 4), ...many("/obj/item/stack/sheet/glass/fifty", 3), "/obj/item/stack/sheet/plasteel/twenty", "/obj/item/stack/rods/fifty"),
    b: big("building stock, second lift", ...many("/obj/item/stack/sheet/metal/fifty", 3), "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/sheet/plasteel/twenty", "/obj/item/stack/sheet/mineral/wood/fifty"),
    c: crate("outpost power", ...many("/obj/item/stack/cable_coil", 5), "/obj/item/stock_parts/cell/high", "/obj/item/stock_parts/cell/high", "/obj/item/electronics/apc", "/obj/item/electronics/apc", "/obj/item/wallframe/apc", "/obj/item/wallframe/apc", "/obj/item/storage/box/lights/mixed"),
    d: ["/obj/machinery/power/port_gen/pacman"],
    e: crate("doors and fittings", ...many("/obj/item/electronics/airlock", 4), "/obj/item/electronics/airalarm", "/obj/item/storage/toolbox/electrical", "/obj/item/storage/toolbox/mechanical"),
    f: crate("ore gear", "/obj/item/pickaxe/drill", "/obj/item/pickaxe/drill", "/obj/item/pickaxe", "/obj/item/pickaxe", "/obj/item/shovel", "/obj/item/shovel", ...many("/obj/item/storage/bag/ore", 4), "/obj/item/mining_scanner", "/obj/item/mining_scanner"),
    g: [o("/obj/structure/closet/crate/secure/gear", { name: "claim flags", reqAccess: [A.crew] }), ...many(FLAG, 8), "/obj/item/stack/marker_beacon/ten", "/obj/item/stack/marker_beacon/ten"],
    h: [`${suit}/standard_unit`], i: "/obj/structure/tank_dispenser/oxygen", j: [`${suit}/mining/eva`], k: [`${suit}/engine`],
    l: [named("/obj/structure/closet/crate/medical", "medical relief"), "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/fire", "/obj/item/storage/firstaid/toxin", "/obj/item/storage/firstaid/o2", "/obj/item/stack/medical/gauze", "/obj/item/stack/medical/bruise_pack"],
    m: [named("/obj/structure/closet/crate/freezer", "rations"), ...many("/obj/item/storage/box/donkpockets", 3), ...many("/obj/item/storage/box/survival", 2)],
    n: [named("/obj/structure/closet/crate/hydroponics", "seed for an outpost"), ...["wheat", "potato", "tomato", "corn", "soya"].map((s) => `/obj/item/seeds/${s}`), "/obj/item/cultivator", "/obj/item/reagent_containers/glass/bucket"],
    o: crate("shelter", "/obj/item/survivalcapsule", "/obj/item/survivalcapsule", ...many("/obj/item/clothing/suit/hooded/wintercoat", 3), "/obj/item/flashlight", "/obj/item/flashlight"),
    p: [o("/obj/structure/closet/crate/secure", { name: "refuelling plasma", reqAccess: [A.crew] }), sheets(PLASMA, 50), sheets(PLASMA, 30)],
    q: [named("/obj/structure/closet/crate/secure/weapon", "spare shells"), `${FR.SHELL}/slug`, `${FR.SHELL}/slug`, `${FR.SHELL}/slug`, `${FR.SHELL}/breacher`, `${FR.SHELL}/breacher`, `${FR.SHELL}/ion`],
    r: `${FR.SHELL_RACK}/slug`,
    s: "/obj/structure/ore_box", t: "/obj/structure/reagent_dispensers/watertank", u: "/obj/structure/reagent_dispensers/fueltank",
    v: "/obj/vehicle/ridden/atv",
    P: FR.CARGO_PAD, R: o(FR.REQUISITIONS, { dir: SOUTH }), C: o(FR.CONTRACTS, { dir: SOUTH }),
    y: [stool(NORTH), start("quartermaster")], T: [table, at("/obj/item/paper_bin", -6, 4), at("/obj/item/stamp", 8, 6), paper("how the hold works", CARGO)],
    w: named("/obj/structure/closet/crate", "empty crate"),
    Z: big("prefabricated hut", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty", "/obj/item/electronics/airlock", "/obj/item/electronics/apc", "/obj/item/wallframe/apc", "/obj/item/stack/cable_coil"), z: "/obj/machinery/autolathe", x: "/obj/structure/closet/emcloset",
    K: locker("logistics officer's locker", A.stores, "qm", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen", "/obj/item/gps", "/obj/item/megaphone", FLAG, "/obj/item/hand_labeler"),
    H: start("hand"),
  },
    "  abcdefgsz         KRCT PPP stu ",
    "                     y   PPP     ",
    "h  v  ab  v ZZ      ww   PPP rr h",
    "  hhjkilmnox H   H opq   eqb     ",
  );
  // ================= engineering =================
  R.room("the reactor hall", 17, 31, {
    R: o(FR.REACTOR, { name: "the Perihelion's reactor", desc: "The company bought it for its efficiency figures, which were measured somewhere else. It hums a fifth below the lights." }),
    E: o(FR.ENGINEERING, { dir: SOUTH }), m: comp("monitor", "power monitor"), P: "/obj/machinery/power/port_gen/pacman", y: [stool(NORTH), start("chief")],
    t: [table, at("/obj/item/storage/belt/utility/full", 0, 6), paper("handover", PLANT)], k: locker("chief's locker", A.engineering, "ce", "/obj/item/clothing/suit/space/hardsuit/engine", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/shoes/magboots", "/obj/item/construction/rcd/loaded", "/obj/item/multitool"),
    v: "/obj/machinery/vending/engivend", V: "/obj/machinery/vending/tool", s: `${suit}/engine`, e: start("engineer"), r: "/obj/structure/closet/radiation",
    c: ["/obj/structure/table", "/obj/machinery/cell_charger"], b: [rack, "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/toolbox/electrical", "/obj/item/stack/cable_coil", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty"],
  },
    "Emt    PvVs",
    " y         ",
    "     R    c",
    "kbe    e  r",
  );
  R.room("the air plant", 10, 31, {
    a: "/obj/machinery/portable_atmospherics/canister/air", o: "/obj/machinery/portable_atmospherics/canister/oxygen", n: "/obj/machinery/portable_atmospherics/canister/nitrogen",
    s: "/obj/machinery/portable_atmospherics/scrubber", p: "/obj/machinery/portable_atmospherics/pump",
    c: comp("atmos_alert", "air plant alarms", WEST), k: `${suit}/atmos`,
  }, "ano  k", "", "", "     s");
  R.room("shields and sensors", 29, 31, {
    G: o(FR.SHIELD_GENERATOR, { name: "shield generator" }), S: FR.SENSOR_ARRAY, h: "/obj/machinery/space_heater",
    r: [rack, "/obj/item/storage/toolbox/electrical", "/obj/item/multitool", "/obj/item/stack/cable_coil", "/obj/item/clothing/gloves/color/yellow"], w: "/obj/structure/reagent_dispensers/fueltank",
    f: "/obj/structure/closet/firecloset",
  }, "r   fS", "", " G  ", "w     ");
  const engines: Record<string, Mark> = {
    F: [FUEL_PORT, "/obj/machinery/portable_atmospherics/canister/toxins"], p: [o("/obj/structure/closet/crate/secure", { name: "plasma sheets", reqAccess: [A.engineering] }), sheets(PLASMA, 40)],
    f: "/obj/structure/closet/firecloset", w: "/obj/structure/reagent_dispensers/fueltank", t: [rack, "/obj/item/wrench", "/obj/item/weldingtool/largetank", "/obj/item/extinguisher", "/obj/item/tank/internals/plasma"], h: `${suit}/engine`,
  };
  R.room("the port engine room", 2, 31, engines, "wp  t f", "", "hF     ");
  R.room("the starboard engine room", 36, 31, engines, "f t  pw", "", "     Fh");

  // ================= the marks on her decks =================
  const BOT = "/obj/effect/turf_decal/bot";
  R.mark(BOT, undefined, 8, 26, "xxxxxxxxx").mark(BOT, undefined, 8, 29, "xxxxx xxxxx");
  R.stripes("", 31, 26, "xxx", "xxx", "xxx");
  R.stripes("red", 1, 21, "xx ", "xx ", "xx ", "xx ", "xx ", "xx ").stripes("red", 42, 21, "xx", "xx", "xx", "xx", "xx", "xx");
  R.stripes("red", 41, 17, "xx", "xx", "xx");
  R.stripes("", 20, 32, "xxxxx", "x   x", "xxxxx").stripes("", 3, 33, "xxxxx").stripes("", 37, 33, "xxxxx");
  R.stripes("", 29, 32, "xxx", "xxx", "xxx");
  R.stripes("white", 21, 2, "xxx");
  R.mark("/obj/effect/turf_decal/arrows", { dir: WEST }, 7, 27, "x   x").mark("/obj/effect/turf_decal/arrows", { dir: EAST }, 34, 27, "x  x");
  R.mark("/obj/effect/turf_decal/delivery", undefined, 28, 27, "xx").mark("/obj/effect/turf_decal/delivery", undefined, 1, 29, "x").mark("/obj/effect/turf_decal/delivery", undefined, 43, 29, "x");

  // ================= what hangs on her walls =================
  R.hang(F.light, NORTH, [6, 8], [36, 8], [9, 12], [35, 12], [38, 12], [16, 13], [28, 13], [4, 16], [11, 16], [17, 16], [27, 16], [36, 16], [7, 21], [12, 21], [17, 21], [28, 21], [32, 21], [9, 26], [15, 26], [28, 26], [35, 26], [12, 31], [19, 31], [25, 31], [31, 31], [2, 21], [42, 21]);
  R.hang(F.light, SOUTH, [16, 6], [22, 6], [16, 11], [27, 11], [24, 14], [6, 14], [38, 14], [6, 19], [15, 19], [28, 19], [36, 19], [16, 24], [29, 24], [11, 29], [18, 29], [26, 29], [33, 29], [13, 34], [32, 34]);
  R.hang(F.light, WEST, [21, 16], [21, 23], [17, 33], [21, 24]);
  R.hang(F.light, EAST, [23, 18], [23, 23], [26, 4], [27, 33]);
  R.hang(F.bulb, NORTH, [30, 4], [34, 4], [32, 16], [40, 16], [36, 21], [5, 31], [39, 31], [3, 29], [41, 29]);
  R.hang(F.bulb, WEST, [12, 10], [31, 10]);
  R.hang(F.apc, SOUTH, [20, 11], [19, 19], [25, 19], [19, 24], [25, 24]);
  R.hang(F.apc, NORTH, [24, 13], [24, 26], [23, 31]).hang(F.apc, EAST, [26, 6], [10, 14], [4, 27]);
  R.hang(F.alarm, NORTH, [32, 4], [9, 8], [38, 8], [29, 13], [6, 16], [14, 16], [29, 16], [8, 21], [14, 21], [26, 21], [38, 21], [20, 26], [14, 31], [20, 31], [30, 31], [41, 31], [3, 31]).hang(F.alarm, WEST, [15, 10]);
  R.hang(F.alarm, SOUTH, [18, 6], [9, 14], [36, 14], [2, 27], [42, 27]);
  R.hang(F.fire, NORTH, [14, 13], [18, 16], [18, 21], [29, 21], [17, 26], [26, 31], [26, 16], [33, 31]);
  R.hang(F.fire, SOUTH, [20, 6], [30, 14], [33, 19]).hang(F.fire, WEST, [15, 9]);
  R.hang(F.cabinet, NORTH, [27, 13], [18, 26], [18, 31], [15, 31]).hang(F.cabinet, SOUTH, [12, 19], [27, 19], [27, 24], [28, 29]).hang(F.cabinet, EAST, [4, 22], [23, 21], [29, 10]).hang(F.cabinet, WEST, [40, 24]);
  R.hang(F.intercom, SOUTH, [24, 6], [23, 11], [7, 19], [30, 19], [15, 24], [31, 24], [3, 27], [41, 27], [27, 29], [24, 34]).hang(F.intercom, NORTH, [32, 31], [10, 12], [34, 12]);
  R.hang(F.sign(BANNER), NORTH, [19, 13], [25, 13]).hang(F.sign(PLAQUE), SOUTH, [20, 14]);
  R.hang(F.sign(POSTER_FILE), NORTH, [30, 26]).hang(F.sign(POSTER_FILE), WEST, [9, 5]);
  R.hang(F.sign(POSTER_SMILE), NORTH, [16, 21]).hang(F.sign(POSTER_SMILE), SOUTH, [33, 24]);
  R.hang(F.sign(POSTER_SIGN), NORTH, [22 + 6, 26], [38, 16]).hang(F.sign(POSTER_SIGN), SOUTH, [21, 29]);
  R.hang(F.sign("/obj/structure/sign/departments/medbay/alt"), WEST, [21, 19]).hang(F.sign("/obj/structure/sign/departments/security"), EAST, [23, 16]);
  R.hang(F.sign("/obj/structure/sign/departments/cargo"), EAST, [23, 24]).hang(F.sign("/obj/structure/sign/departments/botany"), WEST, [21, 21]);
  R.hang(F.sign("/obj/structure/sign/departments/engineering"), SOUTH, [24, 29]).hang(F.sign("/obj/structure/sign/departments/science"), WEST, [12, 12]);
  R.hang(F.sign("/obj/structure/sign/departments/examroom"), WEST, [9, 18]).hang(F.sign("/obj/structure/sign/map/left"), NORTH, [15, 13]);
  R.hang((s) => mount("/obj/machinery/vending/wallmed", "mirror", undefined, s), SOUTH, [10, 19]).hang((s) => mount("/obj/machinery/vending/wallmed", "mirror", undefined, s), EAST, [29, 9]);
  R.hang((s) => mount("/obj/structure/mirror", "mirror", undefined, s), EAST, [38, 22]).hang((s) => mount("/obj/structure/sink", "sink", undefined, s), EAST, [38, 22]);
  R.hang((s) => mount("/obj/structure/sink/kitchen", "sink", { pixelY: 28 }, s), NORTH, [13, 21]);
  R.hang((s) => mount("/obj/structure/sink", "sink", undefined, s), WEST, [2, 17]);

  // The lab has more window than wall, so its lights are let into the deck
  for (const [c, r] of [[15, 2], [29, 2], [11, 3], [22, 4], [13, 5]]) D.put(c, r, "/obj/machinery/light/floor");

  // ================= power: a trunk under the spine, a breaker a deck =================
  D.cables(pipe(D).v(22, 6, 33).h(22, 26, 6).h(20, 22, 11).h(22, 24, 13).h(10, 22, 14).h(19, 25, 19).h(19, 25, 24).h(22, 24, 26).h(4, 22, 27).h(22, 23, 31).rows());

  // ================= air: a tank header, a main up each side of the trunk =================
  D.pipes(pipe(D).h(10, 13, 33).dot("T", [10, 34], [12, 34]).dot("C", [11, 34]).rows(), { T: TANK, C: "/obj/machinery/atmospherics/components/unary/portables_connector/visible" }, { visible: true });
  D.put(13, 33, "/obj/machinery/meter").put(14, 33, o("/obj/machinery/atmospherics/components/binary/pump/on", { dir: EAST, name: "air plant to main" }));
  D.pipes(
    pipe(D)
      .h(15, 21, 33).v(21, 5, 33).dot("v", [21, 4])
      .h(22, 29, 5).dot("v", [30, 5]).dot("v", [20, 10], [20, 14])
      .h(7, 20, 13).v(7, 10, 12).dot("v", [7, 9], [6, 13])
      .h(22, 37, 13).v(37, 10, 12).dot("v", [37, 9], [38, 13])
      .h(5, 20, 18).dot("v", [4, 18], [14, 17])
      .h(22, 41, 18).dot("v", [41, 17], [28, 17], [32, 17], [37, 17])
      .h(3, 20, 23).dot("v", [2, 23], [8, 22], [12, 22], [17, 24])
      .h(22, 40, 23).dot("v", [41, 23], [29, 22], [36, 22])
      .h(9, 20, 28).dot("v", [8, 28], [17, 27]).h(22, 34, 28).dot("v", [35, 28])
      .v(17, 31, 32).h(7, 16, 31).dot("v", [6, 31]).dot("v", [13, 32])
      .h(22, 38, 33).dot("v", [39, 33], [32, 32], [19, 32])
      .rows(),
    { v: VENT },
  );
  scrubberPipes(
    D,
    pipe(D)
      .v(23, 5, 32).dot("s", [23, 4]).h(24, 29, 6).dot("s", [30, 6], [24, 10])
      .h(6, 22, 14).v(5, 11, 14).dot("s", [5, 10], [4, 14])
      .h(25, 39, 14).v(39, 11, 13).dot("-", [24, 14]).dot("s", [39, 10], [40, 14], [26, 13], [18, 13])
      .h(4, 22, 19).dot("s", [3, 19], [13, 18])
      .h(24, 41, 19).dot("s", [42, 19], [27, 18]).v(35, 18, 18).dot("s", [35, 17]).v(33, 18, 18).dot("s", [33, 17])
      .h(3, 22, 24).dot("s", [2, 24], [7, 23], [12, 23], [18, 23])
      .h(24, 41, 24).dot("s", [42, 24], [30, 23], [37, 23])
      .h(9, 22, 29).dot("s", [8, 29], [16, 28]).h(24, 35, 29).dot("s", [36, 29])
      .h(6, 22, 32).dot("s", [5, 32], [20, 33], [14, 31]).v(8, 33, 34).dot("O", [8, 35])
      .h(24, 38, 32).dot("s", [39, 32], [33, 33])
      .rows(),
  );
  // What keeps her reactor, and what her scientists bring their samples to
  D.put(19, 34, o(FR.COOLANT_TANK, { name: "coolant tank" })).put(18, 33, at(FR.COOLANT_DRUM, -6, 0), at(FR.COOLANT_DRUM, 6, -4)).put(25, 34, FR.ROD_RACK);
  D.put(20, 1, FR.ASSAY_BENCH).put(15, 1, o(FR.ASSAY_BENCH, { name: "second assay bench", desc: "The good one is by the telescope. This is the one the kettle was found on." })).put(17, 11, FR.SIGNAL_RACK);
  // The original's own science and medicine, for whoever knows how: research, and people grown again
  D.put(18, 29, "/obj/machinery/rnd/production/circuit_imprinter").put(19, 29, "/obj/machinery/rnd/production/protolathe").put(20, 29, comp("rdconsole/core", "development console", SOUTH)).put(23, 29, "/obj/machinery/rnd/destructive_analyzer").put(24, 29, o("/obj/machinery/rnd/server", { name: "development server" }));
  D.put(26, 11, start("mind")).put(21, 29, "/obj/machinery/recharge_station", start("unit"));
  D.put(4, 19, comp("scan_consolenew", "sequence console", NORTH)).put(5, 19, "/obj/machinery/dna_scannernew").put(6, 19, comp("cloning", "continuity console", NORTH)).put(7, 19, o("/obj/machinery/clonepod", { name: "continuity pod", desc: "Company property, and so is whoever comes out of it, for the first ten minutes." }));
  return D.toMap();
}
SHIP_TEMPLATES.perihelion = perihelion;
