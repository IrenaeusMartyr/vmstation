// The shuttle templates (datums/shuttles.dm): every shuttle map the shuttle manipulator can load, by the port they
// replace; among them the emergency shuttles the captain can buy from a communications console in place of the
// station's own, with their prices and the requirements some of them have.
import { SSshuttle, ShuttleUnlock } from "./emergency";

/** /datum/map_template/shuttle */
export interface ShuttleTemplate {
  /** The mobile port it replaces */
  portId: string;
  suffix: string;
  name: string;
  description?: string;
  prerequisites?: string;
  adminNotes?: string;
  /** INFINITY when it can't be bought */
  creditCost?: number;
  canBeBought?: false;
  /** Overrides the shuttle's default movement_force */
  movementForce?: { knockdown: number; throw: number };
}

/** shuttle_id: "[port_id]_[suffix]", the template's map */
export const templateShuttleId = (S: ShuttleTemplate) => `${S.portId}_${S.suffix}`;

/** prerequisites_met(): the Arena wants Bubblegum's medal, the Zeta the alien technology node */
export function prerequisitesMet(S: ShuttleTemplate): boolean {
  if (S.suffix === "arena") return SSshuttle.shuttlePurchaseRequirementsMet.has(ShuttleUnlock.Bubblegum);
  if (S.suffix === "zeta") return SSshuttle.shuttlePurchaseRequirementsMet.has(ShuttleUnlock.AlienTech);
  return true;
}

