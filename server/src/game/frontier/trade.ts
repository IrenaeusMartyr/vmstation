// Buying and selling (a departure, docs/2026-12-21-frontier.md). A faction's credits are spent at its ships'
// requisitions consoles, and what is ordered comes down on that ship's cargo pad: within seconds when she lies at
// Candlewick, and after a wait and a carrier's fee anywhere else. What is set on the pad can be sold from the same
// console. What the faction's markers have put by (markers.ts) is sent for there too, and costs nothing.
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType, initial, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { exportItemAndContents } from "../cargo/exports";
import { Item } from "../../engine/item";
import { Living } from "../mobs/living";
import { Stack } from "../items/items";
import { FACTIONS, standings, type FactionId } from "./factions";
import { deedHooks, addCredits, spend } from "./influence";
import { stores } from "./markers";
import { SENTRY_CASE } from "./sentry";
import { CARGO_PAD, COOLANT_DRUM, FUEL_ROD, BILLY_CAN, FIELD_SCANNER, PHYSIC_CASE, SAMPLE_CASE, SURVEY_SLATE, SHELL, SHIP_PARTS } from "./parts";
import { ShipMachine, inHarbour, machinesOf, note, tellShip, type ShipState } from "./systems";
import { FLAG_ITEM } from "../overmap/claims";

