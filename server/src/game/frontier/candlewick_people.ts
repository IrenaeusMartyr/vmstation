// The people of Candlewick (a departure, docs/2026-12-21-frontier.md). They keep the port's shops, its doors and its
// lamp, they don't wander off, and they don't get hurt: nobody raises a hand in Candlewick. Each talks to whoever
// stops to talk to them, and now and then to the room. The fence in Snuff Alley buys what the assay office won't.
import { escapeHtml as e } from "../../engine/atom";
import { Intent } from "../../engine/mob";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SimpleAnimal } from "../mobs/simple";
import { FOLK_ICONS, payCash } from "./candlewick_parts";

export const FOLK = "/mob/living/simple_animal/port_folk";
defineType(FOLK, "/mob/living/simple_animal", {
  name: "port hand",
  desc: "Somebody who lives here.",
  icon: FOLK_ICONS,
  iconState: "docker",
  iconLiving: "docker",
  iconDead: "docker",
  gender: "plural",
  maxHealth: 200,
  health: 200,
  wander: 0,
  // Nothing knocks them down, pushes them about or hurts them
  statusFlags: 16,
  moveResist: 1e9,
  density: true,
  healable: 0,
  responseHelp: "greets",
  responseDisarm: "reaches for",
  responseHarm: "raises a hand to",
  speakChance: 1,
  turnsPerMove: 50,
  minbodytemp: 0,
  maxbodytemp: 5000,
  atmosRequirements: { min_oxy: 0, max_oxy: 0, min_tox: 0, max_tox: 0, min_co2: 0, max_co2: 0, min_n2: 0, max_n2: 0 },
  faction: ["neutral", "candlewick"],
});
/** What each says to whoever stops: in this order, round and round */
const LINES = new Map<string, string[]>();

export class PortFolk extends SimpleAnimal {
  override type = FOLK;
  private said = 0;
  private rested = 0;
  protected lines() {
    return LINES.get(this.type) ?? ["Mind how you go."];
  }
  override attackHand(user: Mob): boolean {
    this.faceAtom(user);
    if (user.intent !== Intent.Help) {
      if (world.time >= this.rested) {
        this.rested = world.time + 20;
        user.visibleMessage(`<span class='warning'>${e(user.name)} raises a hand to ${e(this.name)}. All round, people stop talking.</span>`, `<span class='warning'>You raise a hand to ${e(this.name)}, and think again: a dozen people are looking at you, and all of them know which ship is yours.</span>`);
      }
      return true;
    }
    if (world.time < this.rested) return true;
    this.rested = world.time + 15;
    const L = this.lines();
    this.say(L[this.said++ % L.length]);
    return true;
  }
}
registerType(FOLK, PortFolk);

