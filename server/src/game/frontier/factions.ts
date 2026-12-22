// The four powers in the Lantern Reach (a departure, docs/2026-12-21-frontier.md): who they are, the ships they sent,
// and the posts their crews hold. Everybody in a frontier round belongs to one of them. A faction has an influence
// score, which wins the round, and a purse, which its ships spend from.
//
// The ids are the claim flags' sides (overmap/claims.ts): a flag planted is planted for a faction.
import { world } from "../../engine/world";
import type { Mind } from "../mind";
import type { Mob } from "../../engine/mob";

export type FactionId = "nanotrasen" | "lizard" | "syndicate" | "settlers";
export const FACTION_IDS: readonly FactionId[] = ["nanotrasen", "lizard", "syndicate", "settlers"];

/** What a post is for, whatever a faction calls it: its place on the muster board, its kit and its doors */
export type PostId = "captain" | "mate" | "helm" | "gunner" | "chief" | "engineer" | "surgeon" | "surveyor" | "marine" | "quartermaster" | "hand" | "mind" | "unit";
export interface PostKind {
  id: PostId;
  /** What the board calls this kind of work */
  duty: string;
  /** How many a flagship takes: -1 for as many as come */
  slots: number;
  /** Answers for others: shown first, in the faction's colour */
  officer: boolean;
  /** What someone new to it should know, on the board and in their welcome */
  brief: string;
}
export const POST_KINDS: readonly PostKind[] = [
  { id: "captain", duty: "Command", slots: 1, officer: true, brief: "Choose where the ship goes and what it goes there for. You hold the keys to everything aboard, the faction's purse among them." },
  { id: "mate", duty: "Command", slots: 1, officer: true, brief: "Turn the captain's plan into landing parties, watches and lists. When the captain is ashore, the ship is yours." },
  { id: "helm", duty: "Bridge", slots: 1, officer: false, brief: "Fly her. The helm has the engines, the autopilot and the landing designator; the sensors tell you what is out there. Watch the plasma: lifting off a world costs three times what leaving a dock does." },
  { id: "gunner", duty: "Bridge", slots: 1, officer: true, brief: "The tactical station raises the shields and fires the guns, and the guns want loading by hand from the shell racks. Keep the armoury locked and the boarding pods ready." },
  { id: "chief", duty: "Engineering", slots: 1, officer: true, brief: "The reactor gives so much power and no more. Share it at the engineering station between engines, shields, guns and sensors, and mend whatever gets broken." },
  { id: "engineer", duty: "Engineering", slots: 2, officer: false, brief: "Feed the fuel ports, patch the hull, keep the air in. When the crew plants an outpost, you are who builds it." },
  { id: "surgeon", duty: "Medical", slots: 2, officer: false, brief: "Nobody is coming to replace the crew you have. Go ashore with the landing party or keep the sick bay; either way, bring them back." },
  { id: "surveyor", duty: "Survey", slots: 2, officer: false, brief: "Every world has things on it nobody has written down. Find them with a field scanner and log them first: each one is influence. The sensors station surveys a world from orbit." },
  { id: "marine", duty: "Landing party", slots: 3, officer: false, brief: "First off the ramp and last back up it. Take the markers, hold them, and stop anyone who comes to pull the flag down." },
  { id: "quartermaster", duty: "Supply", slots: 1, officer: false, brief: "Sell what the crew brings back on the cargo pad, spend the faction's credits at the requisitions console, and take work from the contracts board." },
  { id: "hand", duty: "Crew", slots: -1, officer: false, brief: "Dig, carry, cook, load, plant flags, and go where you are needed. Ask an officer, or pick a job nobody is doing." },
  { id: "mind", duty: "The ship herself", slots: 1, officer: false, brief: "You are what the ship thinks with: a core on the bridge, a camera in every compartment, and a hand on every door and console aboard. You see where your ships are, and where a unit of yours is walking. You have laws, and the crew are in them." },
  { id: "unit", duty: "The ship herself", slots: 2, officer: false, brief: "You are a cyborg. Pick what you are for when you wake: engineering, medical, mining, service or the rest. You need no air and no lander's seat, and what you see ashore the ship sees too. Charge up aboard." },
];
export const postKind = (id: PostId): PostKind => POST_KINDS.find((P) => P.id === id)!;

