// What Candlewick is made of and furnished with (a departure, docs/2026-12-21-frontier.md): its areas, its walls and
// doors, the shops' signs and stalls, the great lamp, the harbour's furniture and the counters that pay out. Its people
// are in candlewick_people.ts and its rooms are drawn in candlewick_rooms.ts.
//
// Sprites: tools/scripts/art/make_frontier_candlewick_icons.py.
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Stack } from "../items/items";
import { Structure } from "../objects/structures";
import { pick, prob } from "../util";
import { o } from "../overmap/drafting";
import { CANDLEWICK_ACCESS } from "./access";

export const ICONS = "icons/vm/space/fr_candlewick";
export const FLOOR_ICONS = "icons/vm/space/fr_candlewick_floor";
export const LAMP_ICONS = "icons/vm/space/fr_candlewick_lamp";
export const POST_ICONS = "icons/vm/space/fr_candlewick_post";
export const FOLK_ICONS = "icons/vm/space/fr_candlewick_folk";

// ================= areas =================
export const AREA = "/area/candlewick";
const amb = (...names: string[]) => names.map((n) => `sound/ambience/${n}.ogg`);
defineType(AREA, "/area", {
  name: "Candlewick",
  icon: "icons/turf/areas",
  iconState: "bar",
  requiresPower: true,
  hasGravity: true,
  blobAllowed: false,
  validTerritory: false,
  ambientsounds: amb("ambigen1", "ambigen3", "ambigen10", "ambigen12"),
});
const area = (id: string, name: string, vars: Record<string, unknown> = {}) => {
  const path = `${AREA}/${id}`;
  defineType(path, AREA, { name: `Candlewick - ${name}`, ...vars });
  return path;
};
const dock = { ambientsounds: amb("ambitech", "ambitech2", "shipambience") };
const works = { ambientsounds: amb("ambiatmos", "ambiatmos2", "ambitech3") };
const dark = { ambientsounds: amb("ambimaint", "ambimaint2", "ambimaint3", "ambimaint4") };
export const AREAS = {
  market: area("market", "Lamp Market", { ambientsounds: amb("ambigen10", "ambigen12", "ambinice") }),
  ring: area("ring", "the Round", {}),
  tavern: area("tavern", "The Last Inch", { ambientsounds: amb("ambigen10", "ambigen13") }),
  outfitter: area("outfitter", "Needle & Vacuum"),
  chandler: area("chandler", "Ship's Chandlery"),
  gunsmith: area("gunsmith", "Fairweather Arms"),
  assay: area("assay", "Assay Office"),
  exchange: area("exchange", "Contracts Exchange"),
  tallow: area("tallow", "Tallow Workshop", { ambientsounds: amb("ambicha2", "ambigen12") }),
  bunkhouse: area("bunkhouse", "Bunkhouse"),
  harbourmaster: area("harbourmaster", "Harbourmaster's Office"),
  tower: area("tower", "Harbour Control", dock),
  clinic: area("clinic", "Open Clinic"),
  chapel: area("chapel", "Chapel of the Spare Light", { ambientsounds: amb("ambicha1", "ambicha3", "ambicha4", "ambiholy2") }),
  walk: area("walk", "the Long Walk", { ambientsounds: amb("ambinice", "seag1") }),
  gallery: area("gallery", "Lantern Gallery", { ambientsounds: amb("ambispace", "ambispace2", "ambinice") }),
  parlour: area("parlour", "The Short Straw"),
  alley: area("alley", "Snuff Alley", dark),
  garden: area("garden", "Terrace Gardens", { ambientsounds: amb("ambinice") }),
  customs_west: area("customs_west", "West Gate"),
  customs_east: area("customs_east", "East Gate"),
  lost: area("lost", "Lost Property"),
  baths: area("baths", "Wash House"),
  cellar: area("cellar", "Cooper's Cellar", dark),
  names: area("names", "Wall of Names", { ambientsounds: amb("ambicha3", "ambicha4") }),
  power: area("power", "Power Plant", { ambientsounds: amb("ambisin1", "ambisin2", "ambitech2") }),
  air: area("air", "Air Plant", works),
  mine: area("mine", "Old Number One", { ambientsounds: amb("ambimine", "ambicave") }),
  warehouse: area("warehouse", "Bonded Warehouse", dark),
  bay1: area("bay1", "Great Bay One", dock),
  bay2: area("bay2", "Great Bay Two", dock),
  bay3: area("bay3", "Great Bay Three", dock),
  bay4: area("bay4", "Great Bay Four", dock),
  berth_nanotrasen: area("berth_nanotrasen", "Company Berth", dock),
  berth_settlers: area("berth_settlers", "Colonies' Berth", dock),
  berth_syndicate: area("berth_syndicate", "Syndicate Berth", dock),
  berth_lizard: area("berth_lizard", "Imperial Berth", dock),
  /** The rock itself, and the mouths of the harbour: nothing here draws power */
  rock: area("rock", "the Rock", { requiresPower: false, ambientsounds: amb("ambicave") }),
} as const;
export type AreaId = keyof typeof AREAS;

