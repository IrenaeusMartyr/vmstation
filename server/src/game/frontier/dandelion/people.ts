// The people of the Dandelion's valley (a departure, docs/2026-12-21-frontier.md). Most of them were born aboard; none
// of them is in anybody's crew. They keep the bakery, the school, the sheep that turned out to be goats and the bell,
// they talk to whoever stops, and nobody can hurt them. Some of them walk about a little.
import { escapeHtml as e } from "../../../engine/atom";
import { Intent, type Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { defineType } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import { SimpleAnimal } from "../../mobs/simple";

const FOLK = "/mob/living/simple_animal/valley_folk";
const ICON = "icons/vm/space/dandelion_folk";
defineType(FOLK, "/mob/living/simple_animal", {
  name: "villager", desc: "Somebody who lives here.", icon: ICON, iconState: "miller", iconLiving: "miller", iconDead: "miller", gender: "plural",
  maxHealth: 200, health: 200, wander: 0,
  // Nothing knocks them down, pushes them about or hurts them
  statusFlags: 16, moveResist: 1e9, density: true, healable: 0,
  responseHelp: "greets", responseDisarm: "reaches for", responseHarm: "raises a hand to",
  speakChance: 1, turnsPerMove: 30, minbodytemp: 0, maxbodytemp: 5000,
  atmosRequirements: { min_oxy: 0, max_oxy: 0, min_tox: 0, max_tox: 0, min_co2: 0, max_co2: 0, min_n2: 0, max_n2: 0 },
  faction: ["neutral", "dandelion"],
});
/** What each says to whoever stops: in this order, round and round */
const LINES = new Map<string, string[]>();

class ValleyFolk extends SimpleAnimal {
  override type = FOLK;
  private said = 0;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    this.faceAtom(user);
    if (world.time < this.rested) return true;
    if (user.intent !== Intent.Help) {
      this.rested = world.time + 20;
      user.visibleMessage(`<span class='warning'>${e(user.name)} raises a hand to ${e(this.name)}. A goat, some way off, stops chewing.</span>`, `<span class='warning'>You raise a hand to ${e(this.name)}, who has known everybody aboard since they were born, and looks at you as if you were four. You put it down again.</span>`);
      return true;
    }
    this.rested = world.time + 15;
    const L = LINES.get(this.type) ?? ["Mind the goats."];
    this.say(L[this.said++ % L.length]);
    return true;
  }
}
registerType(FOLK, ValleyFolk);