/** A ship a faction sent */
export interface ShipSpec {
  id: string;
  faction: FactionId;
  name: string;
  /** "Survey cruiser", as the board and the sensors say it */
  hull: string;
  flagship: boolean;
  desc: string;
  /** Too big to land: a level of her own, with docks aboard (overmap/worldship.ts) */
  world?: boolean;
  /** The ship a lander lives aboard */
  carrier?: string;
  /** Hits its hull can take before it is crippled */
  integrity: number;
  /** How she goes for her engines and size, with 1 as most do: cutters are quick */
  pace?: number;
  /** Shield strength with full power to the generator */
  shields: number;
  /** How far its sensors see at full power, in sectors */
  sensors: number;
  /** Power its reactor makes, in units shared between the four systems */
  power: number;
  /** Harder to see: other ships' sensors reach this part as far for it */
  signature: number;
}
export const SHIP_SPECS: readonly ShipSpec[] = [
  { id: "perihelion", faction: "nanotrasen", name: "NTV Perihelion", hull: "survey cruiser", flagship: true, desc: "White decks, blue carpets and a laboratory with a window. The company built her to look at things, and to be seen looking.", integrity: 100, shields: 100, sensors: 7, power: 10, signature: 1 },
  { id: "footnote", faction: "nanotrasen", name: "NTV Footnote", hull: "survey cutter", flagship: false, desc: "A stubby launch with a ramp, two benches and a rock drill.", integrity: 45, pace: 1.35, shields: 40, sensors: 5, power: 6, signature: 0.8 },
  { id: "ninth_noon", faction: "lizard", name: "IHS Ninth Noon", hull: "war galleon", flagship: true, desc: "Bronze over iron, with a hearth at her heart and a gun deck down each side. The Empire doesn't build ships to go unnoticed.", integrity: 130, shields: 80, sensors: 5, power: 10, signature: 1.2 },
  { id: "lizard_scout", faction: "lizard", name: "IHS Sees-Far-Horizons", hull: "hunting scout", flagship: false, desc: "The galleon's hunting hound: a horned drake with her sails spread, a fire down the middle and a door at the side for whatever was caught.", integrity: 55, pace: 2.25, shields: 40, sensors: 6, power: 6, signature: 0.8 },
  { id: "compound_interest", faction: "syndicate", name: "SV Compound Interest", hull: "corporate raider", flagship: true, desc: "Registered as a survey ship, insured as a freighter and armed as neither. Matt black, and quieter than she ought to be.", integrity: 95, shields: 90, sensors: 6, power: 10, signature: 0.6 },
  { id: "syndicate_explorer", faction: "syndicate", name: "SV Long Division", hull: "survey vessel", flagship: false, desc: "A respectable firm of accountants on the starboard side. The books don't mention the port side.", integrity: 50, pace: 1.5, shields: 45, sensors: 6, power: 6, signature: 0.5 },
  { id: "dandelion_ship", faction: "settlers", name: "FCV Dandelion", hull: "seed ship", flagship: true, world: true, desc: "Two hundred sleepers, a valley with a river in it, and everything a town starts with. She is too big ever to land. She has two ships aboard for that.", integrity: 200, pace: 0.6, shields: 120, sensors: 6, power: 11, signature: 1.5 },
  { id: "burdock", faction: "settlers", name: "FCV Burdock", hull: "tender", flagship: false, desc: "She holds on to things. A tug's nose, a farm truck's bed and a pilot who built half of her.", integrity: 60, pace: 1.2, shields: 35, sensors: 4, power: 6, signature: 0.9 },
  { id: "lander_pappus", faction: "settlers", name: "FCV Pappus", hull: "lander", flagship: false, carrier: "dandelion_ship", desc: "Twelve pews from the old meeting hall, bolted to the floor of something that falls slowly.", integrity: 35, pace: 1.5, shields: 25, sensors: 3, power: 6, signature: 0.7 },
  { id: "lander_achene", faction: "settlers", name: "FCV Achene", hull: "freight lander", flagship: false, carrier: "dandelion_ship", desc: "A flatbed with a roof. She has carried down a mill, a school and one very unhappy goat.", integrity: 45, pace: 1.25, shields: 25, sensors: 3, power: 6, signature: 0.8 },
];
export const shipSpec = (id: string): ShipSpec | null => SHIP_SPECS.find((S) => S.id === id) ?? null;

/** The ship that waits in a faction's berth at Candlewick */
export const cutterSpec = (id: FactionId): ShipSpec => SHIP_SPECS.find((S) => S.faction === id && !S.flagship && !S.carrier)!;

export interface Faction {
  id: FactionId;
  /** On the board and in reports */
  name: string;
  /** As in "held by ..." */
  theName: string;
  /** A person of it, and people */
  member: string;
  members: string;
  color: string;
  motto: string;
  desc: string;
  /** What the crew speak over: the headset channel only this faction hears */
  channel: string;
  /** What each post is called */
  titles: Record<PostId, string>;
  /** Everybody who serves it is of this kind, if it is particular about that */
  species: string | null;
  /** Who a captain answers to, in the welcome */
  answersTo: string;
}

