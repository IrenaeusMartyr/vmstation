// Signals (a departure, docs/2026-12-21-frontier.md): what there is between the worlds. Every so often the sensors pick
// up something that is neither a ship nor a place: a lamp, a voice, a cold hull, a thing nobody has a word for. A ship
// that comes right up to it and stops can see what it is, and then somebody has to decide what to do about it. What
// they decide is done and can't be taken back, and the signal is gone. Some answers want something the ship must have.
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml as e } from "../../engine/atom";
import { world } from "../../engine/world";
import { typeExists } from "../../engine/typetree";
import { info, log, LogCategory } from "../../log";
import { Living } from "../mobs/living";
import { fuelOf } from "../overmap/engines";
import { OVERMAP_SIZE, sectors } from "../overmap/overmap";
import { pick, prob, rand } from "../util";
import { chart, isCharted } from "./charts";
import { distance, drifters, type Drifter } from "./contacts";
import { hitShip } from "./combat";
import { logFind } from "./discoveries";
import { FACTIONS, standings } from "./factions";
import { hazardAt } from "./hazards";
import { deedHooks, addCredits, addInfluence, spend } from "./influence";
import { SHELL } from "./parts";
import { secondsLeft } from "./round";
import { aboard, effect, note, shakeShip, states, tellShip, type ShipState } from "./systems";
import { deliver, padsOf } from "./trade";
import { spawnRaider } from "./traffic";

type Answer = {
  id: string;
  label: string;
  /** Why this ship can't, if she can't */
  no?: (st: ShipState) => string | null;
  /** What comes of it, as it is told to everyone aboard */
  run: (st: ShipState, D: Drifter, user: Mob) => string;
};
interface Signal {
  id: string;
  /** What the sensors call it from far off */
  name: string;
  /** What it turns out to be, from close to */
  what: string;
  text: string;
  answers: Answer[];
}

// ---- what an answer can do ----
const METAL = "/obj/item/stack/sheet/metal";
const PLASTEEL = "/obj/item/stack/sheet/plasteel";
const PLASMA = "/obj/item/stack/sheet/mineral/plasma";
const give = (st: ShipState, name: string, ...things: [string, number][]) => deliver(st, name, things, false, 40);
const pay = (st: ShipState, n: number) => (addCredits(st.faction, n), `${n} credits`);
const known = (st: ShipState, n: number, deed: string) => addInfluence(st.faction, n, "contracts", deed);
const hurt = (st: ShipState, kind: "rock" | "laser" | "ion" | "missile" | "slug" = "rock", times = 1) => {
  for (let i = 0; i < times; i++) hitShip(st, kind, null);
};
const ambush = (st: ShipState, tier: number) => {
  const a = Math.random() * Math.PI * 2;
  const at = (n: number) => Math.min(OVERMAP_SIZE - 1, Math.max(0, n));
  const D = spawnRaider(tier, [at(st.S.x + Math.cos(a) * 1.3), at(st.S.y + Math.sin(a) * 1.3)]);
  D.prey = st.spec.id;
  return D.name;
};
/** The nearest world they haven't charted goes on the chart. Its name, or null when they have them all */
const chartOne = (st: ShipState) => {
  const s = [...sectors.values()].filter((x) => !isCharted(st.faction, x)).sort((a, b) => distance(a, st.S) - distance(b, st.S))[0];
  if (s) chart(st.faction, s);
  return s?.name ?? null;
};
/** Something alive comes aboard over the cargo pad */
const aboardComes = (st: ShipState, type: string, name: string) => {
  const T = padsOf(st)[0]?.getTurf();
  if (!T || !typeExists(type)) return;
  const M = world.spawn<Atom>(type, T);
  M.name = name;
};
const refuel = (st: ShipState, sheets: number) => give(st, "plasma", [PLASMA, sheets]);
const needPad = (st: ShipState) => (padsOf(st).length ? null : "no working cargo pad");
const needSensors = (st: ShipState) => (effect(st, "sensors") >= 1 ? null : "the sensors want full power");
const needMoney = (n: number) => (st: ShipState) => (standings[st.faction].credits >= n ? null : `${n} credits`);
const needHand = (posts: string[], words: string) => (st: ShipState) =>
  aboard(st).some((M) => M instanceof Living && !M.stat && !!M.client && posts.some((p) => new RegExp(p, "i").test(M.mind?.assignedRole ?? ""))) || aboard(st).filter((M) => M.client && !M.stat).length <= 2 ? null : words;