// ================= what it is built of =================
export const WALL = "/turf/closed/wall/candlewick";
defineType(WALL, "/turf/closed/wall", { name: "port wall", desc: "Iron plate over living rock, painted the colour of old wax so many times that its corners have gone round.", color: "#fff0cc" });
export const STRONG_WALL = "/turf/closed/wall/r_wall/candlewick";
defineType(STRONG_WALL, "/turf/closed/wall/r_wall", { name: "harbour wall", desc: "A yard of plate between you and somebody else's landing.", color: "#f2e6cf" });
export const HARBOUR_DOOR = "/turf/closed/indestructible/harbour_door";
defineType(HARBOUR_DOOR, "/turf/closed/indestructible", { name: "harbour door", desc: "Two leaves of striped plate, each the weight of a ship. They open for a ship with a berth, and for nothing else.", icon: ICONS, iconState: "harbour_door", smooth: 0 });
export const TIMBER = "/turf/closed/wall/mineral/wood";
export const PORT_FALSE_WALL = o("/obj/structure/falsewall", { name: "port wall", desc: "Iron plate over living rock. This one's paint is worn, at about the height of a hand.", color: "#fff0cc" });

// ================= signs =================
const SIGN = "/obj/structure/sign/candlewick";
defineType(SIGN, "/obj/structure/sign", { name: "shop sign", desc: "A painted board on an iron bracket.", icon: ICONS, iconState: "sign_store", buildableSign: 0 });
const sign = (id: string, name: string, desc: string) => {
  defineType(`${SIGN}/${id}`, SIGN, { name, desc, iconState: `sign_${id}` });
  return `${SIGN}/${id}`;
};
export const SIGNS = {
  snuffer: sign("snuffer", "The Last Inch", "A brass snuffer, coming down on a candle with an inch left in it. The tavern. It has never closed; the painter thought that was funny."),
  outfitter: sign("outfitter", "Needle & Vacuum", "A coat, cut well. Clothes, boots, bags, and suits for where there isn't any air."),
  chandler: sign("chandler", "Ship's Chandlery", "An anchor, which nobody in the Reach has any use for. Everything a ship runs out of."),
  gunsmith: sign("gunsmith", "Fairweather Arms", "A pistol with its hammer down. Underneath, in small letters: UNLOADED INDOORS."),
  assay: sign("assay", "Assay Office", "A pair of scales. They buy ore here, by weight, without asking whose."),
  clinic: sign("clinic", "Open Clinic", "A red heart with a white cross in it. Anybody. Any flag. Bleeding first, paperwork after."),
  chapel: sign("chapel", "Chapel of the Spare Light", "A flame in a bowl. No god's name is on the sign, or anywhere inside."),
  bunkhouse: sign("bunkhouse", "Bunkhouse", "A made bed, and somebody's breath going up from it. Newcomers this way."),
  harbourmaster: sign("harbourmaster", "Harbourmaster", "A ship's wheel in gold on red. Berths, manifests, complaints."),
  contracts: sign("contracts", "Contracts Exchange", "A paper with a seal on it. Work, and who is paying."),
  customs: sign("customs", "Port Gate", "A rubber stamp. The port charges for berths, not for questions."),
  garden: sign("garden", "Terrace Gardens", "A sprig in a pot."),
  gallery: sign("gallery", "Lantern Gallery", "An eye with a sun in it. Keep going until there is no more port."),
  works: sign("works", "Power Plant", "A bolt. Port staff only, and it means it."),
  air: sign("air", "Air Plant", "Three lines of wind. Port staff only."),
  mine: sign("mine", "Old Number One", "A pick. The first hole anybody dug here. It isn't worked now."),
  tallow: sign("tallow", "Tallow & Daughter", "Two candles on one wick, the way they come off the rack. Dipped here, every day, by hand."),
  store: sign("store", "Stores", "A crate with its lid nailed down."),
};
const BANNER = "/obj/structure/sign/candlewick_banner";
defineType(BANNER, "/obj/structure/sign", { name: "Candlewick's banner", desc: "One candle, lit, on dark cloth. Nobody fights under it. That is the entire idea.", icon: ICONS, iconState: "banner_candlewick", buildableSign: 0 });
const banner = (id: string, name: string, desc: string) => {
  defineType(`${BANNER}/${id}`, BANNER, { name, desc, iconState: `banner_${id}` });
  return `${BANNER}/${id}`;
};
export const BANNERS = {
  candlewick: BANNER,
  nanotrasen: banner("nanotrasen", "Company banner", "Nanotrasen's letters, white on blue. This berth is leased to the Company until the Company says otherwise, and the rent is paid in advance."),
  lizard: banner("lizard", "Imperial banner", "The Empire's gold sun on green. The berth behind it is let to the Empire, who refer to it as a province."),
  syndicate: banner("syndicate", "red banner", "A serpent on red. The lease is in the name of a firm that sells filing cabinets."),
  settlers: banner("settlers", "Colonies' banner", "A dandelion clock, blowing, on teal. The Free Colonies pay for this berth in seed potatoes, and are never late."),
};
export const NEON = `${SIGN}/neon`;
defineType(NEON, SIGN, { name: "neon sign", desc: "Pink tubes, half of them working. The arrow points at a wall.", iconState: "neon", lightRange: 3, lightPower: 0.8, lightColor: "#ff5aa8" });
export const RULES_SIGN = `${SIGN}/rules`;
defineType(RULES_SIGN, SIGN, { name: "Rules of the Port", desc: "Nine rules, in letters large enough that nobody can say they missed them.", iconState: "rules" });
export const SLIPS = `${SIGN}/slips`;
defineType(SLIPS, SIGN, { name: "wall of slips", desc: "Work wanted, work offered, three proposals of marriage and a ship for sale (\"one careful owner, now deceased\"). The real contracts are on the boards.", iconState: "slips" });
export const PIGEONHOLES = `${SIGN}/pigeonholes`;
defineType(PIGEONHOLES, SIGN, { name: "pigeonholes", desc: "Post for crews who may call next week, or next year. Some of the paper has gone brown.", iconState: "pigeonholes" });
export const TIMBERS = `${SIGN}/timbers`;
defineType(TIMBERS, SIGN, { name: "pit props", desc: "Old timber, holding up older rock.", iconState: "timbers", layer: 4.2 });
export const TALLIES = `${SIGN}/tallies`;
defineType(TALLIES, SIGN, { name: "scratched tallies", desc: "Days, in fives, cut with a pick. There are a great many. Under the last of them somebody has drawn a lamp.", iconState: "tallies" });
const AWNING = "/obj/structure/sign/candlewick_awning";
defineType(AWNING, "/obj/structure/sign", { name: "awning", desc: "Striped cloth. There has never been any rain. People simply felt that a shop should have one.", icon: ICONS, iconState: "awning_red_m", buildableSign: 0, layer: 4.3 });
export const awning = (colour: string, part: "l" | "m" | "r") => o(AWNING, { iconState: `awning_${colour}_${part}`, pixelY: 32 });
export const LAMP_STRING = "/obj/structure/sign/candlewick_lamps";
defineType(LAMP_STRING, "/obj/structure/sign", { name: "string of lamps", desc: "Paper lamps on a wire, one for each ship that has come home late. They are lit again when it does.", icon: ICONS, iconState: "lamp_string", buildableSign: 0, layer: 4.4, lightRange: 3, lightPower: 0.7, lightColor: "#ffc47a" });