// ---- what can be bought ----
export interface Ware {
  id: string;
  name: string;
  desc: string;
  cost: number;
  group: string;
  /** Type paths and how many; `<flag>` and `<sentry>` are the buyer's own */
  contains: [string, number][];
  /** Comes as it is, not in a crate: something that walks or rolls */
  loose?: boolean;
  /** Sold to nobody else */
  only?: FactionId;
}
const w = (group: string, id: string, name: string, cost: number, desc: string, contains: [string, number][], loose = false): Ware => ({ id, name, desc, cost, group, contains, loose });
const METAL = "/obj/item/stack/sheet/metal";
const GLASS = "/obj/item/stack/sheet/glass";
const PLASTEEL = "/obj/item/stack/sheet/plasteel";
const CABLE = "/obj/item/stack/cable_coil";
const TOWN = (id: string, name: string, cost: number, desc: string, contains: [string, number][]): Ware => ({ ...w("A town", id, name, cost, desc, contains), only: "settlers" });
export const WARES: Ware[] = [
  TOWN("town_house", "Crated house", 450, "Beds for four, a table, a rug and a front door. Stand where the door should be.", [["/obj/item/town_kit/house", 1]]),
  TOWN("town_hall", "Crated hall", 700, "The public hearth, the larder, a barrel of water and somewhere to argue.", [["/obj/item/town_kit/hall", 1]]),
  TOWN("town_works", "Crated workshop", 500, "A bench for a tinker, a blackboard for a teacher.", [["/obj/item/town_kit/works", 1]]),
  TOWN("town_physic", "Crated infirmary", 500, "The medicine chest, a sink and two cots.", [["/obj/item/town_kit/physic", 1]]),
  TOWN("town_bell", "Another bell", 900, "Cast at Candlewick, by somebody who asked no questions and wept a bit.", [["/obj/item/town_bell", 1]]),
  TOWN("town_winter", "Winter stores", 300, "Planks for the fire, gauze and ointment, and a great deal of soup.", [["/obj/item/stack/sheet/mineral/wood", 50], ["/obj/item/stack/medical/gauze", 1], ["/obj/item/stack/medical/ointment", 1], ["/obj/item/reagent_containers/food/snacks/beans", 12]]),
  w("The ship", "fuel", "Plasma canister", 900, "A canister for a fuel port. Wrench it on and stand back.", [["/obj/machinery/portable_atmospherics/canister/toxins", 1]], true),
  w("The ship", "fuel_sheets", "Solid plasma, 30 sheets", 500, "Goes into a fuel port by the handful: 10 mol a sheet.", [["/obj/item/stack/sheet/mineral/plasma", 30]]),
  w("The ship", "slugs", "Iron slugs, 6", 300, "For a breech cannon.", [[`${SHELL}/slug`, 6]]),
  w("The ship", "breachers", "Breaching shells, 4", 600, "For a breech cannon. These open a compartment.", [[`${SHELL}/breacher`, 4]]),
  w("The ship", "ions", "Ion shells, 4", 500, "For a breech cannon. These strip shields.", [[`${SHELL}/ion`, 4]]),
  w("The ship", "missiles", "Ship missiles, 4", 700, "For a missile rack.", [[`${SHELL}/missile`, 4]]),
  w("The ship", "hull", "Hull repair crate", 500, "Metal, plasteel, cable, a welder and a mask: everything a hole wants.", [[METAL, 50], [PLASTEEL, 15], [CABLE, 30], ["/obj/item/weldingtool/largetank", 1], ["/obj/item/clothing/head/welding", 1]]),
  w("The ship", "air", "Air for the ship", 350, "Two canisters of breathable air.", [["/obj/machinery/portable_atmospherics/canister/air", 2]], true),
  w("Claims", "flags", "Claim flags, 4", 200, "Your own colours, telescoping.", [["<flag>", 4]]),
  w("Claims", "outpost", "Shelter capsules, 2", 500, "Throw one down on open ground and it is a room with a bed, air and a medical kit in it.", [["/obj/item/survivalcapsule", 2]]),
  w("Claims", "outpost_big", "Luxury shelter capsule", 1200, "The same, with a carpet and a bar.", [["/obj/item/survivalcapsule/luxury", 1]]),
  w("Claims", "barricades", "Barricade grenades, 5", 350, "A wall where there wasn't one, for as long as you need it.", [["/obj/item/grenade/barrier", 5]]),
  w("Claims", "sentry", "Sentry gun", 800, "For a marker you would like to keep. It shoots at every faction but yours, and at anything with teeth.", [["<sentry>", 1]]),
  w("Claims", "mast", "Signal mast", 1200, "Stands by a marker of yours, which is then worth half as much influence again.", [["/obj/item/frontier_work_case/mast", 1]]),
  w("Claims", "auger", "Auger", 1000, "Stands by a marker of yours: twice the crates, twice the tolls.", [["/obj/item/frontier_work_case/auger", 1]]),
  w("Claims", "beacon", "Landing beacon", 700, "Stands by a marker of yours. Orders and pods can come down on it, and what is stacked on it can be sent up to your ship.", [["/obj/item/frontier_work_case/beacon", 1]]),
  w("Survey", "scanners", "Field scanners, 2", 250, "They tick.", [[FIELD_SCANNER, 2]]),
  w("Survey", "slate", "Survey slate", 120, "It knows the way to a world's three sight pegs. Take all three sights and the world is mapped.", [[SURVEY_SLATE, 1]]),
  w("Survey", "cases", "Sample cases, 2", 150, "Twelve jars in each. What they bring back goes on the assay bench.", [[SAMPLE_CASE, 2]]),
  w("Survey", "kit", "Landing party kit", 300, "Two locators, binoculars, flares and a small extinguisher. Patience not included.", [["/obj/item/gps", 2], ["/obj/item/twohanded/binoculars", 1], ["/obj/item/flashlight/flare", 6], ["/obj/item/extinguisher/mini", 1]]),
  w("Survey", "suits", "Space suits, 3", 600, "For worlds without air and days without a hull.", [["/obj/item/clothing/suit/space", 3], ["/obj/item/clothing/head/helmet/space", 3], ["/obj/item/clothing/mask/breath", 3], ["/obj/item/tank/internals/oxygen", 3]]),
  w("Survey", "mining", "Mining gear", 450, "Two drills' worth of getting on with it.", [["/obj/item/pickaxe/drill", 2], ["/obj/item/storage/bag/ore", 2], ["/obj/item/t_scanner/adv_mining_scanner", 1], ["/obj/item/clothing/glasses/meson", 2]]),
  w("Survey", "jetpacks", "Jetpacks, 2", 500, "Full.", [["/obj/item/tank/jetpack/oxygen", 2]]),
  w("Arms", "lasers", "Laser guns, 2", 1200, "Quiet, tidy, and flat after a dozen shots. Bring a recharger.", [["/obj/item/gun/energy/laser", 2]]),
  w("Arms", "shotguns", "Riot shotguns, 2, and shells", 1000, "For corridors, which is where most arguments happen.", [["/obj/item/gun/ballistic/shotgun/riot", 2], ["/obj/item/storage/box/lethalshot", 2]]),
  w("Arms", "disablers", "Disablers, 3", 600, "For arguments you would like to survive.", [["/obj/item/gun/energy/disabler", 3]]),
  w("Arms", "armour", "Armour vests and helmets, 3", 600, "Three sets, one size. Breathe in.", [["/obj/item/clothing/suit/armor/vest", 3], ["/obj/item/clothing/head/helmet", 3]]),
  w("Arms", "charges", "Breaching charges, 2", 500, "For doors that aren't yours.", [["/obj/item/grenade/c4", 2]]),
  w("Medicine", "firstaid", "First-aid kits, 3", 400, "Two for bruises and one for bad air.", [["/obj/item/storage/firstaid/regular", 2], ["/obj/item/storage/firstaid/o2", 1]]),
  w("Medicine", "trauma", "Trauma kits, 3", 600, "Cuts, burns and whatever the air was.", [["/obj/item/storage/firstaid/brute", 1], ["/obj/item/storage/firstaid/fire", 1], ["/obj/item/storage/firstaid/toxin", 1]]),
  w("Medicine", "blood", "Blood, 4 packs", 350, "O negative.", [["/obj/item/reagent_containers/blood/OMinus", 4]]),
  w("Survey", "billy", "Billy-can and dry stores", 120, "A can with a burner, and enough bread and beans for a first try.", [[BILLY_CAN, 1], ["/obj/item/reagent_containers/food/snacks/beans", 2], ["/obj/item/reagent_containers/food/snacks/store/bread/plain", 1]]),
  w("Medicine", "physic", "Physic case", 150, "Five simples, empty glass and a lid for notes: what a surgeon wants on a world.", [[PHYSIC_CASE, 1]]),
  w("Medicine", "defib", "Defibrillator", 700, "Nobody is coming to replace the crew you have.", [["/obj/item/defibrillator/loaded", 1]]),
  w("Provisions", "food", "Ship's stores", 200, "Flour, rice, milk, eggs and meat.", [["/obj/item/reagent_containers/food/condiment/flour", 2], ["/obj/item/reagent_containers/food/condiment/rice", 1], ["/obj/item/reagent_containers/food/condiment/milk", 2], ["/obj/item/storage/fancy/egg_box", 1], ["/obj/item/reagent_containers/food/snacks/meat/slab", 5]]),
  w("Provisions", "drink", "Something for the crew", 250, "Rum, whiskey and beer. The quartermaster signs for it, not the captain.", [["/obj/item/reagent_containers/food/drinks/bottle/rum", 1], ["/obj/item/reagent_containers/food/drinks/bottle/whiskey", 1], ["/obj/item/reagent_containers/food/drinks/beer", 6]]),
  w("Provisions", "seeds", "Seeds and a spade", 200, "Wheat, potatoes, tomatoes and carrots.", [["/obj/item/seeds/wheat", 2], ["/obj/item/seeds/potato", 2], ["/obj/item/seeds/tomato", 2], ["/obj/item/seeds/carrot", 2], ["/obj/item/shovel/spade", 1], ["/obj/item/cultivator", 1]]),
  ...(["memoranda", "draconic", "undertone", "furrow"] as const).map((t, i) => w("Phrasebooks", `book_${t}`, ["Reading the Minutes", "Draconic Without Teeth", "It Is Just a Cough", "Good Morning, Is That Your Goat?"][i], 150, `${["Nanotrasen's Memoranda", "The Empire's Draconic", "The Syndicate's Undertone", "The Colonies' Furrow"][i]}, up to about half of it. Listening does the rest.`, [[`/obj/item/phrasebook/${t}`, 1]])),
  w("Works", "rods", "Fuel rods, 2", 700, "For a flagship's reactor. Four burn at once. Do not lick.", [[FUEL_ROD, 2]]),
  w("Works", "coolant", "Coolant, 2 drums", 250, "Blue. Each fills half a tank.", [[COOLANT_DRUM, 2]]),
  w("Works", "metal", "Metal and glass, 50 of each", 250, "Walls and windows, as yet unassembled.", [[METAL, 50], [GLASS, 50]]),
  w("Works", "tools", "Tools and cable", 200, "One red box, one yellow box and a reel.", [["/obj/item/storage/toolbox/mechanical", 1], ["/obj/item/storage/toolbox/electrical", 1], [CABLE, 30]]),
  w("Works", "rcd", "Rapid construction device", 900, "Loaded, with two spare cartridges.", [["/obj/item/construction/rcd/loaded", 1], ["/obj/item/rcd_ammo", 2]]),
  w("Works", "generator", "Portable generator", 500, "It runs on plasma. A town starts with one.", [["/obj/machinery/power/port_gen/pacman", 1]], true),
  w("Works", "ripley", "Ripley, assembled", 3500, "A walking crane. It will also walk over people, if you let it.", [["/obj/mecha/working/ripley/mining", 1]], true),
];
/** A ware that comes in the buyer's own colours */
export const ownType = (t: string, f: FactionId = "nanotrasen") => (t === "<flag>" ? `${FLAG_ITEM}/${f}` : t === "<sentry>" ? `${SENTRY_CASE}/${f}` : t);
/** Only what this build of the game has */
const stocked = (f: FactionId) => WARES.filter((x) => (!x.only || x.only === f) && x.contains.some(([t, n]) => n && (typeExists(ownType(t)))));
/** How much more a carrier wants for bringing it out of harbour, and how long it takes, in deciseconds */
export const CARRIAGE = 1.25;
const HARBOUR_WAIT = 80;
const CARRIER_WAIT = 700;