const folk = (id: string, name: string, desc: string, lines: string[], aloud: string[] = [], does: string[] = []) => {
  const path = `${FOLK}/${id}`;
  defineType(path, FOLK, { name, desc, iconState: id, iconLiving: id, iconDead: id, speak: aloud, emoteSee: does });
  LINES.set(path, lines);
  return path;
};
export const PEOPLE = {
  harbourmaster: folk("harbourmaster", "Harbourmaster Tansy Quill", "Grey bun, blue coat, and a pencil that has settled more arguments than most guns.",
    ["Welcome to Candlewick. The rules are on the wall. All nine. I do ask.", "Four great bays and four berths. If yours is the ship across two of them, I would like a word.", "The Company, the Empire, the Colonies and the filing cabinet people all drink in the same tavern. Do you know what that took? Twenty years and a very long bar.", "We take no side. It isn't virtue. It's that everybody has to buy their air somewhere.", "If you find a place out there that nobody has written down, write it down. That's how there came to be a port."],
    ["Bay Two, you are leaking on my floor.", "No, you may not plant it here."], ["turns a page of the manifest.", "sharpens a pencil."]),
  clerk: folk("clerk", "Clerk Ambrose Tuppeny", "Ink to the elbows. Has read every manifest that ever came through, and believed about half.",
    ["Name of ship? Name of master? Name of cargo? Real ones, if you have them.", "Post is in the pigeonholes. If it's gone brown, I am sorry for your loss, whatever it was.", "I'm not saying she smuggles. I'm saying nobody needs that many turnips."], [], ["stamps something.", "blots a line."]),
  customs: folk("customs", "Gate Warden Sskel", "A lizard with a cap, a stamp and no curiosity whatever.",
    ["Anything to declare? Good. Through you go.", "Weapons go in the holster, tempers go in the hold.", "Straight on for the market. Follow the light. Everybody does."], ["Next!", "Straight on for the market."], ["stamps the air, from habit."]),
  warden: folk("docker2", "Gate Warden Orrow", "Orange helmet, orange vest, orange scales. Hard to miss, which is the job.",
    ["East Gate. Gardens on your left, market in front, and please don't pat the crane.", "You came in a bit fast. You always do, all of you.", "Lost something? Lost Property, north-west corner. Lost someone? Try the tavern first."], [], ["waves somebody through."]),
  barkeep: folk("barkeep", "Hob Marrable", "The moustache arrives first. He has kept the bar of the Last Inch for as long as there has been an inch.",
    ["What'll it be? The tap on the left is beer. The one on the right is an opinion.", "Company to the left, Empire to the right, Colonies by the fire, and the red gentlemen wherever they can see the door. After ten nobody remembers.", "It's called the Last Inch because that's when you stop pouring, or when you stop. My mother never said which.", "There's a world out there with rain on it, they tell me. I'd like to hear that on a roof.", "The candles? One for every ship that's overdue. You don't blow them out. You let them come in."],
    ["Who had the stew?", "Mind the step. There's no step. Mind it anyway."], ["wipes a glass.", "tops up a lamp."]),
  cook: folk("cook", "Ink", "A squid in a tall hat, with a ladle in more hands than seems likely.",
    ["Two vats. One is hot, one is hotter. Choose.", "The broth is forty years old. I am thirty-one. Think about that.", "You are thin. Sit."], ["Order up!"], ["tastes something, and nods.", "shakes a colander."]),
  outfitter: folk("outfitter", "Madame Isolde Farthing", "Pins in the sleeve, a tape round the neck, and an eye that has already measured you.",
    ["Don't tell me your size. I can see it. I'm sorry.", "That coat has been shot. I can't mend the shooting but I can mend the coat.", "Suits for outside are on the end wall. I test each one myself. In the gallery lock. For a full hour. I bring a book.", "Nobody ever regretted a good pair of boots."], [], ["pins something.", "tuts at a seam."]),
  chandler: folk("chandler", "Vesk the Chandler", "Blue scales, brass buckles, and a pencil behind an earhole.",
    ["Metal, glass, plasma, rope. If it isn't here you don't need it, and if you do need it I am so sorry.", "Ships don't break, they run out. Tell me what of.", "Fuel's by the sheet or by the tank. Don't smoke while you decide."], [], ["counts washers.", "coils a line."]),
  gunsmith: folk("gunsmith", "Merrin Fairweather", "Goggles up, sleeves up, and a burn scar in the exact shape of a lesson.",
    ["Unloaded indoors. That's the rule, that's the sign, and that's my shop.", "I sell to all four of you. I sleep fine. I sell them all the same gun.", "A shotgun's for a corridor and a rifle's for a field. If you don't know which you're going to, buy the vest."], [], ["sights down an empty barrel.", "oils a hinge."]),
  assayer: folk("assayer", "Dr. Pelagie Umbra", "A squid in a checked suit, with lenses thick enough to see the past in.",
    ["Ore on the pan, please. The scales do not lie, and I do not improve on them.", "Plasma, gold, silver, titanium. Diamonds I will hold up to the light and sigh at.", "Where did you... no. No, I don't ask. I do wonder.", "The best I ever weighed came from Old Number One. The next shift didn't come up. We closed it."], [], ["taps a pan, and waits.", "polishes a lens."]),
  doctor: folk("doctor", "Dr. Ilmarien Sorrel", "They glow, faintly, more on the good days.",
    ["Sit. Any flag, any species. You bleed on the floor all the same.", "The beds are free. So am I, more or less. Try not to be interesting.", "There's a cabinet on the wall for what you're too embarrassed to ask about.", "Four crews in here last week, in four beds, and by the end of it they were cheating each other at cards. That's medicine."], [], ["checks a chart.", "brightens a little."]),
  verger: folk("verger", "Verger Osric", "Brown robe, big hands. He carried stone before he carried candles.",
    ["No god in particular. Whichever one you brought is welcome to sit.", "That flame was lit off the lamp, and the lamp's been lit off it, twice. So who's to say which is the spare?", "You can light one. You don't have to say who it's for.", "The names are on the wall in the far corner of the Round. We leave room. We always have to."], [], ["trims a wick.", "straightens a pew."]),
  bunkkeeper: folk("bunkkeeper", "Mother Hessian", "Red hair, blue shirt, and linen folded so sharp it could shave you.",
    ["New in? Bunk's free the first night, and nobody's ever found out what the second costs.", "Out of the door and turn whichever way smells of beer. Your ship will have somebody there.", "Boots off the blanket. I don't care what flag they're under."], [], ["folds a sheet.", "plumps a pillow."]),
  fence: folk("fence", "somebody in a long coat", "Hat down, collar up. There is a face in there, probably.",
    ["You're lost. Everybody down here is lost.", "Maybe I buy. Old things, odd things, things with somebody else's name on. Hand it over and I'll tell you a number.", "The scales out front ask no questions. I ask one: is anybody following you?", "You didn't hear it from me, but walls round here aren't all walls.", "The bonded warehouse. Bonded. That's a good word. It means nobody's counted it."], [], ["looks past you.", "turns up a collar."]),
  candlemaker: folk("spacer", "Wren, the tallow-wright's daughter", "Wax to the wrists. She has a ship's jacket, and no ship.",
    ["Dad made candles. I make candles. One of these days I'm getting on something with an engine.", "Red's for a ship overdue. White's for a ship that won't be. We sell more red. That's hope for you.", "The keeper gets the tall ones. He says they're for reading. He reads to it."], [], ["dips a rack.", "scrapes a mould."]),
  lampkeeper: folk("lampkeeper", "the Lampkeeper", "White beard, tallow-coloured robe. He has the look of somebody listening to a thing just out of your hearing.",
    ["It was burning when they found it. Did you know? They dug towards the light.", "I don't keep it lit. Nobody does. I keep it company.", "It's the same light as the big one out there. I've held my hand up to both. Same warmth.", "Every world in the Reach can see it. Think how many are looking up at us, this minute, thinking: somebody's in.", "It flickered once. The day the Lantern did. I would rather it hadn't."],
    [], ["wipes the glass with a sleeve.", "murmurs something to the lamp."]),
  charts: folk("charts", "Dead-Reckoning Dan", "One monocle, one coat with forty pockets, a map in each.",
    ["Every one of them was right once. That's more than most of us.", "Lost ships, lost worlds, lost money. I've a chart for it.", "Bring me somewhere new and I'll draw it. I'll even spell your name right."], ["Charts! Get lost properly!"], ["unrolls something, and rolls it up again."]),
  docker: folk("docker", "Big Tolliver", "Yellow helmet. The crate under one arm says TWO PERSON LIFT.",
    ["Mind the hook.", "If it's ticking, tell me before. Not during.", "I've loaded for all four flags. The crates all weigh the same."], [], ["shifts a crate.", "spits on both palms."]),
  stevedore: folk("stevedore", "Pinch", "Pink crest, red braces, and forearms like mooring line.",
    ["You break it, you bought it. You buy it, I still have to carry it.", "There's a way into that warehouse that isn't the door. I'm not telling you. I'm just proud of it."], [], ["cracks some knuckles."]),
  gardener: folk("gardener", "Old Lichen", "More hat than person, and more plant than either.",
    ["Quiet. The beans are listening.", "All of this from one apple somebody was too sad to eat. Seventy years ago. That's her, at the end.", "You may pick what's ripe. You may not pick what's nearly."], [], ["mists a leaf.", "hums to a tomato."]),
  engineer: folk("engineer", "Chief Dorothea Volt", "White helmet, clean boots, dirty everything else.",
    ["You're not supposed to be in here. Since you are, hold this.", "Isotope cells for the hum, and that big one for everything. Nobody's quite sure what's in that big one. It was here."], [], ["listens to a gauge."]),
  airman: folk("airman", "Whistling Jack", "He glows yellow, and smells of nothing at all, which in an air plant is a professional courtesy.",
    ["Breathe in. That's me. Breathe out. That's also me, in about ten minutes.", "It all goes out of the back, the bad air. There's a little cloud. I'm fond of it."], [], ["whistles two notes, and a valve answers."]),
  oldminer: folk("oldminer", "Granddad Cobb", "The last of the last shift. He came up early that day, with a cough.",
    ["Don't go down past the props, I tell them. They go down past the props.", "We heard it before we saw it. Singing, like. Like a finger round a glass.", "They broke through to it, and it was light down there. Light! At the bottom of a hole. And I was up here with a cough."], [], ["looks at the shaft.", "coughs."]),
  drifter: folk("drifter", "a sleeping drifter", "Hat over the eyes, boots on a second chair. There is a glass, and it is empty, and it is somehow your round.",
    ["Mm? No. Next week.", "Was a captain, me. Lost her at cards. Won her back. Lost her to a rock.", "The Cinder. They say there's a flower down there. In the glass. Whole. Buy a man a drink and he'll say it again."], [], ["snores.", "turns over a card, asleep."]),
};