/** The Rules of the Port, as they are read off the board */
export const RULES = [
  "No weapon is raised in Candlewick. Not first, not second, not to make a point.",
  "A quarrel between flags stops at the harbour door. It will still be there when you leave.",
  "Any ship in want of air, fuel or a doctor gets a berth. Payment is discussed when everybody is breathing.",
  "A berth is a floor to stand on, not ground to hold. No flag is planted here.",
  "What was said in the tavern was said in the tavern.",
  "The port asks what is in your hold, not where you got it.",
  "Weigh your ore on our scales or don't sell it here.",
  "Nobody puts out a light that somebody else lit.",
  "Break any of these, and the harbour doors will not know your ship.",
];
class RulesBoard extends Structure {
  override type = RULES_SIGN;
  private read(user: Mob) {
    user.toChat(`<span class='notice'><b>RULES OF THE PORT OF CANDLEWICK</b></span><br>${RULES.map((r, i) => `<b>${i + 1}.</b> ${r}`).join("<br>")}`);
  }
  override attackHand(user: Mob): boolean {
    this.read(user);
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(...RULES.map((r, i) => `${i + 1}. ${r}`));
    return out;
  }
}
registerType(RULES_SIGN, RulesBoard);

// ================= things that stand about =================
const thing = (id: string, name: string, desc: string, vars: Record<string, unknown> = {}) => {
  const path = `/obj/structure/candlewick/${id}`;
  defineType(path, "/obj/structure/candlewick", { name, desc, iconState: id, ...vars });
  return path;
};
defineType("/obj/structure/candlewick", "/obj/structure", { name: "fitting", desc: "Part of the port.", icon: ICONS, anchored: true, density: true, maxIntegrity: 300, moveResist: 1e9 });
const candle = { density: false, lightRange: 2, lightPower: 0.8, lightColor: "#ffb95a", layer: 2.95 };
const wax = { density: false, layer: 2.06, mouseOpacity: 0 };
const OVERHEAD = { density: false, layer: 4.6, mouseOpacity: 0 };
export const THINGS = {
  bollard: thing("bollard", "fuel bollard", "Plasma, by the hose. The hose is locked to the port's meter; ask at the chandlery for a canister and spare everybody the paperwork."),
  cleat: thing("cleat", "mooring cleat", "Iron, with two turns of line on it. The lines are for show. The clamps under the pad are not.", { density: false }),
  rope: thing("rope", "coil of rope", "Coiled the way somebody was taught to.", { density: false }),
  padLamp: thing("pad_lamp", "pad lamp", "It winks at whoever is coming in.", { density: false, lightRange: 5, lightPower: 0.7, lightColor: "#ffb95a" }),
  gantryL: thing("gantry_l", "travelling gantry", "It takes the heavy end of things.", OVERHEAD),
  gantryM: thing("gantry_m", "travelling gantry", "It takes the heavy end of things.", OVERHEAD),
  gantryR: thing("gantry_r", "travelling gantry", "It takes the heavy end of things.", OVERHEAD),
  gantryHook: thing("gantry_hook", "gantry hook", "Do not stand under it. It says so, on the hook, where you can read it from underneath.", { ...OVERHEAD, lightRange: 15, lightPower: 0.9, lightColor: "#ffe6b8" }),
  candles1: thing("candles_1", "candles", "Lit for somebody, and left.", candle),
  candles2: thing("candles_2", "candles", "Lit for somebody, and left.", candle),
  candles3: thing("candles_3", "candles", "Lit for somebody, and left.", candle),
  wax1: thing("wax_1", "spilt wax", "It has been here longer than the floor has.", wax),
  wax2: thing("wax_2", "spilt wax", "It has been here longer than the floor has.", wax),
  wax3: thing("wax_3", "spilt wax", "It has been here longer than the floor has.", wax),
  keeper: thing("first_keeper", "the First Keeper", "Bronze, gone green. A figure in a miner's coat, holding up a lamp. The plate reads: SHE STAYED BEHIND TO KEEP IT LIT, SO THAT WE COULD FIND THE WAY BACK. Nobody alive knows her name; the plate apologises for this too."),
  cask: thing("cask", "cask", "Oak, which is worth more than what is in it. What is in it is quite good."),
  railV: thing("rail_v", "rails", "Narrow gauge, and rusted to the sleepers.", { density: false, layer: 2.05 }),
  railH: thing("rail_h", "rails", "Narrow gauge, and rusted to the sleepers.", { density: false, layer: 2.05 }),
  cart: thing("mine_cart", "mine cart", "The last load ever cut from Old Number One. Nobody came to tip it out."),
  lampPost: thing("lamp_post", "lamp post", "Iron, four lamps and a crow's nest for a moth. Somebody winds a ribbon round it when a ship is overdue.", { icon: POST_ICONS, lightRange: 6, lightPower: 0.9, lightColor: "#ffc47a", density: true, layer: 4.2 }),
  crateFruit: thing("goods_fruit", "crates of fruit", "Apples, mostly. Some of them are looking at you.", {}),
  cloth: thing("goods_cloth", "bolts of cloth", "Every colour there is a flag for, and several there aren't."),
  charts: thing("goods_charts", "a barrel of charts", "Rolled, tied and mostly wrong."),
  fish: thing("goods_fish", "char on ice", "Isenmark ice, Isenmark fish. Six days out of the lake and still offended."),
  pots: thing("goods_pots", "pots and pans", "They have been hung in order of size, and then sold out of order."),
  model: thing("ship_model", "model of a ship", "The Tallow Queen, first ship ever to berth here. Every rope is there. So is the dent."),
  lens: thing("found_lens", "the Found Lens", "A lens as wide as your arms, clear as water, standing in the rock where the miners broke through to it. Nobody ground it: there are no marks. There is light in it, and there is nothing behind it for the light to come from.", { lightRange: 6, lightPower: 1.2, lightColor: "#ffcf6a" }),
};