const GIFTS: Record<string, { name: string; contains: [string, number, number][] }> = {
  ore: { name: "ore", contains: [["/obj/item/stack/sheet/metal", 20, 40], ["/obj/item/stack/sheet/mineral/titanium", 4, 10], ["/obj/item/stack/sheet/mineral/gold", 2, 6], ["/obj/item/stack/sheet/mineral/silver", 3, 8], ["/obj/item/stack/sheet/mineral/uranium", 0, 4]] },
  fuel: { name: "plasma", contains: [["/obj/item/stack/sheet/mineral/plasma", 18, 30]] },
  food: { name: "provisions", contains: [["/obj/item/reagent_containers/food/snacks/meat/slab", 3, 6], ["/obj/item/reagent_containers/food/snacks/grown/wheat", 4, 8], ["/obj/item/reagent_containers/food/snacks/grown/potato", 2, 5], ["/obj/item/reagent_containers/food/condiment/milk", 1, 2]] },
  science: { name: "samples", contains: [["/obj/item/stack/sheet/bluespace_crystal", 1, 3], ["/obj/item/stack/sheet/mineral/diamond", 1, 3], ["/obj/item/storage/firstaid/advanced", 0, 1]] },
};

// ---- the pad ----
export class CargoPad extends ShipMachine {
  override type = CARGO_PAD;
  private glow = false;
  override updateIcon() {
    this.iconState = this.glow ? "cargo_pad_active" : "cargo_pad";
    super.updateIcon();
  }
  flash(ds: number) {
    this.glow = true;
    this.updateIcon();
    this.addTimer(() => {
      this.glow = false;
      this.updateIcon();
    }, ds);
  }
}
registerType(CARGO_PAD, CargoPad);
export const padsOf = (st: ShipState): CargoPad[] => machinesOf(st, CargoPad).filter((P) => !P.wrecked);