export const FACTIONS: Record<FactionId, Faction> = {
  nanotrasen: {
    id: "nanotrasen", name: "Nanotrasen", theName: "Nanotrasen", member: "company employee", members: "company employees", color: "#4f8fe6",
    motto: "First to file.",
    desc: "The company has bought the survey rights to the Reach from somebody who may not have owned them. It wants the worlds measured, named and entered in the register before anyone reads the small print.",
    channel: "Survey",
    titles: {
      captain: "Survey Captain", mate: "Executive Officer", helm: "Flight Officer", gunner: "Fire Control Officer", chief: "Chief Systems Engineer", engineer: "Systems Engineer",
      surgeon: "Medical Officer", surveyor: "Field Scientist", marine: "Asset Protection Officer", quartermaster: "Logistics Officer", hand: "Survey Associate", mind: "Perihelion's Mind", unit: "Service Unit",
    },
    species: null, answersTo: "the company's survey office, eleven days away by courier",
  },
  lizard: {
    id: "lizard", name: "The Lizard Empire", theName: "the Lizard Empire", member: "imperial subject", members: "imperial subjects", color: "#d9a520",
    motto: "Where the sun stands, we stand.",
    desc: "The Empire counts a world as its own once its standard has stood there at noon. Eight worlds, eight noons; the ship is named for the one after. Honour is taken first and rock second.",
    channel: "Empire",
    titles: {
      captain: "Noon-Captain", mate: "First Claw", helm: "Wind-Reader", gunner: "Thunder-Keeper", chief: "Forge-Elder", engineer: "Forge-Hand",
      surgeon: "Bone-Mender", surveyor: "Star-Reader", marine: "Talon", quartermaster: "Hoard-Keeper", hand: "Ship's Hatchling", mind: "Hearth-Spirit", unit: "Bronze Servant",
    },
    species: "/datum/species/lizard", answersTo: "the Emperor, and the ancestors in the ship's hearth",
  },
  syndicate: {
    id: "syndicate", name: "The Syndicate", theName: "the Syndicate", member: "contractor", members: "contractors", color: "#d23b3b",
    motto: "Terms and conditions apply.",
    desc: "A consortium of Nanotrasen's competitors, under a name none of them will admit to. It is here because the company is, and it means to leave owning the place.",
    channel: "Ledger",
    titles: {
      captain: "Managing Director", mate: "Deputy Director", helm: "Route Manager", gunner: "Chief Negotiator", chief: "Plant Manager", engineer: "Plant Technician",
      surgeon: "Company Physician", surveyor: "Market Analyst", marine: "Repossession Agent", quartermaster: "Accounts Officer", hand: "Unpaid Intern", mind: "Company Secretary", unit: "Leased Unit",
    },
    species: null, answersTo: "a board whose members you have never met",
  },
  settlers: {
    id: "settlers", name: "The Free Colonies", theName: "the Free Colonies", member: "colonist", members: "colonists", color: "#35c0b0",
    motto: "Settle, and endure.",
    desc: "They left before any of the others knew there was anything here, asleep, with a town in the hold. They don't want the Reach. They want to live in it.",
    channel: "Colonies",
    titles: {
      captain: "Colony Captain", mate: "Executive Captain", helm: "Ship's Pilot", gunner: "Ship's Marshal", chief: "Colony Chief Engineer", engineer: "Ship's Engineer",
      surgeon: "Ship's Doctor", surveyor: "Ship's Naturalist", marine: "Colony Deputy", quartermaster: "Ship's Storekeeper", hand: "Settler", mind: "Voice of the Dandelion", unit: "Mule",
    },
    species: null, answersTo: "the charter, and the nineteen others who signed it",
  },
};
export const factionOf = (id: string | null | undefined): Faction | null => (id && Object.hasOwn(FACTIONS, id) ? FACTIONS[id as FactionId] : null);
/** The post a title is, and whose */
export function postOfTitle(title: string | null | undefined): { faction: FactionId; post: PostId } | null {
  if (!title) return null;
  for (const F of Object.values(FACTIONS)) for (const P of POST_KINDS) if (F.titles[P.id] === title) return { faction: F.id, post: P.id };
  return null;
}

// ---- whose is whose ----
/** The faction a mind signed on with. Kept by the mind: a body or a borrowed uniform changes nothing */
const allegiance = new WeakMap<Mind, FactionId>();
export function enlist(mind: Mind, faction: FactionId) {
  allegiance.set(mind, faction);
}
export function factionOfMind(mind: Mind | null | undefined): FactionId | null {
  return mind ? (allegiance.get(mind) ?? null) : null;
}
export const factionOfMob = (m: Mob | null | undefined): FactionId | null => factionOfMind(m?.mind);
/** Everyone connected who plays for a faction, the dead too */
export function membersOf(faction: FactionId): Mob[] {
  const out: Mob[] = [];
  for (const p of world.players) if (p.mob && p.connected && factionOfMind(p.mind ?? p.mob.mind) === faction) out.push(p.mob);
  return out;
}

// ---- what each has ----
export interface Standing {
  influence: number;
  credits: number;
  /** Where the influence came from, for the report: markers, surveys, contracts, battles, towns */
  earned: Record<InfluenceSource, number>;
  /** What happened, newest last: the report reads it back */
  deeds: { at: number; text: string; influence: number }[];
}
export type InfluenceSource = "markers" | "surveys" | "contracts" | "battles" | "towns";
/** What a faction's purse holds when its ships arrive */
export const STARTING_CREDITS = 4000;
const fresh = (): Standing => ({ influence: 0, credits: STARTING_CREDITS, earned: { markers: 0, surveys: 0, contracts: 0, battles: 0, towns: 0 }, deeds: [] });
export const standings: Record<FactionId, Standing> = { nanotrasen: fresh(), lizard: fresh(), syndicate: fresh(), settlers: fresh() };
export function resetStandings() {
  for (const id of FACTION_IDS) standings[id] = fresh();
}