/** Something that answers an open hand: a sound, and one of a few things it has to say */
class Touchable extends Structure {
  protected rested = 0;
  protected ready(wait: number) {
    if (world.time < this.rested) return false;
    this.rested = world.time + wait;
    return true;
  }
}
const BELL = thing("bell", "the port bell", "It is rung for a ship lost, and for a ship found. The two are rung the same, and everybody stops to hear which.");
class PortBell extends Touchable {
  override type = BELL;
  override attackHand(user: Mob): boolean {
    if (!this.ready(100)) return true;
    this.playSound("sound/effects/gong.ogg", 60, false, 14);
    user.visibleMessage(`<span class='notice'>${e(user.name)} rings the port bell.</span>`, "<span class='notice'>You ring the bell. All over the market, heads come up.</span>");
    return true;
  }
}
registerType(BELL, PortBell);

const FLAME = thing("spare_flame", "the Spare Light", "A flame in a stone bowl. It was lit from the great lamp a long time ago, in case the lamp should ever go out. It has been used twice.", { lightRange: 6, lightPower: 1.1, lightColor: "#ffb04a" });
class SpareLight extends Touchable {
  override type = FLAME;
  override attackHand(user: Mob): boolean {
    if (this.ready(30)) user.toChat(`<span class='notice'>${pick(["You hold your hands to the flame. It is only a flame. It helps.", "The flame leans towards you, the way they do.", "You think of somebody. The flame goes on.", "Warm. For a moment the rock over your head weighs nothing."])}</span>`);
    return true;
  }
}
registerType(FLAME, SpareLight);