/** Loose things standing on the pads */
export function onPads(st: ShipState): Atom[] {
  const out: Atom[] = [];
  for (const P of padsOf(st)) {
    for (const A of P.getTurf()?.contents ?? []) {
      if (A === P || A instanceof Living || (A as Atom & { anchored?: boolean }).anchored) continue;
      if (A.isType("/obj/item") || A.isType("/obj/structure/closet") || A.isType("/obj/machinery/portable_atmospherics") || A.isType("/obj/structure/ore_box")) out.push(A);
    }
  }
  return out;
}
/** The clearest of the pads: nothing dense on it, then the fewest things */
export function freePad(st: ShipState): Turf | null {
  const list = padsOf(st).map((P) => P.getTurf()).filter((T): T is Turf => !!T);
  if (!list.length) return null;
  const load = (T: Turf) => T.contents.filter((A) => A.density).length * 100 + T.contents.length;
  return [...list].sort((a, b) => load(a) - load(b))[0];
}

defineType("/obj/effect/temp_visual/supply_drop", "/obj/effect/temp_visual", { icon: SHIP_PARTS, iconState: "supply_drop", duration: 20, randomdir: false, layer: 5 });
/** Something comes down on her pad: a crate of things, or the things themselves */
export function deliver(st: ShipState, name: string, contains: [string, number][] | ((T: Turf) => Atom[]), loose: boolean, wait: number, done?: (made: Atom[]) => void, failed?: () => void, where: () => Turf | null = () => freePad(st)) {
  for (const P of padsOf(st)) P.flash(wait + 20);
  machinesOf(st, CargoPad)[0]?.addTimer(() => {
    const T = where();
    if (!T) {
      failed?.();
      return note(st, `${name}: no pad to set it down on. The carrier has taken it away again.`, true);
    }
    world.spawn("/obj/effect/temp_visual/supply_drop", T);
    T.playSound("sound/vm/space/supply_drop.ogg", 55, true);
    if (typeof contains === "function") {
      const made = contains(T);
      note(st, `${name} is on the pad.`);
      return done?.(made);
    }
    const made: Atom[] = [];
    const box = loose ? null : world.spawn("/obj/structure/closet/crate", T, { name: `crate (${name})` });
    for (const [type, n] of contains) {
      const t = ownType(type, st.faction);
      if (!n || !typeExists(t)) continue;
      if (t.startsWith("/obj/item/stack")) {
        let left = n;
        while (left > 0) {
          const S = world.spawn<Stack>(t, box ?? T, { amount: Math.min(left, 50) });
          left -= Math.max(1, S.amount);
          made.push(S);
        }
      } else for (let i = 0; i < n; i++) made.push(world.spawn(t, box ?? T));
    }
    note(st, `${name} is on the pad.`);
    done?.(box ? [box, ...made] : made);
  }, wait);
}