const DOCTORS = ["surgeon", "medic", "doctor", "leech", "healer", "physician"];
const leave: Answer = { id: "leave", label: "Leave it be", run: () => "We leave it where it is, and nobody says anything for a while." };

export const SIGNALS: Signal[] = [
  {
    id: "lifeboat", name: "a slow beacon", what: "Lifeboat, no drive",
    text: "Six seats and nine people. The frost is on the inside of the glass. Somebody is holding up a child's drawing of a ship, and it is quite a good likeness of ours.",
    answers: [
      { id: "take", label: "Bring them across", no: needPad, run: (st) => {
        known(st, 8, "Took nine people off a lifeboat.");
        give(st, "what they had with them", ["/obj/item/reagent_containers/food/snacks/grown/potato", 3], ["/obj/item/toy/crayon/red", 1], ["/obj/item/stack/sheet/mineral/silver", rand(3, 6)]);
        return "Nine people come over the pad one at a time. They sleep on the deck until a Candlewick pilot boat comes for them, and leave behind everything they can spare, which isn't much.";
      } },
      { id: "tow", label: "Give them a bearing and a spare cell", run: (st) => {
        known(st, 3, "Set a lifeboat on its way.");
        return "They wave until they are too small to see. Then the light on their stern goes on, and stays on.";
      } },
      { id: "rob", label: "Take the beacon and the seats' worth", run: (st) => {
        addInfluence(st.faction, -10, "contracts", "Robbed a lifeboat.");
        return `The beacon's gold and the seat fittings come to ${pay(st, 700)}. Nobody aboard them says a word. The drawing is still up against the glass as we leave.`;
      } },
      leave,
    ],
  },
  {
    id: "lamp", name: "a light that shouldn't be there", what: "Lamp-buoy, unlit",
    text: "One of Candlewick's lane markers, dark, with its shutters jammed. There is a card wired to it: 'Out of oil. Whoever reads this has it to do. Thank you.'",
    answers: [
      { id: "light", label: "Fill it and light it (60 credits of oil)", no: needMoney(60), run: (st) => {
        spend(st.faction, 60);
        known(st, 5, "Relit a lane buoy.");
        for (const o of states.values()) if (o !== st) note(o, `A lane buoy has been relit by ${FACTIONS[st.faction].theName}.`);
        const w = chartOne(st);
        return `It catches at the second match, and for a sector around there is somewhere to steer by.${w ? ` By its light somebody spots ${w}, and puts it on the chart.` : ""}`;
      } },
      { id: "strip", label: "Unship the lens and sell it", run: (st) => {
        addInfluence(st.faction, -4, "contracts", "Broke up a lane buoy.");
        return `The lens is worth ${pay(st, 450)} to somebody who doesn't ask. The card comes loose, and goes along with us for a while.`;
      } },
      leave,
    ],
  },
  {
    id: "coffin", name: "something very cold", what: "Cryogenic pod, one occupant",
    text: "One pod, a long way from whatever dropped it. The occupant has been asleep for a hundred and forty years, and the battery has an hour left. The label says only DO NOT WAKE BEFORE ARRIVAL.",
    answers: [
      { id: "wake", label: "Wake them", no: needHand(DOCTORS, "wants a doctor aboard"), run: (st, _D, user) => {
        logFind(st.faction, user, "The Sleeper's Account", "Woke, asked where this was, and was told. Said: 'Then we are early,' and wouldn't explain. Ate four breakfasts and drew us, from memory, a chart of the Reach with ten worlds on it.", 8);
        chartOne(st);
        return "They sit up, ask for the date and laugh until they have to lie down again. What they remember fills eleven pages of the log.";
      } },
      { id: "charge", label: "Change the battery and let them sleep", run: (st) => {
        known(st, 4, "Let a sleeper sleep.");
        return "A new cell, good for two centuries. Somebody has tucked a note in beside them. Nobody will say who, or what is in it.";
      } },
      { id: "sell", label: "Sell the pod to a collector, as it is", run: (st) => {
        addInfluence(st.faction, -12, "contracts", "Sold a sleeper.");
        return `A ship with no name on it comes for the pod inside the hour. ${pay(st, 1200)}. It doesn't feel like enough. It wouldn't have.`;
      } },
      leave,
    ],
  },
  {
    id: "minefield", name: "a great many small echoes", what: "Old minefield",
    text: "Forty or so, round as apples, from a war whose sides nobody can name any more. In the middle of them is the freighter they were waiting for. It found them.",
    answers: [
      { id: "thread", label: "Take her in slowly", run: (st) => {
        if (prob(35 + 25 * effect(st, "sensors"))) {
          give(st, "a dead freighter's hold", [PLASTEEL, rand(12, 20)], ["/obj/item/stack/sheet/mineral/titanium", rand(8, 16)], [`${SHELL}/breacher`, 2], ["/obj/item/stack/sheet/mineral/gold", rand(4, 9)]);
          return "Four hundred metres in forty minutes, with somebody calling the bearings and nobody else breathing. The hold is full. Then forty minutes back.";
        }
        hurt(st, "missile", 2);
        return "One of them turns round to look at us. Then it comes to say hello.";
      } },
      { id: "shoot", label: "Set them off from here", no: (st) => (effect(st, "guns") > 0 ? null : "the guns have no power"), run: (st) => {
        st.loudUntil = world.time + 600;
        known(st, 4, "Cleared an old minefield.");
        return "It takes one shot. The rest is them doing it to each other, in a ring, like a firework somebody has waited a century to see. Everyone in the Reach knows where we are now.";
      } },
      leave,
    ],
  },
  {
    id: "whale", name: "something enormous, moving", what: "Alive",
    text: "It is a mile long and the colour of deep water, and it swims, though there is nothing out here to swim in. It is singing. The glasses in the mess are ringing with it.",
    answers: [
      { id: "listen", label: "Match its course and listen", no: needSensors, run: (st, _D, user) => {
        logFind(st.faction, user, "The Long Swimmer", "One of them, and it was enough. It sings on a falling scale of nine notes, over and over, and the ninth is the one it seems to be unsure about.", 12);
        for (const M of aboard(st)) if (M instanceof Living) M.adjustBruteLoss(-15);
        return "For a quarter of an hour we fly beside it with the engines off. Nobody's shoulder hurts. Nobody can remember, afterwards, who said to turn back.";
      } },
      { id: "answer", label: "Sing back", run: (st) => {
        if (prob(60)) {
          st.S.vx *= 1.5;
          st.S.vy *= 1.5;
          const w = chartOne(st);
          return w ? `It turns one eye the size of a hangar on us, thinks about it, and gives us a push. It was going to ${w} anyway, and now we know where that is.` : "It turns one eye the size of a hangar on us, and gives us a push. It may have been laughing.";
        }
        shakeShip(st, 2, 2000);
        hurt(st, "rock");
        return "It is delighted. It rolls over to have its belly scratched. We are not large enough to do this safely.";
      } },
      { id: "harpoon", label: "Take what it's worth", no: (st) => (effect(st, "guns") >= 1 ? null : "the guns want more power"), run: (st) => {
        hurt(st, "slug", 3);
        addInfluence(st.faction, -8, "contracts", "Fired on something that was singing.");
        give(st, "blubber", ["/obj/item/reagent_containers/food/snacks/meat/slab", 14], ["/obj/item/stack/sheet/animalhide/generic", 8]);
        return "It hits us with its tail, once, and goes. There is a great deal of meat. The glasses have stopped ringing, and the mess is very quiet.";
      } },
      leave,
    ],
  },
  {
    id: "bait", name: "a distress call", what: "Freighter, listing, no lights",
    text: "A woman's voice, very calm, giving a position over and over. The freighter is there, listing, with a fire painted on one side. Painted, somebody says. Look at it again.",
    answers: [
      { id: "help", label: "Go alongside to help", run: (st) => {
        if (prob(35)) {
          known(st, 6, "Answered a distress call.");
          give(st, "a freighter captain's thanks", ["/obj/item/reagent_containers/food/drinks/bottle/rum", 2], ["/obj/item/stack/sheet/mineral/plasma", 20], ["/obj/item/storage/firstaid/regular", 1]);
          return "It was only the way the light fell. The fire is real, and so is she, and it is out in ten minutes with both crews on the hose. She insists on the rum.";
        }
        const n = ambush(st, 2);
        return `The voice stops in the middle of a word, the way a recording does. The ${n} was behind her the whole time.`;
      } },
      { id: "wait", label: "Stand off and watch", no: needSensors, run: (st) => {
        const n = ambush(st, 1);
        return `After ten minutes the ${n} loses patience and comes out from behind her, a good deal further off than they would have liked.`;
      } },
      { id: "shoot", label: "Put a shot into the painted fire", no: (st) => (effect(st, "guns") > 0 ? null : "the guns have no power"), run: (st) => {
        if (prob(75)) {
          known(st, 5, "Broke up a wrecker's trap.");
          return `The freighter comes apart like the plywood it was. Two men in a dinghy put their hands up. Candlewick has been wanting to talk to them: ${pay(st, 500)}.`;
        }
        addInfluence(st.faction, -15, "contracts", "Fired on a ship that was asking for help.");
        return "It wasn't paint.";
      } },
      leave,
    ],
  },
  {
    id: "library", name: "a pattern in the noise", what: "Data buoy, very old make",
    text: "Pale green stone, or something that has decided to be. It is no bigger than a barrel, and it has been counting. It is up to a number that somebody works out is the age of the Lantern, in days, less eleven.",
    answers: [
      { id: "read", label: "Work at it", no: needHand(["scientist", "survey", "research", "scholar", "seer", "analyst", "naturalist"], "wants somebody who reads such things"), run: (st, _D, user) => {
        logFind(st.faction, user, "The Counting Stone", "It counts days, and it began eleven days after the star did. Whoever set it going was late, and has noted this down, with an apology, in the first line.", 10);
        return "It takes three goes. The first line, when it comes, is an apology.";
      } },
      { id: "take", label: "Bring it aboard and sell it", no: needPad, run: (st) => {
        const what = pay(st, 900);
        if (prob(40)) hurt(st, "ion");
        return `The assay office gives us ${what} for it. It stopped counting the moment it was moved, and something on every deck stopped with it, for a second.`;
      } },
      leave,
    ],
  },
  {
    id: "wedding", name: "music, on every channel", what: "Two freighters, lashed together",
    text: "There are lanterns strung between them, and forty people in the space between in borrowed suits, dancing. It is a wedding. They would be offended if we didn't.",
    answers: [
      { id: "go", label: "Go to the wedding", run: (st) => {
        known(st, 4, "Danced at a wedding between the worlds.");
        for (const M of aboard(st)) if (M instanceof Living) {
          M.adjustBruteLoss(-10);
          M.adjustFireLoss(-10);
        }
        give(st, "cake", ["/obj/item/reagent_containers/food/snacks/store/cake/plain", 1], ["/obj/item/reagent_containers/food/drinks/bottle/champagne", 2]);
        return "We stay for two dances and leave with half a cake. The bride's mother has told us something about the price of silver that turns out to be true.";
      } },
      { id: "gift", label: "Send over a gift (250 credits)", no: needMoney(250), run: (st) => {
        spend(st.faction, 250);
        known(st, 10, "Gave a wedding gift that is still talked about.");
        return "Both families have cousins on every freighter in the Reach. By evening there isn't a deck in Candlewick where somebody won't stand us a drink.";
      } },
      { id: "business", label: "Ask if anybody is selling anything", run: (st) => {
        give(st, "a guest's spare stock", [METAL, 40], [`${SHELL}/slug`, 3], ["/obj/item/stack/cable_coil", 30]);
        return "Somebody's uncle is always selling something. He throws in the cable because it's a wedding.";
      } },
      leave,
    ],
  },
  {
    id: "stowaway", name: "a very small ship", what: "Escape capsule, one life sign",
    text: "The life sign is about the size of a loaf. The capsule's log has one entry, in a child's hand: 'We could not take her where we are going so she is going somewhere better. Her name is Biscuit.'",
    answers: [
      { id: "keep", label: "Bring Biscuit aboard", no: needPad, run: (st) => {
        aboardComes(st, pick(["/mob/living/simple_animal/pet/cat", "/mob/living/simple_animal/pet/dog/corgi", "/mob/living/simple_animal/pet/fox"]), "Biscuit");
        known(st, 2, "Took in a stray.");
        return "Biscuit comes over the pad, looks the ship up and down, and sits on the captain's coat.";
      } },
      leave,
    ],
  },
  {
    id: "derelict", name: "a cold hull", what: "Tug, abandoned in good order",
    text: "Lashed, swept and locked, with the keys on a hook by the lock and a chalk arrow pointing at them. The reactor is warm. So is the kettle.",
    answers: [
      { id: "tanks", label: "Drain her tanks", no: needPad, run: (st) => {
        refuel(st, rand(25, 45));
        return "Good clean plasma, more than a tug that size should want. We leave the keys on the hook.";
      } },
      { id: "search", label: "Search her properly", run: (st) => {
        if (prob(30)) {
          for (const M of aboard(st)) if (M instanceof Living) M.adjustToxLoss(6);
          return "In the last cabin there is a pot of soup, still hot, and nine bowls. Everyone who went over comes back with a headache, and nobody wants to talk about the nine bowls.";
        }
        give(st, "a tug's lockers", ["/obj/item/storage/toolbox/mechanical", 1], ["/obj/item/clothing/suit/space", 1], ["/obj/item/clothing/head/helmet/space", 1], ["/obj/item/stack/sheet/mineral/silver", rand(6, 12)], [`${SHELL}/ion`, 2]);
        return "Tools, a suit and a cash box. The last page of the log says 'Gone to see about the light', and is dated tomorrow.";
      } },
      { id: "scrap", label: "Cut her up for plate", no: needPad, run: (st) => {
        give(st, "a tug, in pieces", [METAL, 50], [PLASTEEL, rand(14, 24)]);
        return "An hour with the torches. The kettle goes on whistling until somebody thinks to cut the galley loose.";
      } },
      leave,
    ],
  },
  {
    id: "toll", name: "three ships in a row", what: "A toll",
    text: "Two skiffs and a sort of a barge, with a chain between them and a hand-lettered sign: TOLE. An unshaven man in a very good hat would like four hundred credits, for the upkeep.",
    answers: [
      { id: "pay", label: "Pay it (400 credits)", no: needMoney(400), run: (st) => {
        spend(st.faction, 400);
        const w = chartOne(st);
        return `He writes out a receipt. It has a number on it, and the number is 2.${w ? ` For another nothing at all, he says, he'll tell us where ${w} is, and does.` : " He waves until we are out of sight."}`;
      } },
      { id: "haggle", label: "Ask to see the upkeep", run: (st) => {
        if (prob(55)) {
          spend(st.faction, Math.min(80, standings[st.faction].credits));
          return "He looks at the chain. He looks at the sign. It comes out that it is their first day. We settle on eighty and a short talk about spelling.";
        }
        const n = ambush(st, 1);
        return `He is hurt by the question. So is his brother-in-law, who has the ${n}.`;
      } },
      { id: "ram", label: "Go through the chain", run: (st) => {
        hurt(st, "slug");
        known(st, 3, "Broke an unlawful toll.");
        return "It was a real chain, as it turns out. It is several now, and the man in the good hat is composing a letter.";
      } },
    ],
  },
  {
    id: "shrine", name: "nine lights in a ring", what: "A shrine, or a set of instructions",
    text: "Nine small lamps in a ring a mile across, eight of them burning. They are older than the port. Somebody has kept them filled. The ninth has never been lit; its wick is still white.",
    answers: [
      { id: "tend", label: "Fill the eight", run: (st) => {
        known(st, 5, "Tended the nine lamps.");
        st.shields = Math.min(st.spec.shields, st.shields + st.spec.shields * 0.5);
        st.hull = Math.min(st.spec.integrity, st.hull + 15);
        return "It takes the better part of a watch. The ship sits easier afterwards, and engineering can't find what it was that had been creaking.";
      } },
      { id: "ninth", label: "Light the ninth", run: (st, _D, user) => {
        if (prob(50)) {
          logFind(st.faction, user, "The Ninth Lamp", "It burned for four seconds, violet, and in that light there was somebody standing at every one of the other eight. Then it went out, and the wick was white again.", 15);
          return "It burns for four seconds. Nobody who was at a window will say what they saw, but they all tell the same silence.";
        }
        hurt(st, "ion", 2);
        return "It won't take. Everything else aboard goes out instead, all at once, politely.";
      } },
      leave,
    ],
  },
  {
    id: "deserters", name: "somebody keeping very quiet", what: "Snuffer skiff, showing a white shirt",
    text: "Three of them, and none of them twenty. They have run from their ship with her codebook and no food. They want to go to Candlewick, and to not be hanged there.",
    answers: [
      { id: "carry", label: "Take the book, and their word", no: needPad, run: (st) => {
        known(st, 7, "Brought three Snuffers in from the cold.");
        for (const D of drifters.values()) if (D.kind === "raider") note(st, `The codebook puts the ${D.name} at ${D.x.toFixed(0)}, ${D.y.toFixed(0)}.`);
        give(st, "what they ran with", ["/obj/item/gun/energy/laser", 1], [`${SHELL}/slug`, 4]);
        return "The youngest says thank you to the airlock. The codebook has their old captain's courses in it, and some very bad poems.";
      } },
      { id: "bounty", label: "Hand them in for the bounty", run: (st) => {
        const what = pay(st, 900);
        addInfluence(st.faction, -3, "contracts", "Handed in three deserters.");
        return `${what}, at the harbour office, in an envelope. The clerk doesn't look up.`;
      } },
      { id: "feed", label: "Feed them and send them on", run: (st) => {
        known(st, 4, "Fed three runaways and asked them nothing.");
        return "They eat like people who have been counting biscuits. Then they go, in the wrong direction, and correct it, and go in the right one.";
      } },
    ],
  },
  {
    id: "seeds", name: "a drifting cloud", what: "Seed pods, thousands of them",
    text: "Each is the size of a fist, furred in silver, with a sail. They have come from outside the Reach, and they are all going the same way, and they part round the ship like a crowd round a pillar.",
    answers: [
      { id: "gather", label: "Net some", no: needPad, run: (st) => {
        give(st, "seeds from outside", ["/obj/item/seeds/random", 6], ["/obj/item/seeds/ambrosia/vulgaris", 1]);
        return "The net comes in glittering. Six will grow in anything, the botanist says, and what they will grow into is anybody's guess.";
      } },
      { id: "follow", label: "Plot where they are going", no: needSensors, run: (st, _D, user) => {
        const w = chartOne(st);
        logFind(st.faction, user, "The Silver Migration", "Seeds under sail, older than the light they steer by. They are bound for Carrow, every one, and will be there in six hundred years. Something there must once have been worth the trip.", 7);
        return `Every sail is trimmed for the same port.${w ? ` The plot runs straight past ${w}, which wasn't on the chart until now.` : ""}`;
      } },
      { id: "burn", label: "Go through them with the engines lit", run: (st) => {
        if (prob(50)) hurt(st, "rock");
        return "They go up like paper. It is very beautiful, and nobody looks at whoever gave the order.";
      } },
      leave,
    ],
  },
  {
    id: "twin", name: "a ship exactly our size", what: "Us",
    text: "Our name is on her bow. Our lights are on in her windows, and somebody on her bridge is looking at us through binoculars. She has a hole in her, amidships, that we don't.",
    answers: [
      { id: "hail", label: "Hail her", run: (st, _D, user) => {
        logFind(st.faction, user, "The Other One", "She answered in the helmsman's own voice, half a minute before we hailed her. She said: 'Not the left-hand one.' Then she wasn't there.", 9);
        st.lastHitBy = null;
        return "The answer comes half a minute before we send the question. 'Not the left-hand one,' it says, in a voice everybody on the bridge knows. Then there is nothing there.";
      } },
      { id: "patch", label: "Brace our own hull, amidships, now", run: (st) => {
        st.hull = Math.min(st.spec.integrity, st.hull + 30);
        return "Nobody argues. Every spare plate goes in amidships. When we look again she hasn't got the hole either, and then she isn't there at all.";
      } },
      leave,
    ],
  },
  {
    id: "casino", name: "a very bright light", what: "The Second Chance, a card room under sail",
    text: "A paddle-boat, near enough, with eleven hundred coloured bulbs and an air supply of doubtful provenance. The tables are open. The house, it says over the door, is honest, underlined twice.",
    answers: [
      { id: "small", label: "A friendly game (300 credits)", no: needMoney(300), run: (st) => {
        spend(st.faction, 300);
        if (prob(48)) return `The cards are kind. We are up, and somebody has the sense to leave: ${pay(st, 650)}.`;
        return "The cards are not kind, but they are very polite about it, and there are sandwiches.";
      } },
      { id: "big", label: "The back room (1500 credits)", no: needMoney(1500), run: (st) => {
        spend(st.faction, 1500);
        if (prob(42)) {
          known(st, 5, "Broke the bank at the Second Chance.");
          return `At four in the morning the other man folds, and laughs, and takes off his hat to us: ${pay(st, 3800)}.`;
        }
        return "Four queens. He had four queens. There aren't words for it, and the ones there are get written up in the log and crossed out again.";
      } },
      { id: "watch", label: "Watch the dealer's hands", no: needSensors, run: (st) => {
        const what = pay(st, 500);
        return `The house isn't honest. The house would rather that weren't generally known, and has ${what} to say so.`;
      } },
      leave,
    ],
  },
];