const TELESCOPE = thing("telescope", "brass telescope", "Free, for once. A card on the stand says PLEASE DO NOT LOOK AT THE LANTERN, and under it, in another hand, HE DID.");
const SIGHTS = [
  "The Lantern: a hard gold point with a ring of its own light round it. You look away in time.",
  "A world with rings, seen on edge: one bright scratch on the black.",
  "A freighter, a long way out, showing the wrong lights. It sees something, and shows the right ones.",
  "Two small moons, passing. One of them seems to hesitate.",
  "Lights on a night side. Somebody lives there. You count eleven, and then twelve.",
  "Nothing at all, for a long time. Then a flicker, like a door being shut.",
  "A cloud with the Lantern behind it, red at the edges and gold in the middle, and bigger than anything has a right to be.",
  "A line of drifting plates and girders. That was a ship. You can still read some of her name.",
  "Candlewick's own beam, going out over your head and into the dark, further than you can follow it.",
];
class Telescope extends Touchable {
  override type = TELESCOPE;
  override attackHand(user: Mob): boolean {
    if (!this.ready(20)) return true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} puts an eye to the telescope.</span>`, `<span class='notice'>You put your eye to the glass. ${pick(SIGHTS)}</span>`);
    return true;
  }
}
registerType(TELESCOPE, Telescope);

/** The great lamp: one object 96 pixels wide over a plinth three tiles by three, which the lamp's own tile and PLINTH stand in */
export const LAMP = "/obj/structure/candlewick/lamp";
defineType(LAMP, "/obj/structure/candlewick", {
  name: "the Lamp of Candlewick",
  desc: "Three times the height of a person: a brass drum, a cage, and a lens in rings with a light behind it that nobody has ever replaced. The miners found it already burning, and built a port to have an excuse for keeping it. Its beam goes up a shaft in the rock, and can be seen from every world in the Reach.",
  icon: LAMP_ICONS,
  iconState: "lamp",
  pixelX: -32,
  layer: 4.5,
  lightRange: 17,
  lightPower: 1.4,
  lightColor: "#ffd58a",
  resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1,
});
export class GreatLamp extends Touchable {
  override type = LAMP;
  override attackHand(user: Mob): boolean {
    if (this.ready(30)) user.toChat("<span class='notice'>You lay a hand on the brass. It is as warm as an animal, and it hums.</span>");
    return true;
  }
}
registerType(LAMP, GreatLamp);
export const PLINTH = "/obj/structure/candlewick/plinth";
defineType(PLINTH, "/obj/structure/candlewick", { name: "the lamp's steps", desc: "Three steps of stone, hollowed in the middle and white with a century of other people's candles.", icon: null, iconState: "", mouseOpacity: 0 });

// ================= the assay counter: ore for cash =================
export const ASSAY = thing("scales", "assay counter", "Put ore on the pan and the office pays for it, in cash, at the rates on the wall.", { icon: ICONS });
/** What a sheet's worth of each ore fetches, in credits */
export const ORE_RATES: Record<string, number> = { "/obj/item/stack/ore/glass": 1, "/obj/item/stack/ore/iron": 2, "/obj/item/stack/ore/plasma": 12, "/obj/item/stack/ore/silver": 14, "/obj/item/stack/ore/gold": 16, "/obj/item/stack/ore/uranium": 22, "/obj/item/stack/ore/titanium": 24, "/obj/item/stack/ore/diamond": 45, "/obj/item/stack/ore/bluespace_crystal": 50, "/obj/item/stack/ore/bananium": 60 };
const NOTES = [1000, 500, 200, 100, 50, 20, 10, 1];
/** Cash in as few notes as it takes, put in the seller's hands or at their feet */
function pay(user: Mob, credits: number) {
  let left = Math.round(credits);
  for (const n of NOTES) {
    const count = Math.floor(left / n);
    if (!count) continue;
    left -= count * n;
    const cash = world.spawn<Stack>(`/obj/item/stack/spacecash/c${n}`, user.getTurf(), { amount: count });
    if (cash) user.putInHands(cash);
  }
}
class AssayCounter extends Structure {
  override type = ASSAY;
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<b>Today's rates:</b> ${Object.entries(ORE_RATES).map(([p, n]) => `${p.split("/").pop()!.replace("_", " ").replace("glass", "sand")} ${n}`).join(", ")} credits a piece.`);
    return out;
  }
  private weigh(I: Item): number {
    const rate = Object.entries(ORE_RATES).find(([p]) => I.isType(p))?.[1];
    if (!rate || !(I instanceof Stack)) return 0;
    const n = I.amount;
    if (!I.use(n)) return 0;
    return rate * n;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    // A bag of ore is tipped out whole
    const bag = I.isType("/obj/item/storage/bag/ore");
    const lots = bag ? ([...I.contents] as Item[]) : [I];
    let total = 0;
    for (const lot of lots) total += this.weigh(lot);
    if (total) {
      this.playSound("sound/machines/ping.ogg", 40, false);
      user.toChat(`<span class='notice'>The pans swing, and settle. The assay office pays you ${total} credits.</span>`);
      pay(user, total);
      return true;
    }
    if (bag) {
      user.toChat("<span class='warning'>There is no ore in it that the office buys.</span>");
      return true;
    }
    return super.attackBy(I, user, params);
  }
}
registerType(ASSAY, AssayCounter);
export { pay as payCash };