/** What the fence gives for things: the first line that fits */
const BUYS: [string, number][] = [
  ["/obj/item/coin/gold", 90],
  ["/obj/item/coin", 25],
  ["/obj/item/card/id", 60],
  ["/obj/item/claim_flag", 75],
  ["/obj/item/gun", 220],
  ["/obj/item/stamp", 80],
  ["/obj/item/melee", 90],
  ["/obj/item/toy/plush", 30],
  ["/obj/item/organ", 55],
  ["/obj/item/documents", 400],
  ["/obj/item/clothing/accessory/medal", 150],
  ["/obj/item/instrument", 45],
  ["/obj/item/clothing/glasses", 35],
  ["/obj/item/storage/book/bible", 20],
];
class Fence extends PortFolk {
  override type = PEOPLE.fence;
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (user.intent !== Intent.Help) return super.attackBy(I, user, params);
    this.faceAtom(user);
    const price = BUYS.find(([p]) => I.isType(p))?.[1];
    if (!price) {
      this.say("Not my line. Try the scales out front, or a bin.");
      return true;
    }
    if (I.contents.length || !user.transferItemTo(I, this)) {
      this.say("Empty it first.");
      return true;
    }
    I.qdel();
    this.say(`${price}. Don't count it here.`);
    payCash(user, price);
    return true;
  }
}
registerType(PEOPLE.fence, Fence);
