// The field manual (docs/2026-12-21-frontier.md): how the Lantern Reach is played, for whoever has just woken up aboard.
// Opened from the OOC tab, the welcome aboard and the muster board. Its figures are the server's (frontier/manual.ts).
import { h } from "../../ui/dom";
import { registerWindow } from "../windows";
import { redraw, section } from "./parts";

interface ManualData {
  target: number;
  minutes: number;
  respawn: number;
  crate: number;
  post: { title: string; ship: string; brief: string; color: string } | null;
  guns: { name: string; range: number; reload: number; takes: string[] }[];
  pod: number;
  truce: number;
}
type Page = (d: ManualData) => (string | [string, string][])[];
const PAGES: [string, Page][] = [
  ["First hour", (d) => [
    `Four crews want this system. The first to ${d.target} influence takes it. If nobody has that much after ${d.minutes} minutes, whoever has the most does.`,
    [
      ["1. Wake up", "Find the bridge. Somebody takes the helm, somebody the sensors, somebody engineering. A crew of two can fly her; a crew of one can too, badly."],
      ["2. Pick a world", "The nearest is on your chart already. Click it on the helm's chart and the autopilot does the rest. The sensors find others as you go, and a long scan finds them sooner."],
      ["3. Survey it", "From orbit, at the sensors station. It pays, and it tells you what the air will do to you."],
      ["4. Land", "The helm lists the landing pad, or picks bare ground with the designator. Send a party: flags, field scanner, guns, a doctor. Leave somebody aboard."],
      ["5. Plant flags", "In the survey markers, and nowhere else. Every flag pays by the minute until somebody pulls it up."],
      ["6. Go again", "Sell what you brought back, buy fuel, take a contract, and be at the next world before anybody notices you have left this one."],
    ],
  ]],
  ["Markers and logs", (d) => [
    "Influence comes from holding places and from being first to know about them.",
    [
      ["Survey markers", "A steel post, chest high, four or five to a world. Use a claim flag in your hand and it says which way the nearest free one is; use it on the marker to plant it. To take somebody else's, pull their flag out with an empty hand: it takes a while, and they are told where you are."],
      ["What a marker pays", `One influence and some credits a minute. A crew that holds more than half of a world's markers gets half as much again from each. Every ${d.crate} minutes a marker that pays ore, plasma, food or samples puts a crate by: send for it at the requisitions console.`],
      ["Keeping one", "Stand by it, or leave a sentry gun, or build round it. A marker nobody watches belongs to whoever walks up."],
      ["The Builders", "Nine worlds have one great find each, and each says a word of the same sentence. Log six and you will know what is being asked, and where to go and answer. The first crew to answer does it for everybody."],
      ["Works", "Build beside a marker you hold: a signal mast makes it worth half as much influence again, an auger doubles what it yields, and a landing beacon brings orders and pods straight down to it and sends up what you stack on it. All three come from the requisitions console. Whoever takes the flag can take the works."],
      ["Raids", "Snuffers land for flags as well, once the round is under way, and more often for the leader's. You are told where. Hold them off and it pays; leave the marker to them and the flag is gone in a minute or two."],
      ["Camps", "Now and then Snuffers pitch black tents on a world and stand a cold lamp there. Until it is lit, every marker on that world pays a quarter less. The harbour says which marker it is near. They grow by one every five minutes, so go soon and go together. Shoot the kegs: the dark in them spoils their aim. When none are standing, light the lamp with an empty hand. The cage and the strongbox can be opened before that, by somebody quiet."],
      ["Orders", "Every faction wants something of its own here, in four acts. The status tab says what comes next, and the chart table says why. Each one done pays, and the late ones pay a lot."],
      ["Field scanner", "Use it in your hand and it says which way the nearest unrecorded thing is. Within two paces it logs it. Point it at a living creature to log that too. The first crew to log a thing gets the influence; the rest get a little money."],
    ],
  ]],
  ["Flying", () => [
    "A ship under way keeps going until somebody stops her.",
    [
      ["Plasma", "Every burn costs some, landing costs more, and lifting off a world costs three times what leaving a dock does. The helm shows what each course will take. Fill the fuel ports with plasma sheets, a tank, or a canister wrenched on."],
      ["Courses", "Click anywhere on the helm's chart: a world, empty space, or a ship to fall in with her."],
      ["Signals", "Violet rings on the chart are something nobody has a name for. Come right up beside one, and the sensors station will say what it is and what might be done about it. Whatever you choose is done."],
      ["The Vigil", "A wreck a mile long, on a ring of its own. There is no air in most of her and not much weight. Land on the barge that is moored to her, wear a suit, and bring a lamp."],
      ["Landing", "Stop over the place, then choose a dock or use the landing designator. Everyone who should be aboard had better be."],
      ["The Gravel", "A belt of rock with gaps in it. At more than half speed it comes in through the wall."],
      ["Nebulae", "They halve your sensors and hide you from everybody else's."],
      ["Ion storms", "They wander, bleed shields and short machines. Go round."],
      ["The Lantern", "Pretty. Hot."],
      ["Your cutter", "She waits in her berth at Candlewick. The helm can call her, and anybody can fly her. Two ships can hold two worlds. The Dandelion has two landers in her hangars besides: she never lands herself, so they are how her crew gets down, and the helm calls them home."],
    ],
  ]],
  ["Power and repairs", () => [
    "The reactor makes so much and no more. The engineering station shares it out, and somebody has to keep the reactor.",
    [
      ["Engines", "Speed, and how hard she turns."],
      ["Shields", "How much they hold and how fast they come back. They have to be raised at tactical first."],
      ["Guns", "How soon each is ready again. With none, none of them fire."],
      ["Sensors", "How far you see, and how well the guns aim."],
      ["The reactor", "Four fuel rods last about seventy minutes at full. Click it to tend it: throttle, tuning, rods, the lot. Bank it when you are parked for a while in the open; in dock it banks itself. A cutter's is sealed and wants nothing."],
      ["Tuning", "Bring the green line onto the amber one with the three dials. In tune she makes a unit more and burns less. It wanders off every few minutes, and after every hit."],
      ["Heat", "It rises with the throttle and falls with the coolant. At a hundred the rods drop and she is on her cells for eight minutes: let it cool, then light it again by hand."],
      ["Out of everything", "Turn the crank on the reactor for the cells. Press plasma sheets into dead rods at the rod rack, twenty to a rod. Water or snow will do for coolant. Nobody has to drift."],
      ["Faults", "Leaks, shorts, hot bearings. The ship says which room. Look at one to see what tool it wants next; the engineering station lists them. Left five minutes, they get worse."],
      ["Wrecked machines", "Five lengths of cable, then a welder. Nothing aboard is ever past mending."],
      ["The frame", "Feed metal or plasteel into the engineering station. A crippled ship limps, and has no guns, until her frame is back over a third."],
      ["Holes", "Mend them where they are: metal, a welder, and air from the stores. Shut the doors first."],
    ],
  ]],
  ["Science", () => [
    "Every world will tell you something, if somebody brings a piece of it home and asks it properly.",
    [
      ["Sample cases", "Point one at rock, ore, water, bare ground, plants or a dead beast, and it fills a jar. Used in your hand, it takes the air. One of each kind from each world: another crew's jars don't stop you filling yours."],
      ["Discoveries", "Log one with a field scanner and you bring away a piece of it too, into the case if you are carrying one. Those are the samples worth having."],
      ["The assay bench", "Use the case on it, then pick a sample. It is made of three to five things in a certain order. Set a row of reagents and run it: the bench says how many are right, and how many are in there but somewhere else. The fewer rows you need, the more data you get."],
      ["Knowing a world", "Everything from one world has one reagent in one place alike. After four samples the bench tells you which. If you keep notes you will know sooner."],
      ["No patience", "Leave it to the bench. It takes three quarters of a minute and learns half as much."],
      ["Papers", "Data buys papers, one at a time, on the bench's second page: slower fuel rods, a horn that calms beasts, skin for the weather, harder shells, markers worth more. Each asks for assays of certain kinds first. The first crew to file one gets the influence for it, and everybody else gets less than half."],
      ["Other crews' papers", "An empty hand on another crew's bench copies one out, for twenty seconds alone with it."],
    ],
  ]],
  ["Ashore", () => [
    "A landing party is more than a flag. Everybody who goes down has something to do there.",
    [
      ["Surgeons", "Every world has a sickness of its own. It is a nuisance, no worse, and passes in twenty-five minutes. A mask, gloves or a hat keeps it off, depending on the world."],
      ["The physic case", "Point it at plants, meat, bare ground, rock and water to gather five simples. Use it in your hand to put two in a vial. Two of the five cure each sickness, and it is a different two every round."],
      ["Finding a cure", "Give a vial to somebody who has it, and the lid of the case keeps the notes. If it helps for a while, one of the two is right. The first cure of each is worth influence. After that the same vial keeps it off people who haven't had it."],
      ["Hands", "A billy-can takes two or three foods. Use it in your hand to light the burner, and in half a minute there are two bowls for each. Meat mends you, greens quicken you, grain keeps the weather and sickness off, sweet things save your breath, mushrooms and spice give you light. Set the can down and an empty hand takes a bowl."],
      ["Eating together", "Two people at one pot get half as long again out of it."],
      ["Surveyors", "A survey slate, used in the hand, says how far and which way to a world's nearest sight peg. There are three. Take a sight at each and the world is mapped: your crew walks quicker there, and your markers on it earn a tenth more."],
      ["Quartermasters", "Somebody lives on every world, by a cloth with their goods on it. They always want something that comes from another world. Hand it over, or stand a crate of it on the cloth. It pays, and a quartermaster gets more thanks for it."],
      ["Neighbours", "The better they think of your crew, the more they do. First they tell you the way to things you haven't logged. A friend gets a crate of what the place is good for, and two people to stand by a flag. The first crew they count as family, they declare for, and that is worth 20 influence. Clearing a camp, finding a cure and making a map count with them as well."],
      ["Marines", "Snuffer camps, raids on your markers, and whatever lives there. See Markers and logs."],
    ],
  ]],
  ["Towns", () => [
    "What the Free Colonies came for. Anybody can hold a marker. They can live beside one.",
    [
      ["The bell", "Two of them are in the Dandelion's hold, in quilts. Plant a flag, carry a bell to within twelve paces of it, and use it in your hand. That is a town, and the bell is how you see to it: an empty hand opens its window."],
      ["Houses", "They come in crates. Stand where the front door should be and use one in your hand. A house has beds for four; the hall has the fire, the larder and water; the workshop has a bench and a blackboard; the infirmary has the medicine chest. They hold their air, on worlds that have none. Take the first few from the hold, and order more."],
      ["Sleepers", "Twenty-four people, in pods, in the vault. Each plate says who they are and what they do. Pull a pod aboard a lander, take it down to a town with a bed free, and open it with an empty hand."],
      ["What they do", "Farmers dig, weed and bring in the crop. Builders put up lamps and benches and mend things. Cooks make the larder last. Nurses treat the hurt, you as well. The watch has guns. Miners, tinkers and teachers earn ore, credits and data. Fiddlers cheer everybody up. The bell's window can set anybody to anything, at half the pace."],
      ["What they want", "Beds, food, water, a fire, medicine and somebody on watch. Put things in the larder, the hearth and the chest by hand. When they have it all they sing. When they have nothing for long enough, one of them goes back to sleep."],
      ["What it is worth", "Every soul is worth influence by the minute, more the happier they are, as long as our flag flies at the marker. A camp, a hamlet, a village and a town each pay once as well, and there are nine worlds."],
      ["The alarm", "Sound it at the bell, and everybody goes indoors but the watch."],
    ],
  ]],
  ["Fighting", (d) => [
    "It is never the quickest way to win. Sometimes it is the way to stop somebody else.",
    [
      ...d.guns.map((g): [string, string] => [g.name, `Reaches ${g.range} sectors, ready again in about ${g.reload} seconds. ${g.takes.length ? `Loaded by hand with ${g.takes.join(", ")}.` : "Needs power and nothing else."}`]),
      ["Aiming", "Pick the target at the tactical station. Slower, nearer and out in the open all make her easier to hit, and you too."],
      ["Shells", "Slugs break hulls, breaching shells open rooms to space, ion shells strip shields. They are in the racks on the gun deck."],
      ["Boarding pods", `Climb in, and tactical sends you: into a ship within ${d.pod} sectors whose shields are down or nearly, or down onto the world below. It goes one way.`],
      ["Running silent", "Others see you from less than half as far. No shields, no guns, half speed."],
      ["The Snuffers", "Raiders. They hunt whoever is alone, and they board. Breaking one pays, and her hold is adrift afterwards."],
      ["Crews of their own", "A faction nobody plays still flies, plants flags and guards them. Hail it, offer it an accord, or leave its guards be. It shoots back."],
      ["Strongboxes", "An empty hand on another crew's requisitions console opens her strongbox: a quarter of what they have, for twenty seconds alone with it. They will hear you."],
      ["Accords", "A captain or mate can offer another crew an accord at a chart table: no guns, no drawn flags, and each other's ships on the chart. Breaking one costs influence, and everybody hears."],
      ["Candlewick", `No gun fires within ${d.truce} sectors of it. Everybody drinks there. Be civil.`],
    ],
  ]],
  ["Money and work", () => [
    "Credits belong to the whole faction. Everybody aboard can see how many there are.",
    [
      ["Selling", "Put it on the cargo pad and sell it at the requisitions console: ore, sheets, hides, meat, crops, spice, most things with a use."],
      ["Buying", "Fuel, shells, flags, shelters, guns, medicine. It comes down on the same pad: at once in harbour, in about a minute and for a quarter more anywhere else."],
      ["The catalogue", "Every crate the old station's cargo bay could send for, and every machine there is, in its own crate. Pull that where it should stand and open it with an empty hand."],
      ["Hands for hire", "Short of crew? The Hands page of the requisitions console signs people on from Candlewick: shell-runners, fitters, barber-surgeons and guards, four at most. Click one with an empty hand and they will come with you, stay put, or go back to work. Pay them, and bring them home."],
      ["Refits", "Candlewick's yard will change your ship while she lies in harbour: more power, stronger shields, quicker guns. A flagship has room for three, a cutter for two, and the best want a logbook with something in it. See the requisitions console."],
      ["Contracts", "Up to three at a time from the contracts board: things to fetch, parcels, surveys, raiders to break, markers to mind. Influence as well as money."],
      ["Harbour news", "Every so often Candlewick rings its bell: a world that pays triple, a fallen star to bring in, a mint ship to escort, a price that has doubled. The status tab says what is on and for how long."],
      ["Salvage", "The Drift is full of dead ships. So is anywhere there has just been a fight: bring the ship alongside the wreck and take what is left at the sensors station."],
    ],
  ]],
  ["Trades", () => [
    "Whatever you signed on as, you were something before. The muster board asks what.",
    [
      ["Trouble aboard", "Every ten minutes or so something goes wrong in a crewed ship, and the ship says so if she knows. Bad vents want a mop and vines want a blade. An anomaly wants an analyser and a signaller. If something is moving that isn't crew, tell everybody and stay in twos."],
      ["Whose side are you on?", "In a crew of four or more, one of them may be somebody else's. They copy ships' logs into a black notebook for another crew. The console has wet ink on it for ten minutes afterwards, and the ship notices after three. Look in bags."],
      ["The mind and the units", "Two posts aren't people. The mind is the ship's AI: it sees by the cameras aboard, and opens doors and works machines on any of your ships, but it can't leave them. The units are cyborgs. Take one ashore and the mind can see what is round it."],
      ["The sea bag", "You come aboard with that job's clothes and tools in a bag, and whatever it knows or has wrong with it. A clown is still a clown at the helm."],
      ["Chits", "Good for one machine each. Use one in your hand aboard ship and it comes down on the cargo pad in a crate."],
      ["Research", "Each crew has its own. Spend points at a research console, and build what it finds at the lathe beside it. A server running aboard earns points, and so does everything the assay bench learns."],
      ["Cloning", "The big ships have a scanner and a pod. Put somebody in the scanner before they go ashore, or after they come back worse."],
      ["Letters", "Central Command still writes to the old station for things: a cake, ten carrots, somebody's appendix. They are on the contracts board, and they pay."],
    ],
  ]],
  ["The old station", () => [
    "Space Station 13 was here before any of the flags, and most of it still works.",
    [
      ["Getting there", "It is on the charts. A lander puts down on the pad beside it, and there is a door at the end of the walk."],
      ["What it is good for", "Everything a ship has no room for: cloning, genetics, a full research floor, robots, a kitchen garden, a proper engine."],
      ["Doors", "The halls are open to anybody. A department's doors open to the crew whose flag flies at its marker, and there are seven of those."],
      ["Working there", "The muster board has every job the station ever had. You start at your post with its kit, and belong to no crew."],
      ["Trouble", "Things go wrong aboard, and somebody who signed on with you may be the reason. Its captain's announcements stop at its hull."],
    ],
  ]],
  ["Dying", (d) => [
    "It happens. There are four crews and always a berth.",
    [
      ["Doctors", "Your body stays where it fell. Somebody who gets it to a sick bay soon can have you back in it."],
      ["Signing on again", `${d.respawn} minutes after you die you can go back to the muster board and sign on as somebody new, with any crew that has room. A link in the chat tells you when, and Sign On Again is in the OOC tab.`],
      ["Talking", "The headset: :h is everybody of yours, :s whoever is ashore, :e whoever keeps the engines, :c the officers if you are one, and ; is the whole Reach. The sensors station can hail another ship."],
      ["Out of reach", "All but ; go by the signal rack aboard your flagship, about eight sectors, with words dropping out near the edge. A signal mast, a cutter overhead or an ally's ship passes them on. If the rack is wrecked or the ship is running silent, you hear only who is near you."],
      ["Listening in", "The signal rack has a dial. Where the hiss stands up, that is another crew talking. If somebody might be listening to you, turn on the cipher; if somebody has one of your headsets, change the keys."],
      ["Languages", "Your crew has one of its own: start a line with a comma and its letter, as the language menu shows it. You will hear other people's as sounds, but the same word is always the same sound, and a word heard twice is a word you know. A phrasebook from requisitions gives you the first half."],
    ],
  ]],
];

registerWindow("field_manual", (c) => {
  const d = c.data as ManualData;
  const at = (c.state.page as number) ?? 0;
  c.body.style.setProperty("--ship", d.post?.color ?? "#ffb84a");
  section(c, "manual", "fr-manual", [at, d], () => [
    h("nav", {}, ...PAGES.map(([name], i) => h("button", { class: i === at ? "on" : "", onclick: () => ((c.state.page = i), redraw(c)) }, name))),
    h("article", {},
      at === 0 && d.post ? h("div", { class: "you" }, h("b", {}, `${d.post.title}, ${d.post.ship}`), h("p", {}, d.post.brief)) : null,
      h("h2", {}, PAGES[at][0]),
      ...PAGES[at][1](d).map((x) => (typeof x === "string" ? h("p", { class: "lead" }, x) : h("dl", {}, ...x.flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, b)]))))),
  ]);
});