// ================= the stalls: vending machines with a roof on =================
export const STALL = "/obj/machinery/vending/candlewick";
defineType(STALL, "/obj/machinery/vending", { name: "market stall", desc: "A cart under a striped roof. Prices are on the card.", icon: ICONS, iconState: "stall_fruit", products: {}, contraband: {}, premium: {}, refillCanister: null, circuit: null, defaultPrice: 20, extraPrice: 80, paymentDepartment: "PORT", onstationOverride: true, tiltable: false, maxIntegrity: 400, lightRange: 3, lightPower: 0.7, lightColor: "#ffc47a" });
type Goods = Record<string, number>;
const I_ = "/obj/item/";
const S_ = "/obj/item/reagent_containers/food/snacks/";
const D_ = "/obj/item/reagent_containers/food/drinks/";
const goods = (prefix: string, g: Goods): Goods => Object.fromEntries(Object.entries(g).map(([k, v]) => [prefix + k, v]));
const stall = (id: string, look: string | null, name: string, desc: string, slogans: string[], price: number, extra: number, products: Goods, premium: Goods = {}, contraband: Goods = {}, vars: Record<string, unknown> = {}) => {
  const path = `${STALL}/${id}`;
  defineType(path, STALL, { name, desc, ...(look ? { iconState: `stall_${look}` } : {}), productSlogans: slogans.join(";"), defaultPrice: price, extraPrice: extra, products, premium, contraband, ...vars });
  return path;
};
const CASE = (state: string) => ({ icon: "icons/obj/vending", iconState: state });
export const STALLS = {
  noodles: stall("noodles", "noodles", "Ink's Noodles", "Two vats, one ladle, and a queue. The broth was started before the port had a name.", ["Hot, long, and cheap!", "Bowl's a bowl, whoever's holding it.", "Don't ask about the broth. It's proud."], 15, 45,
    { ...goods(S_, { "spaghetti/pastatomato": 8, "soup/stew": 6, "soup/hotchili": 6, "fishandchips": 5, "fries": 8 }), ...goods(D_, { dry_ramen: 10, "mug/tea": 10 }) }, goods(S_, { "pie/meatpie": 4 }), goods(S_, { fishfingers: 4 })),
  charts: stall("charts", "charts", "Dead Reckoning", "Charts, star tables and things to look through. Every chart is guaranteed to have been right once.", ["Here be prices!", "Somebody's been there. Buy it off them.", "Lost? You wouldn't be if you'd stopped here first."], 60, 250,
    goods(I_, { gps: 6, "twohanded/binoculars": 4, "flashlight/lantern": 8, camera: 3, t_scanner: 3, pen: 10 }), goods(I_, { "clothing/glasses/meson": 3, field_scanner: 3 })),
  candles: stall("candles", "candles", "Tallow & Daughter", "Candles in every size there is a sorrow for.", ["Light one for somebody.", "Beeswax, tallow, and one we don't talk about.", "It's not dark. You just haven't bought a candle."], 10, 60,
    goods(I_, { candle: 30, "storage/fancy/candle_box": 8, "storage/box/matches": 12, "lighter/greyscale": 6 }), goods(I_, { "candle/infinite": 3, "flashlight/lamp/green": 2 })),
  fruit: stall("fruit", "fruit", "The Green Cart", "Up from the terrace this morning, with the dirt still on.", ["Real fruit! Off real plants!", "Squeeze it, you've bought it.", "An apple a day, that's all the clinic asks."], 8, 30,
    goods(`${S_}grown/`, { apple: 12, banana: 8, "citrus/orange": 10, berries: 10, tomato: 10, carrot: 10, potato: 12 }), goods(`${S_}grown/`, { watermelon: 4, pumpkin: 3 })),
  relics: stall("relics", "relics", "Provenance", "Things out of other people's holds. The card says ALL SALES FINAL, and ALL STORIES TRUE.", ["That's very old. Probably.", "It fell off a ship. The ship fell off something too.", "You break it, it was worth a fortune."], 45, 300,
    goods(I_, { "toy/cards/deck": 4, "storage/pill_bottle/dice": 4, "coin/iron": 10, "coin/silver": 4, "instrument/harmonica": 3, "toy/plush/carpplushie": 3, "clothing/mask/cigarette/pipe": 4 }), goods(I_, { "instrument/violin": 1, "coin/gold": 2, "clothing/head/bowler": 2 }), goods(I_, { "clothing/mask/bandana/black": 3 })),
  rope: stall("rope", "rope", "Knots & Bights", "Line, tape, patches and the small hardware of not dying.", ["One hand for the ship!", "You can't have too much rope. People have tried.", "Buy the extinguisher. Buy it before."], 25, 120,
    goods(I_, { "stack/cable_coil": 8, "extinguisher/mini": 6, crowbar: 6, "flashlight/flare": 12, "tank/internals/emergency_oxygen/engi": 8, "clothing/mask/breath": 8, "storage/toolbox/emergency": 3 }), goods(I_, { "tank/internals/emergency_oxygen/double": 4 })),
  wardrobe: stall("wardrobe", null, "fitting cabinet", "Everything a person can decently be seen in, hung by size, species and optimism.", ["That's you, that is.", "We take in, we let out, we don't gossip.", "Four sleeves? No extra charge."], 35, 180,
    goods(`${I_}clothing/`, { "under/color/random": 12, "under/pants/jeans": 6, "under/suit/tan": 3, "suit/jacket/leather": 3, "suit/jacket": 4, "suit/jacket/puffer": 4, "suit/hooded/wintercoat": 6, "suit/poncho": 4, "suit/poncho/red": 3, "shoes/workboots": 6, "shoes/winterboots": 6, "gloves/color/black": 6, "neck/scarf": 8, "head/ushanka": 4, "head/flatcap": 4 }),
    goods(`${I_}clothing/`, { "suit/jacket/leather/overcoat": 2, "suit/jacket/miljacket": 2, "neck/cloak": 2, "head/fedora": 2, "glasses/sunglasses": 3 }), {}, CASE("clothes")),
  suits: stall("suits", null, "vacuum locker", "Suits for outside. Each has a card pinned to it with the last time it was tested, and by whom.", ["Tested! On people!", "It's what's between you and it.", "Hold your breath, count to ten, buy a suit."], 220, 700,
    goods(I_, { "clothing/suit/space": 5, "clothing/head/helmet/space": 5, "tank/internals/oxygen": 8, "clothing/mask/gas": 6, "storage/backpack/duffelbag": 4, "storage/backpack/explorer": 4 }), goods(I_, { "clothing/shoes/magboots": 2, "tank/jetpack/carbondioxide": 2 }), {}, CASE("engivend")),
  chandlery: stall("chandlery", null, "chandler's counter", "Everything a ship runs out of, in the order that it runs out.", ["Air, light, and something to hit it with.", "If it holds a ship together, it's here.", "Buy two. The first one's for finding out."], 50, 320,
    goods(I_, { "stack/sheet/metal/fifty": 6, "stack/sheet/glass/fifty": 5, "stack/sheet/mineral/plasma": 40, "storage/toolbox/mechanical": 5, "storage/toolbox/electrical": 4, "weldingtool/largetank": 4, "stock_parts/cell/high": 6, extinguisher: 5, analyzer: 4, radio: 6, "storage/box/survival": 6 }), goods(I_, { "tank/internals/plasma/full": 4, "storage/belt/utility": 3, multitool: 3, "stack/sheet/plasteel": 20 }), {}, CASE("tool")),
  arms: stall("arms", null, "gunsmith's cabinet", "Behind glass, on hooks, each with a tag: a price, and the rule about indoors.", ["Fair weather, fair prices.", "Unloaded indoors. I'll know.", "Everything here has been fired once. By me."], 350, 1400,
    goods(I_, { "gun/ballistic/shotgun/doublebarrel": 3, "gun/ballistic/rifle/boltaction": 3, "gun/energy/disabler": 3, "storage/box/rubbershot": 6, "storage/box/lethalshot": 5, "ammo_box/a762": 10, "ammo_box/c38": 8, "clothing/suit/armor/vest": 3, "clothing/head/helmet": 3, "storage/belt/bandolier": 2, "kitchen/knife/combat/survival": 5 }), goods(I_, { "gun/ballistic/revolver/detective": 2, "gun/energy/laser": 2, "gun/energy/e_gun/mini": 2 }), {}, CASE("sec")),
  under: stall("under", null, "a coat, held open", "It has more pockets than a coat needs, and something in each.", ["Never saw you.", "Fell off a customs launch.", "Quality. Don't ask whose."], 400, 1600,
    goods(I_, { "clothing/mask/bandana/black": 5, "grenade/smokebomb": 4, "storage/box/zipties": 2, "pen/edagger": 1, "melee/classic_baton/telescopic": 1, "storage/toolbox/syndicate": 1, "clothing/gloves/color/yellow": 3 }), goods(I_, { "clothing/glasses/thermal": 1, "card/emag": 1 }), {}, { ...CASE("syndi"), lightRange: 0 }),
};