/** How long an order is on the way */
export const waitFor = (st: ShipState, beacon: boolean) => (inHarbour(st) && !beacon ? HARBOUR_WAIT : CARRIER_WAIT);
export const priceOf = (st: ShipState, W: Ware) => Math.ceil(W.cost * (inHarbour(st) ? 1 : CARRIAGE) * tradeHooks.dear());
/** Orders something onto her pad. A sentence when it can't be done */
export function order(st: ShipState, id: string, user: Mob, to = ""): string | null {
  const W = stocked(st.faction).find((x) => x.id === id);
  if (!W) return "Nobody sells that.";
  if (!padsOf(st).length) return "No working cargo pad aboard.";
  const beacon = () => tradeHooks.beacons(st.faction).find((B) => B.id === to)?.at ?? null;
  if (to && !beacon()) return "That beacon isn't lit.";
  const cost = priceOf(st, W);
  if (!spend(st.faction, cost)) return `That costs ${cost} credits, and the purse holds ${standings[st.faction].credits}.`;
  const wait = waitFor(st, !!to);
  note(st, `${W.name} ordered, ${cost} credits. ${Math.round(wait / 10)} seconds.`);
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} ordered ${W.name} (${cost}) for ${st.spec.name}`);
  deliver(st, W.name, W.contains, !!W.loose, wait, markBought, () => addCredits(st.faction, cost), to ? beacon : undefined);
  return null;
}
/** Sends for a crate of what the markers have put by */
export function collect(st: ShipState, kind: string): string | null {
  const G = Object.hasOwn(GIFTS, kind) ? GIFTS[kind] : null;
  const S = stores[st.faction] as Record<string, number>;
  if (!G || !S[kind]) return "Nothing of that has been put by.";
  if (!padsOf(st).length) return "No working cargo pad aboard.";
  S[kind]--;
  const contains = G.contains.map(([t, lo, hi]): [string, number] => [t, lo + Math.floor(Math.random() * (hi - lo + 1))]);
  deliver(st, G.name, contains, false, HARBOUR_WAIT, undefined, () => void S[kind]++);
  note(st, `A crate of ${G.name} from our markers is on its way.`);
  return null;
}

// ---- what can be sold ----
/** What Candlewick gives for things, each or by the sheet, first match wins; anything else goes by the station's old export
 *  list at a third of its price */
const PRICES: [string, number][] = [
  ["/obj/item/lantern_shard", 1500], [FIELD_SCANNER, 0], [FLAG_ITEM, 0], [SENTRY_CASE, 250], [SHELL, 20], ["/obj/structure/closet/crate", 10], ["/obj/structure/closet", 5],
  ["/obj/item/reagent_containers/food/snacks/spice", 45],
  // What only one world has
  ["/obj/item/stack/sheet/animalhide/merrow_pearl", 75], ["/obj/item/reagent_containers/food/snacks/merrow_oyster", 15], ["/obj/item/reagent_containers/food/snacks/merrow_kelp", 12], ["/obj/item/gloam_culture", 60], ["/obj/item/flashlight/lantern/gloam", 45],
  ["/obj/item/paper/carrow_tablet", 80], ["/obj/item/carrow_eye", 70], ["/obj/item/flashlight/lantern/carrow", 45],
  ["/obj/item/stack/ore/diamond", 90], ["/obj/item/stack/ore/bluespace_crystal", 70], ["/obj/item/stack/ore/gold", 24], ["/obj/item/stack/ore/silver", 14], ["/obj/item/stack/ore/titanium", 18], ["/obj/item/stack/ore/uranium", 20], ["/obj/item/stack/ore/plasma", 12], ["/obj/item/stack/ore/iron", 2], ["/obj/item/stack/ore", 1],
  ["/obj/item/stack/sheet/mineral/plasma", 10], ["/obj/item/stack/sheet/mineral/gold", 30], ["/obj/item/stack/sheet/mineral/silver", 18], ["/obj/item/stack/sheet/mineral/titanium", 22], ["/obj/item/stack/sheet/mineral/uranium", 25], ["/obj/item/stack/sheet/mineral/diamond", 110],
  ["/obj/item/stack/sheet/bluespace_crystal", 90], ["/obj/item/stack/sheet/metal", 1], ["/obj/item/stack/sheet/glass", 1], ["/obj/item/stack/sheet/plasteel", 15], ["/obj/item/stack/sheet/mineral/wood", 3], ["/obj/item/stack/sheet/mineral/sandstone", 1],
  ["/obj/item/stack/sheet/animalhide", 40], ["/obj/item/stack/sheet/bone", 8], ["/obj/item/stack/sheet/leather", 25],
  ["/obj/item/reagent_containers/food/snacks/meat", 12], ["/obj/item/reagent_containers/food/snacks/grown", 6], ["/obj/item/reagent_containers/food/snacks", 5],
  ["/obj/machinery/portable_atmospherics", 40],
];
const EXPORT_PART = 0.3;
/** What an event in the Reach does to trade (events.ts) */
export const tradeHooks = {
  /** How much more than usual a thing fetches */
  factor: (_A: Atom): number => 1,
  /** How much dearer the shop is */
  dear: (): number => 1,
  sold: (_st: ShipState, _A: Atom): void => {},
  /** Where else than the pad an order can come down (works.ts) */
  beacons: (_f: FactionId): { id: string; name: string; at: Turf }[] => [],
};
/** What came out of the shop: it goes back for half, and no event makes it dearer. Sheets can't be told apart once they
 *  are stacked, so their prices are low enough that buying them to sell never pays */
const bought = new WeakSet<Atom>();
export const markBought = (made: Atom[]) => {
  for (const A of made) for (const B of [A, ...A.getAllContents()]) bought.add(B);
};
/** What one thing is worth, without what is in it */
export function worthOf(A: Atom): number {
  if (bought.has(A) && !(A instanceof Stack)) return Math.floor(plainWorth(A, 1) / 2);
  return plainWorth(A, tradeHooks.factor(A));
}
function plainWorth(A: Atom, factor: number): number {
  const each = PRICES.find(([t]) => A.isType(t))?.[1];
  const n = A instanceof Stack ? A.amount : 1;
  if (each !== undefined) return Math.round(each * n * factor);
  if (!(A instanceof Item) || A.contents.length) return 0;
  let total = 0;
  try {
    const R = exportItemAndContents(A, 1, { applyElastic: false, deleteUnsold: false, dryRun: true });
    for (const v of (R.totalValue as unknown as Map<unknown, number>).values?.() ?? []) total += v;
  } catch {
    total = 0;
  }
  return Math.floor(total * EXPORT_PART);
}
export interface Lot {
  name: string;
  count: number;
  worth: number;
}
const everything = (A: Atom): Atom[] => [A, ...A.getAllContents().filter((x) => x !== A)];
/** What stands on the pads, by name, and what it would fetch */
export function lots(st: ShipState): Lot[] {
  const by = new Map<string, Lot>();
  for (const top of onPads(st)) {
    for (const A of everything(top)) {
      if (A instanceof Living) continue;
      const v = worthOf(A);
      if (!v && A !== top) continue;
      const L = by.get(A.name) ?? { name: A.name, count: 0, worth: 0 };
      L.count += A instanceof Stack ? A.amount : 1;
      L.worth += v;
      by.set(A.name, L);
    }
  }
  return [...by.values()].sort((a, b) => b.worth - a.worth);
}
/** Sells whatever on the pads is worth anything. How much it came to */
export function sell(st: ShipState, user: Mob): number {
  let total = 0;
  const tops = onPads(st).filter((A) => !A.getAllContents().some((x) => x instanceof Living));
  for (const top of tops) {
    const all = everything(top);
    const v = all.reduce((n, A) => n + worthOf(A), 0);
    if (!v) continue;
    total += v;
    for (const A of all) tradeHooks.sold(st, A);
    for (const A of all.reverse()) if (!A.destroyed) (A as Atom & { qdel(): void }).qdel();
  }
  if (!total) return 0;
  total = Math.round(total * st.tune.prices);
  addCredits(st.faction, total);
  deedHooks.did(st.faction, "sold", total);
  for (const P of padsOf(st)) P.flash(15);
  padsOf(st)[0]?.playSound("sound/vm/space/trade_chime.ogg", 50);
  note(st, `Goods sold: ${total} credits.`);
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} sold ${total} credits of goods from ${st.spec.name}`);
  return total;
}

/** What the requisitions console shows */
export function tradeData(st: ShipState) {
  const f: FactionId = st.faction;
  return {
    credits: standings[f].credits,
    faction: { name: FACTIONS[f].name, color: FACTIONS[f].color },
    harbour: inHarbour(st),
    pads: padsOf(st).length,
    wares: stocked(f).map((x) => ({ id: x.id, name: x.name, desc: x.desc || x.contains.filter(([t, n]) => n && !t.startsWith("<")).map(([t, n]) => `${n} ${String(initial(t, "name") ?? "")}`).join(", "), group: x.group, cost: priceOf(st, x) })),
    stores: Object.entries(stores[f]).map(([id, n]) => ({ id, name: GIFTS[id].name, count: n })),
    lots: lots(st),
    beacons: tradeHooks.beacons(f).map(({ id, name }) => ({ id, name })),
    log: st.log.slice(-6).map((l) => ({ text: l.text, bad: l.bad })),
  };
}
export { tellShip };