const folk = (id: string, name: string, desc: string, vars: Record<string, unknown>, lines: string[], aloud: string[] = [], does: string[] = []) => {
  const path = `${FOLK}/${id}`;
  defineType(path, FOLK, { name, desc, iconState: id, iconLiving: id, iconDead: id, speak: aloud, emoteSee: does, ...vars });
  LINES.set(path, lines);
  return path;
};
const STILL = {};
const STROLLS = { wander: 1, turnsPerMove: 40 };
export const PEOPLE = {
  speaker: folk("speaker", "Speaker Wilhelmina Oates", "White bun, yellow scarf, and a gavel she has never had to use twice.", STILL,
    ["Welcome to the Hall. If you want to complain, the queue is that chair.", "I was born between two stars, and so was my mother. We are very good at waiting.", "Item one: who is going down. Item two: who is staying. Item three: biscuits. We always start with item three.", "The captain has the ship. I have everybody in it. It works out."], ["Order. Order! Thank you. Biscuits."], ["straightens a stack of minutes.", "looks at the clock with no hands."]),
  baker: folk("baker", "Tobias Crumb", "Flour to the elbows, flour in the beard, and a handprint in flour on the back of the apron that must be somebody else's.", STILL,
    ["That one's for you. No, that one. I had you down as a crust person.", "The oven's never been out. My gran lit it off the engines. So it's space bread, if you think about it. Don't think about it.", "First thing you do on a new world is bake. Then it smells like somewhere.", "We're expecting. The baby, I mean. And also a batch at four."], ["Bread!", "Mind, it's hot. It's always hot."], ["slaps a loaf on the bottom, and listens.", "sneezes, and vanishes briefly."]),
  taverner: folk("taverner", "Sess Longpour", "Green scales, black skirt, clean apron. She can carry eleven glasses and one opinion.", STILL,
    ["The Lead Balloon. Yes, like it went down like. No, you're not the first.", "What'll it be? There's beer, there's the other beer, and there's what the engineers drink.", "Sit by the fire. It's a real one. We had to form a committee.", "You off down there? First one's free, then. Tell me what the rain's like."], ["Who's having the pie?", "Not on the table, Barney."], ["polishes a glass, holds it up, and polishes it again.", "tops something up."]),
  teacher: folk("teacher", "Miss Lumen", "She glows a soft violet, a little brighter when somebody gets it right.", STILL,
    ["Good morning. Say good morning, everybody.", "We did rain today. I threw a cup of water at them. They wanted to know who was throwing the rest of it.", "The oldest question they ask is 'are we nearly there'. This year I had to say yes. I had to sit down afterwards.", "If you are going down, bring something back for the nature table. Something <i>small</i>. I shall not say why."], ["Eyes on your own slate, please.", "What do we say to visitors?"], ["claps chalk off her hands, and sparkles.", "marks something, and smiles at it."]),
  smith: folk("smith", "Juno Hammerlock", "Overalls, goggles, and forearms with their own weather.", STILL,
    ["Horseshoes? Never seen a horse. I can do you a very good goat-shoe.", "Everything aboard has been mended. Some of it's been mended so often it's only mends.", "Iron from home. When it's gone it's gone. So bring us a hill with some in.", "Hold that. No, the cold end."], ["Hot! Behind you! Hot!"], ["hits something twice, and looks at it, and hits it again.", "wipes her face with the wrong glove."]),
  storekeeper: folk("storekeeper", "Mr. Pocket", "Red braces, green suit, a moustache like a hearth brush, and a pencil behind each ear.", STILL,
    ["The Shop. There's only the one, but I like to think I'd win.", "I don't take money. Tell me something I don't know, and we'll call it square.", "String? What thickness? What length? What <i>for</i>? ...I'll fetch you the string.", "Something came up from the last landing in a jar. I've put it on the high shelf. It keeps coming down."], ["Shut the door, there's a good soul. Goats."], ["counts buttons.", "moves one tin a very small distance."]),
  doctor: folk("doctor", "Dr. Inkwell", "A squid in a white coat, taking your pulse, your temperature and your hat at the same time.", STILL,
    ["Say what is wrong before you say what you think it is.", "It is bees. It is nearly always bees.", "I've delivered nineteen on this ship. The next one's to be the first on the ground. I've told the baker to hurry the ship up.", "Rest, water, and stop doing that."], [], ["warms a stethoscope, thoughtfully, in several places.", "rolls four bandages at once."]),
  miller: folk("miller", "Old Grist", "White curls, or white with flour. Nobody remembers which it was first.", STILL,
    ["Mind your head. No, lower. There. You've done it, haven't you.", "Same water goes round and round. Same with most of us.", "There's a pike in that pond older than I am. We've an understanding. I don't fish, and he doesn't sing."], ["Mind your head!"], ["leans on the hopper, and dozes, and doesn't fall.", "tastes the flour."]),
  shepherd: folk("shepherd", "Bryony Fell", "A poncho, a plait and a long stick, and the look of somebody counting.", STROLLS,
    ["Shepherd, on the books. There was one line on the form. They're goats.", "That's Millicent. Don't look at her. She'll think you've got something.", "Eleven went into the wood, once. Twelve came out. I've never brought it up at a meeting.", "I'd like to see them on a hill that doesn't have a ceiling."], ["Millicent. Millicent! <i>Millicent.</i>"], ["counts, stops, and counts again.", "whistles. Something bleats."]),
  beekeeper: folk("beekeeper", "Augustin Meadows", "Straw hat, white coat, no gloves. He says they can tell.", STROLLS,
    ["Tell them your name. You ought to, when you're new. They like to know who's in.", "When the first captain died my father went and told the bees. When we saw the Reach, I did.", "Never run. They'll only think you know something.", "Honey's on the shelf. Take some down with you. Leave a spoonful on the ground for whoever's bees they are."], [], ["murmurs something to a hive.", "stands very still, being walked on."]),
  sexton: folk("sexton", "Ambrose Barrow", "Black coat, white beard to the third button, and clean hands for a man with that job.", STROLLS,
    ["Forty-one up here. I knew all but six. Those I've had to make friends with since.", "We don't plant stones, we plant seeds, with a stone so you know where to water.", "First captain, there. Ran aground on the pond. She'd want you told that before the rest.", "They all said the same thing at the end, near enough. <i>Is it far?</i> No, I'd say. Not far."], [], ["pulls one weed.", "rests both hands on the spade, and his chin on both hands."]),
  fiddler: folk("fiddler", "Tock", "Orange scales, a plaid kilt, a scarf, and a tune he can't get rid of.", STILL,
    ["Band practice. It's me. The others are on a landing party, or avoiding me.", "Know this one? It's called <i>The Long Way Round</i>. It's forty verses. There's one a year.", "I'm stuck on the forty-first. It wants to be in another key. I think it wants to be outside."], ["Hm hm hmm, hm hm - no.", "One, two, one two three -"], ["tunes a string, and then tunes it back.", "taps one claw."]),
  weaver: folk("weaver", "Marigold Tuft", "Red hair up in a knot, pegs in her mouth, and somebody's vest over one shoulder.", STILL,
    ["Five of them, and not a matching sock between the lot. Pass me that peg.", "It dries in an hour. There's no weather. My gran said washing never smelt right without weather.", "If you see a small one with plaits, she's meant to be in school. If you see a small one with a scarf, he's meant to be with her.", "You'll want a warmer coat than that. It's <i>outside</i>, down there. I've read about it."], ["Who's had my pegs?"], ["shakes out a sheet with a crack like a whip.", "holds up a sock, and sighs."]),
  warden: folk("warden", "Warden Hush", "Blue scales, two coats and a very soft tread. She keeps the sleepers.", STILL,
    ["Quietly, if you would. They can't hear. I can.", "I read to them. We're on our ninth time through the seed catalogue. I do the voices.", "Two hundred, and not one lost. I should like to be out of a job.", "When you've a roof ready, come and tell me. I know who ought to see it first."], [], ["wipes frost from a window, and says good morning to it.", "checks a dial, and then checks it again."]),
  pigtails: folk("child_a", "Posy Tuft", "Eleven, she says. Plaits, overalls, one pocket full of string and the other one moving.", { ...STROLLS, turnsPerMove: 14 },
    ["Are you from OUTSIDE?", "I've been all the way round Ring Street without touching the lines. The seeds are allowed.", "There's a fox in the wood. It isn't lost. I asked.", "When we land I'm going to dig a hole and there won't be a ship under it."], ["Can't catch me!"], ["hops.", "looks into her own pocket, and tells it to shush."]),
  scarf: folk("child_b", "Wick Tuft", "Seven and a half. The half is important. He has somebody's scarf on, twice round.", { ...STROLLS, turnsPerMove: 14 },
    ["I drew on the sky. It's the square cow. It's not a cow, it's US.", "Miss Lumen says the sun down there <i>moves</i>. I don't think that's safe.", "I'm not scared of the wood. I'm just not in it at the moment.", "Is it true there's no edge?"], ["Wait for ME!"], ["trips over a scarf.", "waves at everybody, one at a time."]),
};