// ================= what runs it all =================
/** It makes more than the port will ever ask for, and nobody knows how: the cells beside it could carry a few rooms */
export const OLD_BANK = "/obj/machinery/power/rtg/old_bank";
defineType(OLD_BANK, "/obj/machinery/power/rtg", {
  name: "the Old Bank",
  desc: "A bank of accumulators the height of a door, older than the port and warm to the touch. Nobody has ever found where it is filled from. The engineers have agreed to stop looking.",
  icon: "icons/obj/power",
  iconState: "smes",
  powerGen: 150000,
  irradiate: false,
  lightRange: 3,
  lightPower: 0.8,
  lightColor: "#ffcf6a",
});

// ================= doors and lockers =================
export const STAFF = [CANDLEWICK_ACCESS];
/** A door in one of the port's walls: open to everybody, or to the port's staff */
export const door = (name: string, type = "/obj/machinery/door/airlock/public/glass", staff = false) => o(type, staff ? { name, reqAccess: STAFF } : { name });
/** Dust, webs, ends of things: what a place picks up when it is swept once a year */
export const grime = () => (prob(60) ? "/obj/effect/decal/cleanable/dirt" : pick(["/obj/effect/decal/cleanable/ash", "/obj/effect/decal/cleanable/oil", "/obj/item/cigbutt", "/obj/effect/decal/cleanable/cobweb"]));