/** Every shuttle template with a suffix (SSmapping.preloadShuttleTemplates), in the order they're declared */
const SHUTTLE_TEMPLATES: readonly ShuttleTemplate[] = [
  { portId: "spawn", suffix: "merchant", name: "Merchant Ship", canBeBought: false },
  { portId: "emergency", suffix: "backup", name: "Backup Shuttle", canBeBought: false },
  { portId: "emergency", suffix: "construction", name: "Build your own shuttle kit", description: "For the enterprising shuttle engineer! The chassis will dock upon purchase, but launch will have to be authorized as usual via shuttle call. Comes stocked with construction materials.", adminNotes: "No brig, no medical facilities, no shuttle console.", creditCost: 2500 },
  { portId: "emergency", suffix: "asteroid", name: "Asteroid Station Emergency Shuttle", description: "A respectable mid-sized shuttle that first saw service shuttling Nanotrasen crew to and from their asteroid belt embedded facilities.", creditCost: 3000 },
  { portId: "emergency", suffix: "bar", name: "The Emergency Escape Bar", description: "Features include sentient bar staff (a Bardrone and a Barmaid), bathroom, a quality lounge for the heads, and a large gathering table.", adminNotes: "Bardrone and Barmaid are GODMODE, will be automatically sentienced by the fun balloon at 60 seconds before arrival. Has medical facilities.", creditCost: 5000 },
  { portId: "emergency", suffix: "pod", name: "Emergency Pods", description: "We did not expect an evacuation this quickly. All we have available is two escape pods.", adminNotes: "For player punishment.", canBeBought: false },
  { portId: "emergency", suffix: "russiafightpit", name: "Mother Russia Bleeds", description: "Dis is a high-quality shuttle, da. Many seats, lots of space, all equipment! Even includes entertainment! Such as lots to drink, and a fighting arena for drunk crew to have fun! If arena not fun enough, simply press button of releasing bears. Do not worry, bears trained not to break out of fighting pit, so totally safe so long as nobody stupid or drunk enough to leave door open. Try not to let asimov babycons ruin fun!", adminNotes: "Includes a small variety of weapons. And bears. Only captain-access can release the bears. Bears won't smash the windows themselves, but they can escape if someone lets them.", creditCost: 5000 },
  { portId: "emergency", suffix: "meteor", name: "Asteroid With Engines Strapped To It", description: "A hollowed out asteroid with engines strapped to it, the hollowing procedure makes it very difficult to hijack but is very expensive. Due to its size and difficulty in steering it, this shuttle may damage the docking area.", adminNotes: "This shuttle will likely crush escape, killing anyone there.", creditCost: 15000, movementForce: { knockdown: 300, throw: 2 } },
  { portId: "emergency", suffix: "luxury", name: "Luxury Shuttle", description: "A luxurious golden shuttle complete with an indoor swimming pool. Each crewmember wishing to board must bring 500 credits, payable in cash and mineral coin.", adminNotes: "Due to the limited space for non paying crew, this shuttle may cause a riot.", creditCost: 10000 },
  { portId: "emergency", suffix: "discoinferno", name: "Disco Inferno", description: "The glorious results of centuries of plasma research done by Nanotrasen employees. This is the reason why you are here. Get on and dance like you're on fire, burn baby burn!", adminNotes: "Flaming hot. The main area has a dance machine as well as plasma floor tiles that will be ignited by players every single time.", creditCost: 10000 },
  { portId: "emergency", suffix: "arena", name: "The Arena", description: "The crew must pass through an otherworldy arena to board this shuttle. Expect massive casualties. The source of the Bloody Signal must be tracked down and eliminated to unlock this shuttle.", adminNotes: "RIP AND TEAR.", creditCost: 10000 },
  { portId: "emergency", suffix: "birdboat", name: "Birdboat Station Emergency Shuttle", description: "Though a little on the small side, this shuttle is feature complete, which is more than can be said for the pattern of station it was commissioned for.", creditCost: 1000 },
  { portId: "emergency", suffix: "box", name: "Box Station Emergency Shuttle", description: "The gold standard in emergency exfiltration, this tried and true design is equipped with everything the crew needs for a safe flight home.", creditCost: 2000 },
  { portId: "emergency", suffix: "donut", name: "Donutstation Emergency Shuttle", description: "The perfect spearhead for any crude joke involving the station's shape, this shuttle supports a separate containment cell for prisoners and a compact medical wing.", adminNotes: "Has airlocks on both sides of the shuttle and will probably intersect near the front on some stations that build past departures.", creditCost: 2500 },
  { portId: "emergency", suffix: "clown", name: "Snappop(tm)!", description: "Hey kids and grownups! Are you bored of DULL and TEDIOUS shuttle journeys after you're evacuating for probably BORING reasons. Well then order the Snappop(tm) today! We've got fun activities for everyone, an all access cockpit, and no boring security brig! Boo! Play dress up with your friends! Collect all the bedsheets before your neighbour does! Check if the AI is watching you with our patent pending \"Peeping Tom AI Multitool Detector\" or PEEEEEETUR for short. Have a fun ride!", adminNotes: "Brig is replaced by anchored greentext book surrounded by lavaland chasms, stationside door has been removed to prevent accidental dropping. No brig.", creditCost: 8000 },
  { portId: "emergency", suffix: "cramped", name: "Secure Transport Vessel 5 (STV5)", description: "Well, looks like CentCom only had this ship in the area, they probably weren't expecting you to need evac for a while. Probably best if you don't rifle around in whatever equipment they were transporting. I hope you're friendly with your coworkers, because there is very little space in this thing.\n\nContains contraband armory guns, maintenance loot, and abandoned crates!", adminNotes: "Due to origin as a solo piloted secure vessel, has an active GPS onboard labeled STV5. Has roughly as much space as Hi Daniel, except with explosive crates.", creditCost: 3500 },
  { portId: "emergency", suffix: "meta", name: "Meta Station Emergency Shuttle", description: "A fairly standard shuttle, though larger and slightly better equipped than the Box Station variant.", creditCost: 4000 },
  { portId: "emergency", suffix: "kilo", name: "Kilo Station Emergency Shuttle", description: "A fully functional shuttle including a complete infirmary, storage facilties and regular amenities.", creditCost: 5000 },
  { portId: "emergency", suffix: "mini", name: "Ministation emergency shuttle", description: "Despite its namesake, this shuttle is actually only slightly smaller than standard, and still complete with a brig and medbay.", creditCost: 1000 },
  { portId: "emergency", suffix: "scrapheap", name: "Standby Evacuation Vessel \"Scrapheap Challenge\"", description: "Due to a lack of functional emergency shuttles, we bought this second hand from a scrapyard and pressed it into service. Please do not lean too heavily on the exterior windows, they are fragile.", adminNotes: "An abomination with no functional medbay, sections missing, and some very fragile windows. Surprisingly airtight.", creditCost: -1000, movementForce: { knockdown: 300, throw: 2 } },
  { portId: "emergency", suffix: "narnar", name: "Shuttle 667", description: "Looks like this shuttle may have wandered into the darkness between the stars on route to the station. Let's not think too hard about where all the bodies came from.", adminNotes: "Contains real cult ruins, mob eyeballs, and inactive constructs. Cult mobs will automatically be sentienced by fun balloon. Cloning pods in 'medbay' area are showcases and nonfunctional." },
  { portId: "emergency", suffix: "pubby", name: "Pubby Station Emergency Shuttle", description: "A train but in space! Complete with a first, second class, brig and storage area.", adminNotes: "Choo choo motherfucker!", creditCost: 1000 },
  { portId: "emergency", suffix: "cere", name: "Cere Station Emergency Shuttle", description: "The large, beefed-up version of the box-standard shuttle. Includes an expanded brig, fully stocked medbay, enhanced cargo storage with mech chargers, an engine room stocked with various supplies, and a crew capacity of 80+ to top it all off. Live large, live Cere.", adminNotes: "Seriously big, even larger than the Delta shuttle.", creditCost: 10000 },
  { portId: "emergency", suffix: "supermatter", name: "Hyperfractal Gigashuttle", description: "\"I dunno, this seems kinda needlessly complicated.\"\n\"This shuttle has very a very high safety record, according to CentCom Officer Cadet Yins.\"\n\"Are you sure?\"\n\"Yes, it has a safety record of N-A-N, which is apparently larger than 100%.\"", adminNotes: "Supermatter that spawns on shuttle is special anchored 'hugbox' supermatter that cannot take damage and does not take in or emit gas. Outside of admin intervention, it cannot explode. It does, however, still dust anything on contact, emits high levels of radiation, and induce hallucinations in anyone looking at it without protective goggles. Emitters spawn powered on, expect admin notices, they are harmless.", creditCost: 100000, movementForce: { knockdown: 300, throw: 2 } },
  { portId: "emergency", suffix: "imfedupwiththisworld", name: "Oh, Hi Daniel", description: "How was space work today? Oh, pretty good. We got a new space station and the company will make a lot of money. What space station? I cannot tell you; it's space confidential. Aw, come space on. Why not? No, I can't. Anyway, how is your space roleplay life?", adminNotes: "Tiny, with a single airlock and wooden walls. What could go wrong?", creditCost: 3500, movementForce: { knockdown: 300, throw: 2 } },
  { portId: "emergency", suffix: "goon", name: "NES Port", description: "The Nanotrasen Emergency Shuttle Port(NES Port for short) is a shuttle used at other less known Nanotrasen facilities and has a more open inside for larger crowds, but fewer onboard shuttle facilities.", creditCost: 500 },
  { portId: "emergency", suffix: "wabbajack", name: "NT Lepton Violet", description: "The research team based on this vessel went missing one day, and no amount of investigation could discover what happened to them. The only occupants were a number of dead rodents, who appeared to have clawed each other to death. Needless to say, no engineering team wanted to go near the thing, and it's only being used as an Emergency Escape Shuttle because there is literally nothing else available.", adminNotes: "If the crew can solve the puzzle, they will wake the wabbajack statue. It will likely not end well. There's a reason it's boarded up. Maybe they should have just left it alone.", creditCost: 15000 },
  { portId: "emergency", suffix: "omega", name: "Omegastation Emergency Shuttle", description: "On the smaller size with a modern design, this shuttle is for the crew who like the cosier things, while still being able to stretch their legs.", creditCost: 1000 },
  { portId: "ferry", suffix: "base", name: "transport ferry", description: "Standard issue Box/Metastation CentCom ferry." },
  { portId: "ferry", suffix: "meat", name: "\"meat\" ferry", description: "Ahoy! We got all kinds o' meat aft here. Meat from plant people, people who be dark, not in a racist way, just they're dark black. Oh and lizard meat too,mighty popular that is. Definitely 100% fresh, just ask this guy here. *person on meatspike moans* See? Definitely high quality meat, nothin' wrong with it, nothin' added, definitely no zombifyin' reagents!", adminNotes: "Meat currently contains no zombifying reagents, lizard on meatspike must be spawned in." },
  { portId: "ferry", suffix: "lighthouse", name: "The Lighthouse(?)", description: "*static*... part of a much larger vessel, possibly military in origin. The weapon markings aren't anything we've seen ...static... by almost never the same person twice, possible use of unknown storage ...static... seeing ERT officers onboard, but no missions are on file for ...static...static...annoying jingle... only at The LIGHTHOUSE! Fulfilling needs you didn't even know you had. We've got EVERYTHING, and something else!", adminNotes: "Currently larger than ferry docking port on Box, will not hit anything, but must be force docked. Trader and ERT bodyguards are not included." },
  { portId: "ferry", suffix: "fancy", name: "fancy transport ferry", description: "At some point, someone upgraded the ferry to have fancier flooring... and fewer seats." },
  { portId: "ferry", suffix: "kilo", name: "kilo transport ferry", description: "Standard issue CentCom Ferry for Kilo pattern stations. Includes additional equipment and rechargers." },
  { portId: "whiteship", suffix: "box", name: "Hospital Ship" },
  { portId: "whiteship", suffix: "meta", name: "Salvage Ship" },
  { portId: "whiteship", suffix: "pubby", name: "NT White UFO" },
  { portId: "whiteship", suffix: "cere", name: "NT Construction Vessel" },
  { portId: "whiteship", suffix: "donut", name: "NT Long-Distance Bluespace Jumper" },
  { portId: "whiteship", suffix: "delta", name: "NT Frigate" },
  { portId: "whiteship", suffix: "whiteship_pod", name: "Salvage Pod" },
  { portId: "cargo", suffix: "box", name: "cargo ferry (Box)", canBeBought: false },
  { portId: "cargo", suffix: "mini", name: "supply shuttle (Mini)", canBeBought: false },
  { portId: "cargo", suffix: "kilo", name: "supply shuttle (Kilo)", canBeBought: false },
  { portId: "cargo", suffix: "birdboat", name: "supply shuttle (Birdboat)", canBeBought: false },
  { portId: "cargo", suffix: "donut", name: "supply shuttle (Donut)", canBeBought: false },
  { portId: "emergency", suffix: "delta", name: "Delta Station Emergency Shuttle", description: "A large shuttle for a large station, this shuttle can comfortably fit all your overpopulation and crowding needs. Complete with all facilities plus additional equipment.", adminNotes: "Go big or go home.", creditCost: 7500 },
  { portId: "emergency", suffix: "raven", name: "CentCom Raven Cruiser", description: "The CentCom Raven Cruiser is a former high-risk salvage vessel, now repurposed into an emergency escape shuttle. Once first to the scene to pick through warzones for valuable remains, it now serves as an excellent escape option for stations under heavy fire from outside forces. This escape shuttle boasts shields and numerous anti-personnel turrets guarding its perimeter to fend off meteors and enemy boarding attempts.", adminNotes: "Comes with turrets that will target anything without the neutral faction (nuke ops, xenos etc, but not pets).", creditCost: 30000 },
  { portId: "emergency", suffix: "zeta", name: "Tr%nPo2r& Z3TA", description: "A glitch appears on your monitor, flickering in and out of the options laid before you. It seems strange and alien, you may need a special technology to access the signal..", adminNotes: "Has an on-board experimental cloner that creates copies of its user, alien surgery tools, and a void core that provides unlimited power.", creditCost: 8000 },
  { portId: "arrival", suffix: "box", name: "arrival shuttle (Box)", canBeBought: false },
  { portId: "mining", suffix: "box", name: "mining shuttle (Box)", canBeBought: false },
  { portId: "labour", suffix: "box", name: "labour shuttle (Box)", canBeBought: false },
  { portId: "arrival", suffix: "donut", name: "arrival shuttle (Donut)", canBeBought: false },
  { portId: "infiltrator", suffix: "basic", name: "basic syndicate infiltrator", canBeBought: false },
  { portId: "infiltrator", suffix: "basic", name: "advanced syndicate infiltrator", canBeBought: false },
  { portId: "cargo", suffix: "delta", name: "cargo ferry (Delta)", canBeBought: false },
  { portId: "mining", suffix: "delta", name: "mining shuttle (Delta)", canBeBought: false },
  { portId: "mining", suffix: "kilo", name: "mining shuttle (Kilo)", canBeBought: false },
  { portId: "mining", suffix: "large", name: "mining shuttle (Large)", canBeBought: false },
  { portId: "labour", suffix: "delta", name: "labour shuttle (Delta)", canBeBought: false },
  { portId: "labour", suffix: "kilo", name: "labour shuttle (Kilo)", canBeBought: false },
  { portId: "mining_common", suffix: "meta", name: "lavaland shuttle (Meta)", canBeBought: false },
  { portId: "arrival", suffix: "delta", name: "arrival shuttle (Delta)", canBeBought: false },
  { portId: "arrival", suffix: "kilo", name: "arrival shuttle (Kilo)", canBeBought: false },
  { portId: "arrival", suffix: "pubby", name: "arrival shuttle (Pubby)", canBeBought: false },
  { portId: "arrival", suffix: "omega", name: "arrival shuttle (Omega)", canBeBought: false },
  { portId: "aux_base", suffix: "default", name: "auxilliary base (Default)", canBeBought: false },
  { portId: "aux_base", suffix: "small", name: "auxilliary base (Small)", canBeBought: false },
  { portId: "escape_pod", suffix: "default", name: "escape pod (Default)", canBeBought: false },
  { portId: "escape_pod", suffix: "large", name: "escape pod (Large)", canBeBought: false },
  { portId: "assault_pod", suffix: "default", name: "assault pod (Default)", canBeBought: false },
  { portId: "pirate", suffix: "default", name: "pirate ship (Default)", canBeBought: false },
  { portId: "hunter", suffix: "space_cop", name: "Police Spacevan", canBeBought: false },
  { portId: "hunter", suffix: "russian", name: "Russian Cargo Ship", canBeBought: false },
  { portId: "hunter", suffix: "bounty", name: "Bounty Hunter Ship", canBeBought: false },
  { portId: "ruin", suffix: "caravan_victim", name: "Small Freighter", canBeBought: false },
  { portId: "ruin", suffix: "pirate_cutter", name: "Pirate Cutter", canBeBought: false },
  { portId: "ruin", suffix: "syndicate_dropship", name: "Syndicate Dropship", canBeBought: false },
  { portId: "ruin", suffix: "syndicate_fighter_shiv", name: "Syndicate Fighter", canBeBought: false },
  { portId: "snowdin", suffix: "mining", name: "Snowdin Mining Elevator", canBeBought: false },
  { portId: "snowdin", suffix: "excavation", name: "Snowdin Excavation Elevator", canBeBought: false },
];

/**
 * SSmapping.shuttle_templates, by shuttle id. A later template with the same id replaces an earlier one, so the
 * advanced infiltrator (whose suffix is "basic") stands in for the basic one
 */
export const shuttleTemplates = new Map<string, ShuttleTemplate>(SHUTTLE_TEMPLATES.map((S) => [templateShuttleId(S), S]));

/** The emergency shuttles, which the captain can buy */
export const EMERGENCY_TEMPLATES: readonly ShuttleTemplate[] = [...shuttleTemplates.values()].filter((S) => S.portId === "emergency");
