// The station's name, from __HELPERS/names.dm station_name(), set_station_name() and new_station_name(), with the
// holidays' getStationPrefix() overrides. The config's STATIONNAME wins if it's set; otherwise each round gets a
// random one like "NSS Exodus Station Tau" or, at Halloween, "Spooky Outpost XIII".
import { S2C } from "@vmstation/shared";
import { world } from "../engine/world";
import { stringsFile } from "./strings";
import { settings } from "../config";
import { pick, prob, rand } from "./util";

let current: string | null = null;
/** Today's holidays, filled in by holidays.ts (it imports too much to be imported from here) */
export const stationNameHooks = { holidays: (): Iterable<{ name: string; path: string }> => [] };

/** The base getStationPrefix() is the holiday name's first word; these holidays have their own lists */
const HOLIDAY_PREFIXES: Record<string, string[]> = {
  "/datum/holiday/new_year": ["Party", "New", "Hangover", "Resolution", "Auld"],
  "/datum/holiday/groundhog": ["Deja Vu"],
  "/datum/holiday/valentines": ["Love", "Amore", "Single", "Smootch", "Hug"],
  "/datum/holiday/pi": ["Sine", "Cosine", "Tangent", "Secant", "Cosecant", "Cotangent"],
  "/datum/holiday/no_this_is_patrick": ["Blarney", "Green", "Leprechaun", "Booze"],
  "/datum/holiday/fourtwenty": ["Snoop", "Blunt", "Toke", "Dank", "Cheech", "Chong"],
  "/datum/holiday/tea": ["Crumpet", "Assam", "Oolong", "Pu-erh", "Sweet Tea", "Green", "Black"],
  "/datum/holiday/firefighter": ["Burning", "Blazing", "Plasma", "Fire"],
  "/datum/holiday/bee": ["Bee", "Honey", "Hive", "Africanized", "Mead", "Buzz"],
  "/datum/holiday/UFO": ["Ayy", "Truth", "Tsoukalos", "Mulder", "Scully"],
  "/datum/holiday/USA": ["Independent", "American", "Burger", "Bald Eagle", "Star-Spangled", "Fireworks"],
  "/datum/holiday/france": ["Francais", "Fromage", "Zut", "Merde"],
  "/datum/holiday/beer": ["Stout", "Porter", "Lager", "Ale", "Malt", "Bock", "Doppelbock", "Hefeweizen", "Pilsner", "IPA", "Lite"],
  "/datum/holiday/pirate": ["Yarr", "Scurvy", "Yo-ho-ho"],
  "/datum/holiday/programmers": ["span>", "DEBUG: ", "null", "/list", "EVENT PREFIX NOT FOUND"],
  "/datum/holiday/animal": ["Parrot", "Corgi", "Cat", "Pug", "Goat", "Fox"],
  "/datum/holiday/halloween": ["Bone-Rattling", "Mr. Bones' Own", "2SPOOKY", "Spooky", "Scary", "Skeletons"],
  "/datum/holiday/vegan": ["Tofu", "Tempeh", "Seitan", "Tofurkey"],
  "/datum/holiday/october_revolution": ["Communist", "Soviet", "Bolshevik", "Socialist", "Red", "Workers'"],
  "/datum/holiday/moth": ["Mothball", "Lepidopteran", "Lightbulb", "Moth", "Giant Atlas", "Twin-spotted Sphynx", "Madagascan Sunset", "Luna", "Death's Head", "Emperor Gum", "Polyphenus", "Oleander Hawk", "Io", "Rosy Maple", "Cecropia", "Noctuidae", "Giant Leopard", "Dysphania Militaris", "Garden Tiger"],
  "/datum/holiday/ramadan": ["Harm", "Halaal", "Jihad", "Muslim"],
  "/datum/holiday/lifeday": ["Itchy", "Lumpy", "Malla", "Kazook"],
  "/datum/holiday/friday_thirteenth": ["Mike", "Friday", "Evil", "Myers", "Murder", "Deathly", "Stabby"],
  "/datum/holiday/easter": ["Fluffy", "Bunny", "Easter", "Egg"],
};

function roman(n: number) {
  const map: [number, string][] = [[90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of map) while (n >= v) {
    out += s;
    n -= v;
  }
  return out;
}

/** new_station_name() */
export function newStationName(): string {
  let random = rand(1, 5);
  let out = "";
  // Rare: pre-prefix
  if (prob(10)) out = pick(stringsFile("station_prefixes.txt")) + " ";
  // Prefix: a holiday's, if there is one
  let name = "";
  for (const h of stationNameHooks.holidays()) {
    if (h.name === "Friday the 13th") random = 13;
    name = HOLIDAY_PREFIXES[h.path] ? pick(HOLIDAY_PREFIXES[h.path]) : h.name.split(" ")[0];
  }
  if (!name) name = pick(stringsFile("station_names.txt"));
  if (name) out += name + " ";
  // Suffix
  out += pick(stringsFile("station_suffixes.txt")) + " ";
  // ID number
  switch (random) {
    case 1: out += String(rand(1, 99)); break;
    case 2: out += pick(stringsFile("greek_letters.txt")); break;
    case 3: out += roman(rand(1, 99)); break;
    case 4: out += pick(stringsFile("phonetic_alphabet.txt")); break;
    case 5: out += pick(stringsFile("numbers_as_words.txt")); break;
    case 13: out += pick(["13", "XIII", "Thirteen"]); break;
  }
  return out.trim();
}

/** station_name(): the config's STATIONNAME, or a random one, picked once */
/** syndicate_name(): a random name for a Syndicate front */
export function syndicateName(): string {
  let name = pick(["Clandestine", "Prima", "Blue", "Zero-G", "Max", "Blasto", "Waffle", "North", "Omni", "Newton", "Cyber", "Bonk", "Gene", "Gib"]);
  if (prob(80)) {
    name += " ";
    if (prob(60)) name += pick(["Syndicate", "Consortium", "Collective", "Corporation", "Group", "Holdings", "Biotech", "Industries", "Systems", "Products", "Chemicals", "Enterprises", "Family", "Creations", "International", "Intergalactic", "Interplanetary", "Foundation", "Positronics", "Hive"]);
    else {
      name += pick(["Syndi", "Corp", "Bio", "System", "Prod", "Chem", "Inter", "Hive"]);
      name += pick(["", "-"]);
      name += pick(["Tech", "Sun", "Co", "Tek", "X", "Inc", "Code"]);
    }
  } else {
    name += pick(["-", "*", ""]);
    name += pick(["Tech", "Sun", "Co", "Tek", "X", "Inc", "Gen", "Star", "Dyne", "Code", "Hive"]);
  }
  return name;
}

export function stationName(): string {
  if (!current) setStationName(settings.game.stationName || newStationName());
  return current!;
}

/** set_station_name() */
export function setStationName(name: string) {
  current = name;
  world.events.emit("stationRenamed", name);
  // world.name: the window's title is the station's name
  for (const P of world.players) P.send(S2C.stationName, { name });
}

/** command_name() */
let command = "Central Command";
export const commandName = () => command;
export function changeCommandName(name: string) {
  command = name;
  return name;
}