// ---- where they are ----
const byId = new Map(SIGNALS.map((S) => [S.id, S]));
/** Which have been met this round: none comes twice until all have come once */
const met = new Set<string>();
const MOST = 5;
const NEAR = 0.45;
let next = 0;
let count = 0;

export function spawnSignal(id?: string, at?: [number, number]): Drifter | null {
  let left = SIGNALS.filter((S) => !met.has(S.id));
  if (!left.length) {
    met.clear();
    left = SIGNALS;
  }
  const S = id ? byId.get(id) : pick(left);
  if (!S) return null;
  met.add(S.id);
  let spot = at;
  for (let i = 0; !spot && i < 40; i++) {
    const p = { x: rand(1, OVERMAP_SIZE - 2), y: rand(1, OVERMAP_SIZE - 2) };
    const h = hazardAt(p.x, p.y);
    if ((h && h !== "nebula") || [...sectors.values()].some((s) => distance(s, p) < 1.5) || [...drifters.values()].some((d) => distance(d, p) < 2)) continue;
    spot = [p.x, p.y];
  }
  if (!spot) return null;
  const D: Drifter = {
    id: `s${++count}`, kind: "signal", name: S.name, hullName: "unknown", desc: S.id, color: "#c9a2ff", x: spot[0], y: spot[1], vx: 0, vy: 0, hull: 1, maxHull: 1, shields: 0, maxShields: 0,
    signature: 0.75, speed: 0, tier: 1, prey: null, goal: null, nextShot: 0, boarders: 0, hold: [], hurtBy: new Map(), until: world.time + rand(9000, 15000),
  };
  drifters.set(D.id, D);
  return D;
}
/** Once a second, with the rest of the traffic */
export function tickSignals() {
  if (secondsLeft() === null || world.time < next) return;
  next = world.time + rand(900, 2100);
  if ([...drifters.values()].filter((D) => D.kind === "signal").length < MOST) spawnSignal();
}
export function startSignals() {
  met.clear();
  count = 0;
  next = world.time + 600;
  for (let i = 0; i < 3; i++) spawnSignal();
}

/** What a ship makes of one: from close to, what it is and what might be done about it */
export function lookAtSignal(st: ShipState, D: Drifter): { lines: string[]; answers: { id: string; label: string; no: string | null }[] } {
  const S = byId.get(D.desc);
  if (!S) return { lines: [], answers: [] };
  if (distance(st.S, D) > NEAR) return { lines: ["It isn't a ship, and it isn't on any chart. Come right up to it and stop, and we'll see what it is."], answers: [] };
  return { lines: [`${S.what}.`, S.text], answers: S.answers.map((A) => ({ id: A.id, label: A.label, no: A.no?.(st) ?? null })) };
}
/** Somebody has decided */
export function answerSignal(st: ShipState, D: Drifter, answer: string, user: Mob): string | null {
  const S = byId.get(D.desc);
  const A = S?.answers.find((x) => x.id === answer);
  if (!S || !A) return "That isn't one of the things we can do.";
  if (distance(st.S, D) > NEAR || Math.hypot(st.S.vx, st.S.vy) > 0.03) return "Come right up to it and stop.";
  const no = A.no?.(st);
  if (no) return `We can't: ${no}.`;
  drifters.delete(D.id);
  deedHooks.did(st.faction, "answered");
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} chose ${S.id}/${A.id} for ${st.spec.name}`);
  const came = A.run(st, D, user);
  note(st, `${S.what}: ${A.label.replace(/ \(.*\)$/, "").toLowerCase()}.`);
  tellShip(st, `<b>${e(S.what)}.</b> <i>${e(came)}</i>`, "sound/vm/space/scan_found.ogg", 45);
  info(`the Reach: ${st.spec.name} met ${S.id}: ${A.id}`);
  return null;
}
