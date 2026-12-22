// SV Compound Interest, the Syndicate's corporate raider (a departure, docs/2026-12-21-frontier.md), drawn in layers
// (overmap/drafting.ts). From outside she is matt black and has no lights: a prow between two tusks, gun rooms on her
// shoulders and a barbed tail of ten thrusters. Inside she is an office. Whoever docks at her starboard lock is let
// into a lobby with the company's mark in the floor, sofas, and a hatch where an intern takes their name; the door
// marked JANITORIAL beside the sofas is a gun room. Behind the lobby the interns have their pit, and behind that a
// carpeted hall runs the length of the ship: the bridge at its head, with the Managing Director's corner office to
// port and the boardroom to starboard; the analysts' lab and the clinic; the hold, as wide as her port side; then the
// signals room, the bunks and the break room to port, and to starboard Repossessions, with its armoury, its three
// boarding pods, and an interview room between two cells. The plant is at the stern, between the engine pods.
// One reactor feeds a trunk up the hall and a breaker in every department; one pair of tanks feeds a vent in every
// room, and a waste main beside it goes out through the stern.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { MapJson } from "../../../engine/world";
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import type { Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { defineType } from "../../../engine/typetree";
import { Structure } from "../../objects/structures";
import { Sign } from "../../objects/signs";
import { pick } from "../../util";
import { HELM } from "../../overmap/helm";
import { FUEL_PORT } from "../../overmap/engines";
import { PORT, SHIP_TEMPLATES } from "../../overmap/ships";
import { Draft, at, bulb, light, many, mount, named, o, paper, type Mark, type Mount, type Obj } from "../../overmap/drafting";
import { shipAccess } from "../access";
import * as FR from "../parts";

export const COMPOUND = "compound_interest";
const NAME = "SV Compound Interest";
const A = shipAccess("syndicate");

// ================= her decks =================
const AREA = "/area/shuttle/compound_interest";
defineType(AREA, "/area/shuttle", { name: NAME, blobAllowed: false, ambientsounds: ["sound/ambience/ambitech.ogg", "sound/ambience/ambidanger.ogg", "sound/ambience/ambigen10.ogg", "sound/ambience/ambitech2.ogg"] });
const DECK = (id: string, name: string) => {
  defineType(`${AREA}/${id}`, AREA, { name: `${NAME}: ${name}` });
  return `${AREA}/${id}`;
};
const K = {
  bridge: DECK("bridge", "Operations"),
  exec: DECK("executive", "Executive Floor"),
  lab: DECK("lab", "Market Analysis"),
  clinic: DECK("clinic", "Occupational Health"),
  guns: DECK("negotiations", "Negotiations"),
  hold: DECK("hold", "Receivables"),
  office: DECK("office", "Front Office"),
  signals: DECK("signals", "Listening"),
  quarters: DECK("quarters", "Staff Amenities"),
  repo: DECK("repossessions", "Repossessions"),
  plant: DECK("plant", "Plant"),
};

// ================= what only she carries: tools/scripts/art/make_frontier_syndicate_icons.py =================
export const SYNDICATE_ICONS = "icons/vm/space/fr_syndicate";
const FIT = "/obj/structure/compound";
const fitting = (id: string, name: string, desc: string, more: Record<string, unknown> = {}) => {
  defineType(`${FIT}/${id}`, FIT, { name, desc, iconState: id, ...more });
  return `${FIT}/${id}`;
};
defineType(FIT, "/obj/structure", { name: "office fitting", desc: "It is on the asset register.", icon: SYNDICATE_ICONS, anchored: true, density: true, maxIntegrity: 100 });

const SCULPTURE = fitting("sculpture", "Upward (No. 3)", "Three red blades going up out of a black block. The plaque says it stands for growth. Its edges are sharp enough to shave with, and the block unscrews.");
const PARTITION = fitting("partition", "cubicle partition", "Grey cloth over board, shoulder high. It stops you seeing the person beside you and lets you hear everything they do.", { density: false, layer: 3.2 });
const PROJECTION = fitting("projection", "valuation", "A world in light over the table, already sliced. The slices don't add up to a whole one. They add up to rather more.", { density: false, layer: 4.2, lightRange: 2, lightPower: 0.7, lightColor: "#ff8a80" });
const CORES = fitting("core_rack", "core rack", "Drill cores out of five worlds, each with a price tied to it. The prices have been crossed out and written in again, higher, several times.");
const EXHIBIT = fitting("exhibit_case", "the first contract", "Under glass on a brass stand: the contract the company was founded on. Every line of it is blacked out except the signature, and the signature is a stamp.");

const TANK = fitting("fish_tank", "fish tank", "One fish, about the size of a hand, and nearly all of that is jaw. The brass plate says SHAREHOLDERS, in the plural. There used to be others.", { lightRange: 2, lightPower: 0.6, lightColor: "#6fd0e8" });
/** /obj/structure/compound/fish_tank: it looks back */
class FishTank extends Structure {
  override type = TANK;
  private still = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.still) return true;
    this.still = world.time + 20;
    user.toChat(pick([
      "<span class='notice'>You tap the glass. The fish turns to face your finger, and stays there.</span>",
      "<span class='notice'>The fish follows your hand from one end of the tank to the other. It is working something out.</span>",
      "<span class='notice'>The fish opens its mouth, and goes on opening it.</span>",
    ]));
    return true;
  }
}
registerType(TANK, FishTank);

const SHREDDER = fitting("shredder", "shredder", "It takes paper, folders and photographs. The clear bin underneath is full of white strips, and a few red ones.");
/** /obj/structure/compound/shredder: paper put in it is gone */
class Shredder extends Structure {
  override type = SHREDDER;
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (["/obj/item/paper", "/obj/item/folder", "/obj/item/photo", "/obj/item/newspaper"].some((t) => item.isType(t))) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} feeds ${e(item.name)} into ${e(this.name)}.</span>`, `<span class='notice'>You feed ${e(item.name)} into ${e(this.name)}. It has now never been written.</span>`);
      this.playSound("sound/machines/blender.ogg", 25, true);
      item.qdel();
      return true;
    }
    return super.attackBy(item, user, params);
  }
}
registerType(SHREDDER, Shredder);

const ESPRESSO = fitting("espresso", "executive espresso machine", "Brass and black, with two spouts and a counter that logs every cup against a name. It is the best maintained machine aboard.", { density: false, layer: 3.1 });
/** /obj/structure/compound/espresso: a cup of coffee, charged for in spirit */
class Espresso extends Structure {
  override type = ESPRESSO;
  private ready = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.ready) {
      user.toChat("<span class='warning'>It is still building up pressure.</span>");
      return true;
    }
    const T = this.getTurf();
    if (!T) return true;
    this.ready = world.time + 300;
    this.playSound("sound/machines/hiss.ogg", 25, true);
    user.putInHands(world.spawn("/obj/item/reagent_containers/food/drinks/coffee", T) as Item);
    user.toChat("<span class='notice'>The machine hisses and fills a cup. The counter goes up by one, beside your name.</span>");
    return true;
  }
}
registerType(ESPRESSO, Espresso);

const POLYGRAPH = fitting("polygraph", "polygraph", "Three pens on a moving strip, and a cuff for the arm. Somebody has written TRUE at the top of the scale, and nothing at the bottom.");
/** /obj/structure/compound/polygraph: it reads whoever touches it, and is never satisfied */
class Polygraph extends Structure {
  override type = POLYGRAPH;
  private still = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.still) return true;
    this.still = world.time + 30;
    this.playSound("sound/machines/terminal_prompt.ogg", 20, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} puts a hand on the plate of ${e(this.name)}. ${pick(["The red pen jumps.", "All three pens draw a flat line.", "The pens agree with each other, which is unusual.", "The pens write something that is nearly a word."])}</span>`);
    return true;
  }
}
registerType(POLYGRAPH, Polygraph);

// ---- on her walls ----
const wall = (id: string, name: string, desc: string, more: Record<string, unknown> = {}) => {
  defineType(`/obj/structure/sign/compound/${id}`, "/obj/structure/sign/compound", { name, desc, iconState: id, ...more });
  return `/obj/structure/sign/compound/${id}`;
};
defineType("/obj/structure/sign/compound", "/obj/structure/sign", { name: "notice", desc: "Terms and conditions apply.", icon: SYNDICATE_ICONS, buildableSign: 0 });
const PLATE = "Brass letters on black: COMPOUND INTEREST. Under them, very small: a trading style of a holding of a subsidiary. Terms and conditions apply.";
const W = {
  name0: wall("name_0", "company name", PLATE),
  name1: wall("name_1", "company name", PLATE),
  ticker: wall("ticker", "ticker", "Figures going by, for things you didn't know could be bought.", { lightRange: 1, lightPower: 0.5, lightColor: "#54e08a" }),
  org: wall("org_chart", "organisation chart", "Four faces joined with red string. Two of them have no features, and one has been crossed out. The box under it already has a new name pencilled in."),
  grow: wall("poster_growth", "motivational poster", "A mountain with a flag on it. GROWTH: the summit is only the start of the filing process."),
  team: wall("poster_team", "motivational poster", "Four people against a sunset. TEAMWORK: one of them has been cut out of the print with a very sharp knife, and the rest are smiling."),
  trust: wall("poster_silence", "motivational poster", "A calm face with a red bar over the mouth. TRUST: we would hear about it."),
  time: wall("poster_time", "motivational poster", "A clock. PUNCTUALITY: 0900 is late. 0859 is late. You are late."),
  hang: wall("poster_hang", "motivational poster", "A cat on a branch. PERSEVERANCE: hang in there. Severance is not included."),
  sign: wall("poster_sign", "motivational poster", "A contract with the middle blacked out. COMMITMENT: you already did."),
};
const CLOCK = wall("punch_clock", "punch clock", "It takes a card and gives it back with a hole in it. The hands are set nine minutes fast, by order.");
/** /obj/structure/sign/compound/punch_clock: whoever clocks in is late */
class PunchClock extends Sign {
  override type = CLOCK;
  private still = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.still) return true;
    this.still = world.time + 20;
    this.playSound("sound/machines/ping.ogg", 25, true);
    const late = Math.max(9, Math.floor(world.time / 600) + 9);
    user.toChat(`<span class='notice'>The clock bites a hole in your card.</span> <b>You are ${late} minutes late.</b> The difference has been taken off something you hadn't been told you were owed.`);
    return true;
  }
}
registerType(CLOCK, PunchClock);

const MARK = "/obj/effect/turf_decal/compound";
defineType(MARK, "/obj/effect/turf_decal", { icon: SYNDICATE_ICONS, iconState: "mark_0" });
for (let i = 0; i < 9; i++) defineType(`${MARK}/n${i}`, MARK, { iconState: `mark_${i}` });

// ================= the plan =================
const ROWS = 36;
const COLS = 45;
const PLAN = [
  "..................#GGGGGGG#..................",
  "............#....#bbbbbbbbb#....#............",
  "...........##...GbbbBBBBBbbbG...##...........",
  "...........##.#bbbbbBBBBBbbbbb#.##...........",
  "...........##GbbbbbbbbbbbbbbbbbG##...........",
  "...........##bbbbbbbbbbbbbbbbbbb##...........",
  "..........##%%%%%%%%%%1%%%%%%%%%%##..........",
  ".........#dddddddddd%hnh%tttttttttt#.........",
  ".....#...Gdddddddddd%hnhWttttttttttG...#.....",
  ".....#...Gdddddddddd2hnh3ttttttttttG...#.....",
  "....##...#dddddddddd%hnh%tttttttttt#...##....",
  "....##V#V#%%%%%%%%%%%hnh%%%%%%%%%%%##V###....",
  "....#ggggg%lllllllll%hnh%ccccccccc%ggggg#....",
  "..#.#ggggg%lllllllllWhnhWccccccccc%ggggg#.#..",
  "..#.Vggggg%lllllllll4hnh6ccccccccc%gggggV.#..",
  "..###ggggg%lllllllll%hnh%ccccccccc%ggggg###..",
  ".##%%%%N%%%%%%%%%%%%%hnh%%%%%%%%%%%%%J%%%%##.",
  "..#HHHHHHHHHHHHHHHHH%hXh%ppppppppWyyyyyyyyG..",
  "###HHHHHHHHHHHHHHHHH%hnhWppppppppYyyyyyyyy###",
  "<x{HHHHHHHHHHHHHHHHH7hnh8ppppppppWyyyyyyyy}x>",
  "###HHHHHHHHHHHHHHHHH%hnhWpppppppp9yyyyyyyy###",
  "..#HHHHHHHHHHHHHHHHH%hnh%ppppppppWyyyyyyyyG..",
  ".##%%S%%%%%%F%%%%%%%%hnh%%%%%%%%%%%%%%%%%%##.",
  "##ssssss%qqqqq%kkkkk%hnh%rrrrrr%aaa%ooooooo##",
  "#Gssssss%qqqqq%kkkkkWhnh%rrrrrrMaaa%ooooooo%#",
  "##ssssss%%%qqqFkkkkkAhnhRrrrrrr%%%%%ooooooo##",
  ".Gssssss%z5qqq%kkkkkWhnh%rrrrrrrrrrOooooooo#.",
  ".#ssssss%z%qqq%kkkkk%hnh%rrrrrrrrrr%ooooooo#.",
  ".#%%%%%%%%%%%%%%%%%%%%P%%%%%%%I%%%%%%%U%%%%#.",
  ".#GEEEEEEE%fffff%eeeeeeeeeee%iiiii%EEEEEEEG#.",
  ".#%EEEEEEE%fvvvf%eeeeuuueeee%iiiii%EEEEEEE%#.",
  ".#GEEEEEEEUfvvvfPeeeeuuueeee%CW%WC%EEEEEEEG#.",
  "..#EEEEEEE%fvvvf%eeeeuuueeee%jj%jj%EEEEEEE#..",
  "..#EEEEEEE%fffff%eeeeeeeeeee%jj%jj%EEEEEEE#..",
  "...#TTTTT###########################TTTTT#...",
  "....^^^^^.......##....#....##.......^^^^^....",
];

/** A layer built a run at a time: pipes, cables, marks */
class Lines {
  private g = Array.from({ length: ROWS }, () => new Array<string>(COLS).fill(" "));
  h(c0: number, c1: number, r: number, ch = "-"): this {
    for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) this.g[r][c] = ch;
    return this;
  }
  v(c: number, r0: number, r1: number, ch = "-"): this {
    for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) this.g[r][c] = ch;
    return this;
  }
  dot(c: number, r: number, ch: string): this {
    this.g[r][c] = ch;
    return this;
  }
  box(c0: number, r0: number, c1: number, r1: number, ch: string): this {
    for (let r = r0; r <= r1; r++) this.h(c0, c1, r, ch);
    return this;
  }
  rows(): string[] {
    return this.g.map((r) => r.join(""));
  }
}
/** A room's own rows, placed with their top left corner at a column and row of the ship */
const room = (c: number, r: number, rows: string[]) => {
  const L = new Lines();
  rows.forEach((row, i) => [...row].forEach((ch, j) => L.dot(c + j, r + i, ch)));
  return L.rows();
};
/** Fittings by row: "L12 F14" hangs an L at column 12 and an F at column 14 */
const along = (rows: Record<number, string>) => {
  const L = new Lines();
  for (const [r, list] of Object.entries(rows)) for (const it of list.trim().split(/\s+/)) L.dot(Number(it.slice(1)), Number(r), it[0]);
  return L.rows();
};

// ================= what is written aboard her =================
const start = (post: string) => o(FR.CREW_START, { post });
const P = {
  brief: paper("quarterly objectives", "<center><b>COMPOUND INTEREST</b><br><i>Quarterly Objectives: the Reach</i></center><br><b>1. Acquire.</b> A world is ours when our flag is in its markers and nobody is left standing to say otherwise. Both halves of that are paperwork.<br><b>2. Retain.</b> A marker we took on Monday and lost on Tuesday is a <i>loss</i>, and will appear beside somebody's name.<br><b>3. Diversify.</b> Ore, plasma, credits, science. If a world pays, we want it. If it doesn't, we want it before somebody finds out why.<br><b>4. Compete.</b> Nanotrasen will send a complaint. The Empire will send a drum. The colonists will send a pie. Accept the pie.<br><br><i>We are registered as a survey ship, insured as a freighter and armed as neither. Please keep the shutters down in port.</i>"),
  director: paper("note to self", "Things the crew believe:<br>- that there is a Board<br>- that it reads my reports<br>- that the bonus is real<br><br>Things I believe:<br>- the first one, on good days<br><br>I have written to them every quarter for eleven years. The replies come back in my own handwriting."),
  succession: paper("succession plan, DRAFT", "In the event of the Managing Director's death, the Deputy Director will assume the corner office <b>immediately</b>.<br><br>In the event of the Managing Director's death <i>under suspicious circumstances</i>, likewise, but the Deputy will wait until lunch.<br><br><i>D: you left this on the printer. Again. &mdash; M.D.</i>"),
  minutes: paper("minutes of the last meeting", "<b>Present:</b> the Managing Director, the Deputy Director, the Plant Manager, the Accounts Officer.<br><b>Apologies:</b> the previous Accounts Officer.<br><br><b>1.</b> The desert world was valued. The Analysts said it was priceless. They were asked to try again.<br><b>2.</b> The Plant Manager asked for more power. The Plant Manager was told there is one reactor. The Plant Manager said that was the point being made.<br><b>3.</b> It was agreed to stop calling it 'piracy'. Proposals were invited. <i>'Accelerated acquisition'</i> was carried, four to nil.<br><b>4. Any other business:</b> somebody is feeding the fish."),
  agenda: paper("agenda", "1. Apologies<br>2. No apologies<br>3. Which world next<br>4. Whose fault the last one was<br>5. Biscuits"),
  guns: paper("negotiating positions", "<center><b>FOR THE CHIEF NEGOTIATOR'S STAFF</b></center><br><b>Opening offer.</b> The projector, <i>Good Faith</i>. It costs nothing but power, and strips a shield like varnish.<br><b>Counter-offer.</b> The two cannons, <i>First Notice</i> and <i>Final Notice</i>. Slugs for the hull. Ion shells if we want the ship afterwards. Breachers if we don't.<br><b>Settlement.</b> The missile racks. They do not miss, they are merely late.<br><br>One shell to a breech. Shut it. Stand clear of the red marks. The tactical station on the bridge does the rest.<br><br><i>If a visitor asks what the noise was, it was the photocopier.</i>"),
  janitor: paper("if a visitor opens this door", "1. Say 'wet floor'.<br>2. Smile.<br>3. Shut the door.<br>4. Tell Repossessions there is a visitor."),
  lab: paper("market report", "<b>Subject:</b> what is out there, and what it would fetch.<br><br>Take a <b>field scanner</b>. Walk until it ticks. Point it at whatever is making it tick. Everything logged is influence, and influence is how the Reach decides whose name goes on a world.<br><br><b>Buy:</b> anything that glows, hums, or has been buried on purpose.<br><b>Hold:</b> anything alive.<br><b>Sell:</b> the last analyst's notes. They are upsetting and there is a market.<br><br>Core five came out of the ground warm and has stayed warm. It is not in the price."),
  clinic: paper("sick leave policy", "Employees may be ill between 1200 and 1230.<br><br>Injuries sustained <i>while acquiring</i> are treated free of charge.<br>Injuries sustained <i>while being acquired from</i> are treated at cost.<br>Interns are treated last, and with what is left.<br><br>Organs removed in the course of treatment remain the property of the company. They were always the property of the company. Please see your contract."),
  consent: paper("consent form", "I, ______________, agree.<br><br><i>Sign above. There is nothing on the back.</i>"),
  manifest: paper("receivables ledger", "<b>ON HAND</b><br>Claim flags, ours: 8, in two crates.<br>Claim flags, theirs: 2. They fell off a planet.<br>Building stores: enough for one outpost, two if nobody wants a roof.<br>Shells: see Negotiations. Spares by the pad.<br>Plasma: 60 sheets, and four canisters aft.<br><br><b>THE PAD.</b> Orders come down on it. What you want sold goes on it. Do not stand on it. The last hand to stand on it fetched eleven credits.<br><br><i>&mdash; the Accounts Officer. If it isn't written here, it isn't missing.</i>"),
  intern1: paper("welcome pack", "<center><b>WELCOME, INTERN!</b></center><br>You have been selected for an <b>unpaid</b> position at a fast-moving company. Your duties may include:<br>- filing<br>- coffee<br>- carrying a flag across an alien world under fire<br>- more filing<br><br><b>Perks:</b> exposure. (See also: vacuum.)<br><b>Hours:</b> yes.<br><b>Exit interviews</b> are held aft, next to Repossessions. Bring nothing."),
  intern2: paper("list, folded small", "DAYS SINCE I SIGNED UP: 412<br>Length of internship: 12 weeks<br>Weeks they say I have done: 3<br><br>Things I have carried:<br>- coffee, 2,190 cups<br>- a missile<br>- somebody's leg (returned)<br><br>If I plant a flag on a world, does the world belong to me? Asked Legal. Legal laughed. <b>Legal wrote it down.</b>"),
  intern3: paper("cubicle notice", "Would whoever keeps taking the stapler please note that it is bolted to a tracking device.<br><br>Would whoever <i>removed the tracking device</i> please apply to Listening, who are impressed."),
  script: paper("front desk script", "'Good day, and welcome to Compound Interest. Have you an appointment?'<br><br><b>If yes:</b> 'How lovely. Do take a seat.'<br><b>If no:</b> 'How lovely. Do take a seat.'<br><b>If armed:</b> 'How lovely.' Press the button. Get under the desk.<br><b>If Nanotrasen:</b> 'Survey ship. We survey.' Repeat until they go away.<br><b>If they ask about the door marked Janitorial:</b> it is Janitorial."),
  brochure: paper("brochure: a future with us", "<center><b>COMPOUND INTEREST</b><br><i>Your world. Our terms.</i></center><br>Is your settlement struggling with weather, wildlife, or independence?<br><br>Our friendly Repossession Agents will visit your home, assess its value, and <b>take the worry away.</b><br><br>'I had a farm. Now I have <i>peace of mind</i>.' &mdash; a satisfied client, by order<br><br><small>Peace of mind may go down as well as up. Your home is at risk if you live in it.</small>"),
  signals: paper("listening log", "<b>0610</b> The colonists sing on the open band while they work. All of them. In parts. We have eleven hours of it. Somebody in this room has been humming.<br><b>0725</b> The Empire's drum. Three beats and a rest. Two hours later one of their ships was somewhere else. Nobody has found the pattern.<br><b>0850</b> Nanotrasen asked Candlewick for the price of a survey marker. They are not for sale. Nanotrasen asked again, more slowly.<br><b>0855</b> A voice on our own channel, reading out our own log, one minute ahead of me writing it.<br><b>0856</b> A voice on our own channel, reading out"),
  bunks: paper("bunk bookings", "Bunks are allotted by the <b>half hour</b>. Please strip the bed for the next colleague.<br><br>0000 Plant (1), Plant (2), Repossessions<br>0030 Interns, any three<br>0100 Interns, the other three<br>0130 Physicians<br>0200 <i>somebody has written 'HUSH' here and booked it until the end of time</i>"),
  kitchen: paper("note on the fridge", "The yoghurt marked M.D. belongs to the M.D.<br><br>So does the shelf. So does the fridge. So, on reflection, do you.<br><br><b>Whoever ate it:</b> we know. We are not angry. Please come to the interview room at your convenience, which is now."),
  repo: paper("repossession, step by step", "<b>1. Knock.</b> The pods do this for you. Four to a pod, straps on, mind the ring.<br><b>2. Introduce yourself.</b> 'Good afternoon, we are here about the ship.'<br><b>3. Inventory.</b> Anything not bolted down is ours. Anything bolted down is ours and wants a wrench.<br><b>4. Be courteous.</b> A client in cuffs is still a client. Interview, then cell, then invoice.<br><b>5. Leave a card.</b><br><br><i>On a world: marker first, flag second, photographs third. Then dig in. They will be back, and they will be cross.</i>"),
  interview: paper("interview questions", "1. Tell us about yourself.<br>2. Tell us about your ship's shield frequencies.<br>3. Where do you see yourself in five years?<br>4. Where do you see yourself in five <i>minutes</i>?<br>5. What would you say is your greatest weakness? <i>(Write this one down.)</i>"),
  scratched: paper("page under the mattress", "They were very polite. They gave me a biscuit and a feedback form.<br><br>I put 'could be improved'. They came back an hour later and asked <i>how</i>. They had a pen. They really wanted to know.<br><br>There is a door off their lobby that says Janitorial. In nine days I have not seen anyone aboard hold a mop."),
  plant: paper("plant manager's notes", "<b>The reactor</b> makes a fixed amount. The lights and air take theirs first. What's left you share out at the engineering station: engines, shields, guns, sensors. You can't have all four. The bridge will ask for all four.<br><br><b>When it goes quiet</b>, something is broken. Walk aft to forward: reactor here, shield generator through the port door, dish works in Listening, guns on the shoulders, pods to starboard.<br><br><b>Thrusters:</b> ten, five a side, a fuel port in each pod and two canisters to each. Wrench the canister down or it feeds nothing.<br><br><b>Air:</b> two tanks, port side, into the blue main. The red main goes out of the stern. If it's coming <i>in</i> at the stern, run."),
  shield: paper("safety notice", "Days since the shield generator last arced: <s>14</s> <s>3</s> <s>0</s> <b>N/A</b><br><br><i>The board has been retired, as the number was affecting morale.</i>"),
};

export function compoundInterest(): MapJson {
  const D = Draft.ship(NAME, PLAN);
  const HULL = "/turf/closed/wall/mineral/plastitanium";
  const BULKHEAD = "/turf/closed/wall/mineral/plastitanium/nodiagonal";
  const BLACK = "/turf/open/floor/mineral/plastitanium";
  const RED = "/turf/open/floor/mineral/plastitanium/red";
  const DARK = "/turf/open/floor/plasteel/dark";
  const WHITE = "/turf/open/floor/plasteel/white";
  const PLATING = "/turf/open/floor/plating";
  const CARPET = "/turf/open/floor/carpet/black";
  const WOOD = "/turf/open/floor/wood";
  const LOCK = "/obj/machinery/door/airlock";
  const floor = (turf: string, area: string, ...objs: Mark[]): Mark => ({ turf, area, objs: objs.flat() as never });
  const door = (turf: string, area: string, kind: string, name: string, access: number[] = [A.crew], more: Record<string, unknown> = {}) =>
    floor(turf, area, o(`${LOCK}/${kind}`, access.length ? { name, reqAccess: access, ...more } : { name, ...more }), "/obj/machinery/door/firedoor");
  const shutter = (id: string, kind: string, name: string) => o(`/obj/machinery/door/poddoor/shutters${kind}`, { id, name });
  const PORTS = "compound_ports";
  const GUNPORTS = "compound_guns";
  const lock = (name: string, dir: number, access: number[]) => floor(PLATING, AREA, o(`${LOCK}/external`, { name, reqAccess: access }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir }));

  // The rooms' floors carry their department; walls and windows belong to the ship at large
  D.lay({
    "#": { turf: HULL, area: AREA },
    "%": { turf: BULKHEAD, area: AREA },
    G: floor(PLATING, AREA, "/obj/effect/spawner/structure/window/plastitanium", shutter(PORTS, "/preopen", "port shutter")),
    V: floor(PLATING, AREA, "/obj/effect/spawner/structure/window/plastitanium", shutter(GUNPORTS, "", "plain black panel")),
    W: floor(PLATING, AREA, "/obj/effect/spawner/structure/window/reinforced"),
    b: floor(BLACK, K.bridge),
    B: floor(RED, K.bridge),
    d: floor(CARPET, K.exec),
    t: floor(WOOD, K.exec),
    h: floor(DARK, AREA),
    n: floor(RED, AREA),
    X: floor(RED, AREA, o("/obj/docking_port/mobile", { ...PORT, id: COMPOUND, name: NAME, callTime: 250, ignitionTime: 100 })),
    l: floor(WHITE, K.lab),
    c: floor(WHITE, K.clinic),
    g: floor(BLACK, K.guns),
    H: floor(DARK, K.hold),
    p: floor("/turf/open/floor/plasteel/grimy", K.office),
    y: floor("/turf/open/floor/plasteel/showroomfloor", K.office),
    s: floor(DARK, K.signals),
    q: floor("/turf/open/floor/plasteel/grimy", K.quarters),
    z: floor("/turf/open/floor/plasteel/freezer", K.quarters),
    k: floor("/turf/open/floor/plasteel/cafeteria", K.quarters),
    r: floor(BLACK, K.repo),
    a: floor(RED, K.repo),
    o: floor(PLATING, K.repo),
    i: floor(WHITE, K.repo),
    j: floor(PLATING, K.repo),
    e: floor(DARK, K.plant),
    f: floor(PLATING, K.plant),
    u: floor("/turf/open/floor/circuit/red", K.plant),
    v: floor("/turf/open/floor/circuit", K.plant),
    E: floor(PLATING, K.plant),
    T: floor(PLATING, K.plant, "/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })),
    "^": floor("/turf/open/floor/plating/airless", AREA, "/obj/structure/shuttle/engine/propulsion/burst"),
    1: door(RED, K.bridge, "command/glass", "Operations", [A.command]),
    2: door(CARPET, K.exec, "command", "Managing Director", [A.command]),
    3: door(WOOD, K.exec, "command/glass", "Boardroom", [A.command]),
    4: door(WHITE, K.lab, "research/glass", "Market Analysis"),
    6: door(WHITE, K.clinic, "medical/glass", "Occupational Health"),
    7: door(DARK, K.hold, "mining/glass", "Receivables"),
    8: door(DARK, K.office, "glass", "Staff Only"),
    9: door(DARK, K.office, "public/glass", "Staff Only"),
    A: door(DARK, K.quarters, "glass", "Break Room"),
    F: door(DARK, K.quarters, "public", "Bunks"),
    5: floor("/turf/open/floor/plasteel/freezer", K.quarters, o(LOCK, { name: "Convenience" })),
    S: door(DARK, K.signals, "highsecurity", "Listening", [A.command]),
    N: door(BLACK, K.guns, "security", "Negotiations, Port", [A.security]),
    // From the lobby it is where the mops are
    J: door(BLACK, K.guns, "maintenance", "Janitorial", [A.security], { desc: "The sign says JANITORIAL. The door is four fingers thick." }),
    R: door(BLACK, K.repo, "security/glass", "Repossessions", [A.security]),
    M: door(RED, K.repo, "highsecurity", "Armoury", [A.security]),
    O: door(PLATING, K.repo, "security", "House Calls", [A.security]),
    I: door(WHITE, K.repo, "security", "Interview Room", [A.security]),
    C: floor(PLATING, K.repo, o("/obj/machinery/door/window/brigdoor/southleft", { name: "waiting room", reqAccess: [A.security] })),
    P: door(DARK, K.plant, "engineering/glass", "Plant", [A.engineering]),
    U: door(PLATING, K.plant, "engineering", "Engine Pod", [A.engineering]),
    // The hatch between the lobby and the desk behind it
    Y: floor(DARK, K.office, ["/obj/structure/table/reinforced", o("/obj/machinery/door/window/eastright", { name: "reception hatch" }), at("/obj/item/pen", 4, -4), P.script]),
    "<": lock("Loading Dock, outer", EAST, [A.crew]),
    "{": lock("Loading Dock, inner", WEST, [A.crew]),
    ">": lock("Front Door, outer", WEST, []),
    "}": lock("Front Door, inner", EAST, []),
    x: floor(PLATING, AREA),
  });

  // ================= paint =================
  D.trim("b", "red").trim("l", "purple").trim("c", "blue").trim("g", "red").trim("H", "brown").trim("s", "neutral").trim("r", "red").trim("o", "red").trim("i", "red").trim("e", "yellow").trim("h", "neutral").trim("k", "bar");
  D.stripes("B", PLAN, "white");
  const STAND = "/obj/effect/turf_decal/bot";
  // The company's mark in the lobby floor
  for (let i = 0; i < 9; i++) D.put(36 + (i % 3), 18 + Math.floor(i / 3), `${MARK}/n${i}`);

  const table = "/obj/structure/table/reinforced";
  const wood = "/obj/structure/table/wood/fancy/black";
  const glass = "/obj/structure/table/glass";
  const rack = "/obj/structure/rack";
  const plant = "/obj/item/twohanded/required/kirbyplants/random";
  const chair = (type: string, dir: number, name?: string) => o(`/obj/structure/chair/${type}`, name ? { dir, name } : { dir });
  const crate = (name: string, kind: string, ...objs: Obj[]): Obj[] => [named(`/obj/structure/closet/crate${kind}`, name), ...objs];
  const locker = (name: string, access: number, look: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/secure_closet", { name, reqAccess: [access], iconState: look }), ...objs];
  const ship = (type: string, dir: number, name?: string) => o(type, name ? { dir, name } : { dir });
  const arrival = FR.CREW_ARRIVAL;
  const suit = (kind: string): Obj[] => [`/obj/item/clothing/suit/space/syndicate/${kind}`, `/obj/item/clothing/head/helmet/space/syndicate/${kind}`, "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/gas/syndicate"];

  // ================= the bridge =================
  D.lay(
    {
      m: o("/obj/machinery/computer/crew/syndie", { dir: SOUTH, name: "staff monitor" }),
      s: ship(FR.SENSORS, SOUTH),
      h: o(HELM, { dir: SOUTH }),
      t: ship(FR.TACTICAL, SOUTH),
      j: o("/obj/machinery/computer/secure_data/syndie", { dir: SOUTH, name: "client records" }),
      a: [table, at("/obj/item/clipboard", -5, 4), at("/obj/item/twohanded/binoculars", 6, -2)],
      b: [table, at("/obj/item/folder/syndicate/red", -4, 2), at("/obj/item/reagent_containers/food/drinks/mug", 8, 6)],
      c: [table, at("/obj/item/megaphone", -4, 3), at("/obj/item/stamp/denied", 7, -4)],
      d: [table, at("/obj/item/flashlight/lamp/green", -5, 8), at("/obj/item/folder/syndicate/blue", 5, -2)],
      "^": chair("office/light", NORTH),
      H: [chair("comfy/shuttle", NORTH, "Route Manager's seat"), start("helm")],
      G: [chair("comfy/shuttle", NORTH, "Chief Negotiator's seat"), start("gunner")],
      D: chair("comfy/black", NORTH, "Managing Director's chair"),
      p: plant,
      i: "/obj/structure/intercept_set",
      B: "/obj/structure/burn_bin",
      f: ["/obj/structure/filingcabinet/chestdrawer", "/obj/item/folder/syndicate", "/obj/item/folder/syndicate/mining"],
      e: ship(FR.ENGINEERING, EAST),
      k: ship(FR.CONTRACTS, WEST),
      T: [table, P.brief, at("/obj/item/pen", 9, -4), at("/obj/item/folder/syndicate", -6, 4)],
      F: [table, at("/obj/item/storage/box/zipties", -4, 5), at("/obj/item/radio", 6, 2)],
      L: [named("/obj/structure/closet/emcloset", "emergency closet")],
      S: "/obj/machinery/suit_storage_unit/syndicate",
      1: o("/obj/machinery/computer/station_alert", { dir: SOUTH, name: "ship's alarms" }),
      2: [table, at("/obj/item/folder/syndicate/mining", -4, 3), at("/obj/item/gps/science", 6, -2)],
      3: [table, at("/obj/item/taperecorder", -5, 2), at("/obj/item/paper_bin", 5, 3)],
      4: o("/obj/machinery/computer/secure_data/syndie", { dir: SOUTH, name: "liens and charges" }),
      y: chair("office/light", NORTH),
      z: chair("office/light", NORTH),
      x: chair("office/light", WEST),
      X: chair("office/light", EAST),
    },
    room(13, 1, [
      "     masahbtcj     ",
      "     ^ ^ H G ^     ",
      "  p1.2   D   3.4p  ",
      " eXyz         zyxk ",
      "SLfTF           diB",
    ]),
    "the bridge",
  );
  D.put(22, 4, FR.WAR_TABLE);

  // ================= the Managing Director's corner office =================
  D.lay(
    {
      f: ["/obj/structure/filingcabinet/employment", P.succession],
      F: TANK,
      E: EXHIBIT,
      O: locker("Managing Director's wardrobe", A.command, "cap", "/obj/item/clothing/suit/armor/syndicate_board", "/obj/item/clothing/suit/space/syndicate/black/red", "/obj/item/clothing/head/helmet/space/syndicate/black/red", "/obj/item/tank/internals/oxygen", "/obj/item/claim_flag/syndicate", "/obj/item/clothing/head/fedora", "/obj/item/storage/secure/briefcase"),
      V: "/obj/machinery/vending/boozeomat/syndicate_access",
      s: o("/obj/structure/chair/sofa/left", { dir: SOUTH }),
      S: o("/obj/structure/chair/sofa/right", { dir: SOUTH }),
      p: plant,
      C: [chair("comfy/black", SOUTH, "the big chair"), start("captain")],
      1: [wood, at("/obj/item/flashlight/lamp/green", -4, 8), at("/obj/item/folder/syndicate/red", 4, -2)],
      2: [wood, P.director, at("/obj/item/pen", 9, 3)],
      3: [wood, at("/obj/item/paper_bin", -4, 4), at("/obj/item/stamp/denied", 8, 6), at("/obj/item/toy/figure/syndie", 9, -4)],
      g: chair("comfy/brown", NORTH, "low chair"),
      U: SCULPTURE,
      o: [wood, at("/obj/item/reagent_containers/food/drinks/bottle/champagne", -6, 8), at("/obj/item/storage/fancy/cigarettes/cigars", 5, 0)],
      R: "/obj/structure/safe",
      b: "/obj/structure/bookcase/random/nonfiction",
      Q: ["/obj/structure/bed/dogbed", at("/obj/item/toy/plush/carpplushie", 0, 4)],
    },
    room(10, 7, ["bfF.E.OVsS", "p..C....o.", "..123.....", "UQ.g.g.R.p"]),
    "the corner office",
  );
  D.put(17, 10, "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c500", "/obj/item/folder/syndicate/blue");

  // ================= the boardroom =================
  D.lay(
    {
      c: chair("comfy/black", SOUTH),
      C: chair("comfy/black", NORTH),
      H: [chair("comfy/black", WEST, "chair of the chair"), start("mate")],
      "1": [wood, at("/obj/item/folder/syndicate", -5, 2), at("/obj/item/pen", 7, 2)],
      "2": [wood, P.minutes, at("/obj/item/reagent_containers/food/drinks/mug", 9, 8)],
      "3": wood,
      "4": [wood, at("/obj/item/folder/syndicate/red", 3, 2)],
      "5": [wood, at("/obj/item/storage/fancy/donut_box", 0, 4)],
      "6": [wood, at("/obj/item/clipboard", -4, 3), P.agenda, at("/obj/item/gavelhammer", 8, -4)],
      P: [wood, PROJECTION],
      e: [wood, ESPRESSO],
      w: "/obj/structure/reagent_dispensers/water_cooler",
      p: plant,
      f: "/obj/structure/filingcabinet",
      v: [wood, at("/obj/item/reagent_containers/food/drinks/mug", -7, 4), at("/obj/item/reagent_containers/food/drinks/mug", 1, 6), at("/obj/item/reagent_containers/food/drinks/mug", 8, 3)],
      K: locker("Deputy Director's locker", A.command, "hop", "/obj/item/clothing/suit/space/syndicate/black/red", "/obj/item/clothing/head/helmet/space/syndicate/black/red", "/obj/item/tank/internals/oxygen", "/obj/item/claim_flag/syndicate", "/obj/item/clothing/suit/armor/syndicate_board"),
    },
    room(25, 7, ["fwcccccc.p", "..123P45H.", "..463512.v", "e.CCCCCC.K"]),
    "the boardroom",
  );

  // ================= the analysts' lab =================
  D.lay(
    {
      C: "/obj/machinery/chem_master",
      D: "/obj/machinery/chem_dispenser",
      r: CORES,
      A: "/obj/machinery/autolathe",
      g: "/obj/machinery/reagentgrinder",
      F: named("/obj/machinery/smartfridge/chemistry", "sample fridge"),
      G: "/obj/structure/sample_cage",
      "^": chair("office/light", NORTH),
      v: [chair("office/light", SOUTH), start("surveyor")],
      1: [glass, at(FR.FIELD_SCANNER, -6, 3), at(FR.FIELD_SCANNER, 5, -3), at("/obj/item/analyzer", 7, 7)],
      2: [glass, P.lab, at("/obj/item/pen", 9, -4)],
      3: [glass, at("/obj/item/storage/box/beakers", -5, 5), at("/obj/item/reagent_containers/dropper", 7, 0), at("/obj/item/reagent_containers/glass/beaker/large", 3, -6)],
      4: [glass, at("/obj/machinery/recharger", -4, 3), at("/obj/item/t_scanner/adv_mining_scanner", 7, -2)],
      K: locker("field kit", A.crew, "rd", ...many("/obj/item/clothing/suit/hooded/explorer", 2), ...many("/obj/item/clothing/mask/gas/syndicate", 2), "/obj/item/gps/mining", "/obj/item/gps/mining", FR.FIELD_SCANNER, "/obj/item/storage/bag/chemistry"),
      f: ["/obj/structure/filingcabinet/chestdrawer", "/obj/item/folder/syndicate/mining"],
      z: named("/obj/structure/closet/l3closet", "containment suits"),
      p: plant,
      b: "/obj/structure/bookcase/manuals/research_and_development",
    },
    room(11, 12, ["CDg.rrF.A", "^^......G", "...v.v...", "Kz31.24fb"]),
    "the lab",
  );

  // ================= the clinic =================
  D.lay(
    {
      S: o("/obj/machinery/sleeper/syndie", { dir: EAST }),
      V: "/obj/machinery/vending/medical/syndicate_access",
      T: "/obj/machinery/stasis",
      u: named("/obj/structure/curtain", "surgery curtain"),
      O: "/obj/structure/table/optable",
      K: o("/obj/machinery/computer/operating", { dir: WEST }),
      i: "/obj/machinery/iv_drip",
      n: [table, "/obj/item/storage/backpack/duffelbag/syndie/surgery"],
      F: crate("spare parts", "/freezer/blood"),
      b: ["/obj/structure/bed", "/obj/item/bedsheet/medical", start("surgeon")],
      a: [glass, at("/obj/item/storage/firstaid/regular", -4, 6), at("/obj/item/storage/firstaid/fire", 5, 2), at("/obj/item/storage/firstaid/brute", -2, -4)],
      m: [glass, P.clinic, at("/obj/item/healthanalyzer", -8, 5), at("/obj/item/pen", 9, 5)],
      c: [chair("office/light", SOUTH), start("surgeon")],
      L: locker("physician's locker", A.medical, "med", "/obj/item/storage/firstaid/tactical", "/obj/item/storage/belt/medical", "/obj/item/clothing/suit/space/syndicate/black/med", "/obj/item/clothing/head/helmet/space/syndicate/black/med", "/obj/item/tank/internals/oxygen", "/obj/item/reagent_containers/glass/bottle/morphine", "/obj/item/storage/box/bodybags"),
      D: "/obj/machinery/chem_dispenser",
      r: "/obj/structure/bed/roller",
      x: [glass, P.consent, at("/obj/item/storage/box/syringes", 6, 6)],
    },
    room(25, 12, ["STV.Du.in", ".......OK", "...c.u...", "bramxuL.F"]),
    "the clinic",
  );

  // ================= the gun rooms =================
  const rackOf = (k: string) => `${FR.SHELL_RACK}/${k}`;
  D.put(6, 12, o(`${FR.GUN}/missile`, { dir: NORTH, name: "missile rack 'Settlement'" })).put(8, 12, o(`${FR.GUN}/laser`, { dir: NORTH, name: "beam projector 'Good Faith'" })).put(5, 14, o(`${FR.GUN}/cannon`, { dir: WEST, name: "breech cannon 'First Notice'" }));
  D.put(37, 12, o(`${FR.GUN}/missile`, { dir: NORTH, name: "missile rack 'Arbitration'" })).put(39, 14, o(`${FR.GUN}/cannon`, { dir: EAST, name: "breech cannon 'Final Notice'" }));
  D.put(9, 12, "/obj/structure/closet/firecloset").put(9, 13, rackOf("missile")).put(9, 14, rackOf("slug")).put(9, 15, rackOf("breacher")).put(5, 15, table, P.guns, at("/obj/item/clothing/ears/earmuffs", 5, 5));
  D.put(35, 12, rackOf("missile")).put(35, 13, rackOf("ion")).put(35, 14, rackOf("slug")).put(35, 15, "/obj/structure/janitorialcart", "/obj/item/mop", P.janitor).put(39, 15, rackOf("breacher")).put(39, 12, "/obj/structure/closet/firecloset");
  D.stripes("s", new Lines().box(6, 13, 6, 13, "s").box(8, 13, 8, 13, "s").box(6, 14, 6, 14, "s").box(37, 13, 37, 13, "s").box(38, 14, 38, 14, "s").rows(), "red");

  // ================= the hold =================
  const pad = new Lines().box(14, 17, 16, 19, "P").rows();
  D.lay({ P: FR.CARGO_PAD }, pad, "the cargo pad").stripes("P", pad);
  const holdRows = room(3, 17, [
    "WFtr.gGee......RC",
    "x............. s.",
    "....abcd.........",
    "....ihjk.......yv",
    "oO.nmlu1.234.5678",
  ]);
  D.lay(
    {
      W: "/obj/structure/reagent_dispensers/watertank",
      F: "/obj/structure/reagent_dispensers/fueltank",
      t: "/obj/structure/closet/toolcloset",
      r: [rack, at("/obj/item/storage/toolbox/mechanical", -3, 5), at("/obj/item/storage/toolbox/electrical", 4, -3), "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding"],
      g: "/obj/structure/tank_dispenser/oxygen",
      G: "/obj/machinery/suit_storage_unit/syndicate",
      e: [named("/obj/structure/closet/syndicate/personal", "suit locker"), ...suit("black/red")],
      R: ship(FR.REQUISITIONS, SOUTH),
      C: ship(FR.CONTRACTS, SOUTH),
      s: [chair("office/light", NORTH, "Accounts Officer's chair"), start("quartermaster")],
      x: "/obj/structure/closet/emcloset",
      a: crate("claim flags", "/secure/gear", ...many("/obj/item/claim_flag/syndicate", 4)),
      b: crate("claim flags", "/secure/gear", ...many("/obj/item/claim_flag/syndicate", 4)),
      c: crate("outpost: frames", "/engineering", ...many("/obj/item/stack/sheet/metal/fifty", 3), "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/rods/fifty", "/obj/item/storage/toolbox/mechanical"),
      d: crate("outpost: power", "/engineering/electrical", "/obj/item/circuitboard/machine/pacman", "/obj/item/stock_parts/cell/high", "/obj/item/stack/cable_coil", "/obj/item/stack/cable_coil", ...many("/obj/item/electronics/apc", 2), "/obj/item/electronics/airalarm", ...many("/obj/item/electronics/airlock", 4)),
      i: crate("field medicine", "/medical", "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/brute", "/obj/item/storage/firstaid/fire", "/obj/item/storage/firstaid/toxin", "/obj/item/storage/firstaid/o2"),
      h: crate("plasma sheets", "/secure/plasma", o("/obj/item/stack/sheet/mineral/plasma", { amount: 30 }), o("/obj/item/stack/sheet/mineral/plasma", { amount: 30 })),
      j: crate("field rations", "/freezer", ...many("/obj/item/storage/box/donkpockets", 4), ...many("/obj/item/reagent_containers/food/snacks/syndicake", 4), ...many("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 4)),
      k: crate("barricades", "/large", ...many("/obj/item/stack/sheet/plasteel/twenty", 2), "/obj/item/stack/sheet/mineral/sandbags"),
      y: chair("office/light", EAST),
      v: [table, P.manifest, at("/obj/item/hand_labeler", -7, 7), at("/obj/item/stamp/qm", 8, 6)],
      o: "/obj/structure/ore_box",
      O: "/obj/vehicle/ridden/atv",
      n: [rack, "/obj/item/shovel", "/obj/item/shovel", at("/obj/item/pickaxe", 4, 2), at("/obj/item/pickaxe", -4, -2), "/obj/item/storage/bag/ore", "/obj/item/key"],
      m: rackOf("slug"),
      l: rackOf("ion"),
      u: rackOf("missile"),
      "1": [named("/obj/structure/closet/crate", "goods found loose"), "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/lizard", "/obj/item/clothing/head/soft/blue", "/obj/item/bikehorn/rubberducky"],
      "2": "/obj/machinery/portable_atmospherics/canister/air",
      "3": "/obj/machinery/portable_atmospherics/canister/oxygen",
      "4": "/obj/machinery/portable_atmospherics/pump",
      "5": [rack, at("/obj/item/tank/jetpack/oxygen", -3, 3), at("/obj/item/tank/jetpack/oxygen", 4, -3), "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen"],
      "6": "/obj/structure/ore_box",
      "7": locker("Accounts Officer's locker", A.stores, "qm", ...suit("black/red"), "/obj/item/storage/belt/utility/full", "/obj/item/clipboard", "/obj/item/stamp/qm"),
      "8": ["/obj/structure/filingcabinet", "/obj/item/folder/syndicate", "/obj/item/folder/syndicate/mining"],
    },
    holdRows,
    "the hold",
  );
  D.decal("abcdihjk1234oO", holdRows, STAND);
  D.stripes("s", new Lines().box(3, 18, 3, 20, "s").rows());

  // ================= the interns' pit =================
  const desk = (...objs: Obj[]): Obj[] => [glass, ...objs];
  const intern = (dir: number): Obj[] => [chair("office", dir, "intern's chair"), start("hand")];
  D.lay(
    {
      1: desk(P.intern1, at("/obj/item/flashlight/lamp", -8, 8)),
      a: o("/obj/machinery/computer/med_data/laptop", { dir: SOUTH, name: "timesheet terminal" }),
      2: desk(at("/obj/item/paper_bin", 0, 4), at("/obj/item/pen", 8, -4)),
      b: desk(at("/obj/item/folder/syndicate", -4, 3), at("/obj/item/reagent_containers/food/drinks/mug", 7, 6)),
      3: desk(P.intern3, at("/obj/item/toy/figure/syndie", 9, 7)),
      c: desk(at("/obj/item/clipboard", -3, 2), at("/obj/item/hand_labeler", 6, -3)),
      4: desk(P.intern2, at("/obj/item/reagent_containers/food/drinks/coffee", 8, 6), at("/obj/item/reagent_containers/food/drinks/coffee", -8, 6)),
      d: desk(at("/obj/item/folder/syndicate/blue", 0, 2), at("/obj/item/folder/syndicate/red", 3, 6), at("/obj/item/folder/syndicate/mining", -3, -2)),
      5: desk(at("/obj/item/newspaper", -4, 2), at("/obj/item/pen", 7, 0)),
      e: desk(at("/obj/item/flashlight/lamp", 5, 8), at("/obj/item/stamp/denied", -6, 0)),
      6: desk(at("/obj/item/camera", -5, 3), at("/obj/item/storage/photo_album", 5, -2)),
      f: desk(at("/obj/item/storage/fancy/donut_box", 0, 4)),
      P: "/obj/machinery/photocopier",
      S: SHREDDER,
      "^": intern(NORTH),
      v: intern(SOUTH),
      r: chair("office/light", EAST, "receptionist's chair"),
      F: "/obj/structure/filingcabinet",
      p: plant,
    },
    room(25, 17, ["1a2b3cPF", "^.^.^..r", "........", "v.v.v...", "4d5e6fSp"]),
    "the pit",
  );
  for (const [c, r] of [[26, 17], [28, 17], [30, 17], [26, 21], [28, 21], [30, 21], [26, 18], [28, 18], [26, 20], [28, 20]]) D.put(c, r, o(PARTITION, { dir: EAST }));

  // ================= the lobby =================
  D.lay(
    {
      p: plant,
      l: o("/obj/structure/chair/sofa/left", { dir: SOUTH }),
      r: o("/obj/structure/chair/sofa/right", { dir: SOUTH }),
      L: o("/obj/structure/chair/sofa/left", { dir: NORTH }),
      R: o("/obj/structure/chair/sofa/right", { dir: NORTH }),
      t: [glass, P.brochure, at("/obj/item/newspaper", 7, 5)],
      w: "/obj/structure/reagent_dispensers/water_cooler",
      c: "/obj/machinery/vending/cigarette/syndicate",
      U: SCULPTURE,
      a: arrival,
    },
    room(34, 17, ["plr..lrw", ".......a", ".......a", ".......a", "cRL.U.tp"]),
    "the lobby",
  );

  // ================= listening =================
  D.lay(
    {
      I: "/obj/structure/intercept_set",
      A: FR.SENSOR_ARRAY,
      s: "/obj/machinery/computer/telecomms/monitor",
      m: o("/obj/machinery/computer/message_monitor", { dir: SOUTH }),
      j: o("/obj/machinery/computer/secure_data/syndie", { dir: WEST }),
      S: ship(FR.SENSORS, WEST),
      c: chair("office/light", NORTH, "listener's chair"),
      x: chair("office/light", EAST),
      t: [table, P.signals, at("/obj/item/taperecorder", -7, 6), at("/obj/item/radio", 8, 5)],
      T: [table, at("/obj/item/taperecorder", -4, 4), at("/obj/item/flashlight/lamp", 6, 6)],
      B: "/obj/structure/burn_bin",
      f: ["/obj/structure/filingcabinet/chestdrawer", "/obj/item/folder/syndicate/red", "/obj/item/folder/syndicate/blue"],
      r: named("/obj/machinery/rnd/server", "recordings"),
      R: [rack, at("/obj/item/stack/cable_coil", -5, 4), at("/obj/item/multitool", 5, 0), "/obj/item/t_scanner"],
      g: chair("office/light", WEST),
    },
    room(2, 23, ["IIs.mt", ".cc..c", "R..A..", "Tg..xS", "rrB.fj"]),
    "listening",
  );
  D.stripes("s", new Lines().box(5, 25, 5, 25, "s").rows());

  // ================= bunks, and the convenience =================
  const bunk = (...extra: Obj[]): Obj[] => ["/obj/structure/bed", "/obj/item/bedsheet/syndie", ...extra];
  D.lay(
    {
      b: bunk(arrival),
      B: bunk(),
      l: [named("/obj/structure/closet/syndicate/personal", "shared locker"), "/obj/item/clothing/mask/gas/syndicate", "/obj/item/tank/internals/emergency_oxygen/engi", "/obj/item/storage/fancy/cigarettes/cigpack_syndicate"],
      L: [named("/obj/structure/closet/cabinet", "coats"), "/obj/item/clothing/suit/det_suit/noir", "/obj/item/clothing/head/fedora"],
      d: [named("/obj/structure/table/wood", "bedside table"), P.bunks, at("/obj/item/flashlight/lamp", -6, 8)],
      T: o("/obj/structure/toilet", { dir: NORTH }),
    },
    room(9, 23, ["lbB.B", "d...l", "  ...", "  ..B", "T .LB"]),
    "the bunks",
  );

  // ================= the break room =================
  D.lay(
    {
      c: "/obj/machinery/vending/coffee",
      s: "/obj/machinery/vending/snack/random",
      k: "/obj/machinery/vending/cola/random",
      e: [table, ESPRESSO],
      m: [table, "/obj/machinery/microwave"],
      F: ["/obj/structure/closet/secure_closet/freezer/fridge", "/obj/item/storage/box/donkpockets", "/obj/item/storage/box/donkpockets", ...many("/obj/item/reagent_containers/food/snacks/syndicake", 3)],
      n: chair("stool", SOUTH),
      1: [named("/obj/structure/table/wood", "break table"), P.kitchen, at("/obj/item/reagent_containers/food/drinks/mug", 9, 7)],
      2: [named("/obj/structure/table/wood", "break table"), at("/obj/item/toy/cards/deck/syndicate", -4, 2), at("/obj/item/storage/fancy/donut_box", 5, 5)],
      a: o("/obj/machinery/computer/arcade", { dir: NORTH }),
      b: "/obj/structure/closet/crate/bin",
      p: plant,
    },
    room(15, 23, ["csmeF", ".....", ".....", ".n.n.", "p12ba"]),
    "the break room",
  );

  // ================= Repossessions =================
  const agent = locker("Repossession Agent's locker", A.security, "sec", "/obj/item/clothing/suit/armor/syndicate_agent", "/obj/item/clothing/head/helmet/swat", "/obj/item/clothing/mask/gas/syndicate", "/obj/item/storage/belt/military/assault", "/obj/item/restraints/handcuffs/cable/zipties", "/obj/item/restraints/handcuffs/cable/zipties", "/obj/item/flashlight/seclite");
  D.lay(
    {
      L: agent,
      S: "/obj/machinery/suit_storage_unit/syndicate",
      e: [named("/obj/structure/closet/syndicate/personal", "boarding suit"), ...suit("black/red")],
      w: "/obj/structure/closet/bombcloset/security",
      c: [chair("office/light", SOUTH), start("marine")],
      1: [table, P.repo, at("/obj/item/pen", 9, 6)],
      2: [table, at("/obj/item/taperecorder", -5, 4), at("/obj/item/storage/box/zipties", 5, -2)],
      3: [table, at("/obj/machinery/recharger", 0, 4)],
      g: "/obj/structure/punching_bag",
      t: named("/obj/item/target/syndicate", "practice target", "It has been given a name badge."),
      p: plant,
      n: chair("stool", SOUTH),
    },
    room(25, 23, ["LLLSwg", "3     ", "..nnn.", "..cc......", "p.123.ee.t"]),
    "Repossessions",
  );
  D.put(28, 25, start("marine"));
  D.stripes("s", new Lines().box(27, 24, 29, 25, "s").rows(), "red");
  D.lay(
    {
      c: ["/obj/structure/guncase", "/obj/item/gun/ballistic/automatic/c20r/unrestricted", "/obj/item/gun/ballistic/shotgun/bulldog/unrestricted"],
      m: [named("/obj/structure/closet/ammunitionlocker", "ammunition"), ...many("/obj/item/ammo_box/magazine/smgm45", 4), ...many("/obj/item/ammo_box/magazine/m12g", 3), ...many("/obj/item/ammo_box/magazine/m10mm", 6)],
      w: crate("sidearms", "/secure/weapon", ...many("/obj/item/gun/ballistic/automatic/pistol", 4), "/obj/item/kitchen/knife/combat/survival", "/obj/item/kitchen/knife/combat/survival"),
      s: [rack, at("/obj/item/shield/riot", -3, 3), at("/obj/item/shield/riot", 4, -2), at("/obj/item/melee/classic_baton/telescopic", 0, -6)],
      f: [rack, at("/obj/item/storage/box/flashbangs", -4, 4), at("/obj/item/storage/box/handcuffs", 5, 0), at("/obj/item/claim_flag/syndicate", 0, -4)],
    },
    room(32, 23, ["cms", ".fw"]),
    "the armoury",
  );

  // ================= house calls: three pods against the starboard hull =================
  for (const [r, n] of [[23, "'Knock'"], [25, "'Knock Knock'"], [27, "'Who's There'"]] as [number, string][]) D.put(42, r, o(FR.POD_TUBE, { dir: EAST, name: `boarding pod ${n}` }));
  D.lay(
    {
      r: [rack, ...many("/obj/item/tank/internals/oxygen", 3), at("/obj/item/clothing/shoes/magboots", 0, -4), at("/obj/item/clothing/shoes/magboots", 0, 4)],
      s: "/obj/machinery/suit_storage_unit/syndicate",
      e: "/obj/structure/closet/emcloset",
      t: [rack, at("/obj/item/crowbar/red", -4, 4), at("/obj/item/crowbar/red", 4, -4), "/obj/item/weldingtool/largetank", "/obj/item/multitool"],
      b: o("/obj/structure/chair/comfy/shuttle", { dir: EAST, name: "waiting seat" }),
      d: "/obj/structure/tank_dispenser/oxygen",
      f: crate("calling cards", "", at("/obj/item/paper", 0, 0, { name: "calling card", info: "<center>We called today to collect your ship.<br><i>Sorry we missed you.</i><br><br>[ ] It is with a neighbour.<br>[x] You are with a neighbour.</center>" }), "/obj/item/claim_flag/syndicate", "/obj/item/restraints/handcuffs/cable/zipties"),
      n: o("/obj/structure/chair/comfy/shuttle", { dir: EAST, name: "waiting seat" }),
    },
    room(36, 23, ["sserf  ", "b..n   ", "b..n   ", "       ", "dt     "]),
    "house calls",
  );
  D.stripes("s", new Lines().box(40, 23, 40, 23, "s").box(40, 25, 40, 25, "s").box(40, 27, 40, 27, "s").rows(), "red");
  D.decal("a", new Lines().h(39, 39, 23, "a").h(39, 39, 25, "a").h(39, 39, 27, "a").rows(), "/obj/effect/turf_decal/arrows/red", { dir: EAST });

  // ================= the interview room and the cells =================
  D.lay(
    {
      K: ["/obj/structure/filingcabinet/security", "/obj/item/folder/syndicate/red"],
      c: chair("comfy/black", EAST),
      T: [table, at("/obj/item/flashlight/lamp", 0, 8), P.interview],
      x: named("/obj/structure/chair/e_chair", "client's chair", "It is plugged in. It is not switched on. The interviewer always mentions both."),
      M: POLYGRAPH,
    },
    room(29, 29, ["KcTxM"]),
    "the interview room",
  );
  D.lay(
    {
      s: chair("stool", SOUTH),
      b: ["/obj/structure/bed", "/obj/item/bedsheet/orange"],
      B: ["/obj/structure/bed", "/obj/item/bedsheet/orange", P.scratched],
      t: o("/obj/structure/toilet", { dir: NORTH }),
    },
    room(29, 32, [".s s.", "bt tB"]),
    "the cells",
  );

  // ================= the plant =================
  D.lay(
    {
      R: o(FR.REACTOR, { name: "the plant" }),
      E: ship(FR.ENGINEERING, SOUTH),
      m: o("/obj/machinery/computer/monitor", { dir: SOUTH, name: "wiring monitor" }),
      a: o("/obj/machinery/computer/station_alert", { dir: SOUTH, name: "alarms" }),
      c: [chair("office/light", NORTH, "Plant Manager's chair"), start("chief")],
      n: [chair("office/light", NORTH), start("engineer")],
      t: [table, P.plant, at("/obj/item/multitool", -8, 6)],
      T: [table, at("/obj/machinery/cell_charger", 0, 4), at("/obj/item/stock_parts/cell/high", -6, -6)],
      A: "/obj/machinery/autolathe",
      H: "/obj/structure/closet/toolcloset",
      L: locker("Plant Technician's locker", A.engineering, "eng", "/obj/item/clothing/suit/space/syndicate/black/engie", "/obj/item/clothing/head/helmet/space/syndicate/black/engie", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/shoes/magboots", "/obj/item/storage/belt/utility/full", "/obj/item/clothing/gloves/color/yellow", "/obj/item/extinguisher"),
      C: locker("Plant Manager's locker", A.engineering, "ce", "/obj/item/clothing/suit/space/syndicate/black/engie", "/obj/item/clothing/head/helmet/space/syndicate/black/engie", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/shoes/magboots", "/obj/item/pipe_dispenser", "/obj/item/areaeditor/blueprints", "/obj/item/holosign_creator/atmos"),
      p: "/obj/machinery/portable_atmospherics/pump",
      s: "/obj/machinery/portable_atmospherics/scrubber",
      i: "/obj/machinery/portable_atmospherics/canister/air",
      r: "/obj/structure/closet/radiation",
      q: [rack, "/obj/item/stack/sheet/metal/fifty", at("/obj/item/stack/sheet/glass/fifty", 3, 3), "/obj/item/stack/sheet/plasteel/twenty", "/obj/item/stack/cable_coil", "/obj/item/stack/cable_coil"],
      f: "/obj/structure/closet/firecloset",
      w: "/obj/structure/reagent_dispensers/watertank",
      W: "/obj/structure/reagent_dispensers/fueltank",
    },
    room(17, 29, ["LLC.....aEm", "........nc.", ".....R.....", "...........", "i..ps..rqtT"]),
    "the plant",
  );
  D.put(27, 30, "/obj/machinery/autolathe").put(27, 31, "/obj/structure/closet/toolcloset").put(27, 32, "/obj/structure/closet/firecloset").put(26, 32, start("engineer")).put(17, 32, "/obj/structure/reagent_dispensers/fueltank");
  D.stripes("s", new Lines().box(21, 30, 23, 32, "s").rows());
  // The shield room
  D.put(13, 31, FR.SHIELD_GENERATOR);
  D.stripes("s", new Lines().box(12, 30, 14, 32, "s").rows());
  D.lay(
    {
      r: "/obj/structure/closet/radiation",
      t: [table, P.shield, at("/obj/item/multitool", 7, 6), at("/obj/item/stack/cable_coil", -7, -4)],
      k: [rack, at("/obj/item/stock_parts/cell/high", -5, 4), at("/obj/item/stock_parts/cell/high", 5, 4), "/obj/item/inducer", "/obj/item/clothing/gloves/color/yellow"],
      c: "/obj/structure/closet/crate/engineering/electrical",
      f: "/obj/structure/closet/firecloset",
      e: chair("stool", NORTH),
    },
    room(11, 29, ["rt.kc", ".....", ".....", ".....", "f...e"]),
    "the shield room",
  );
  // The engine pods, one the mirror of the other
  const pod: Record<string, Mark> = {
    C: "/obj/machinery/portable_atmospherics/canister/toxins",
    F: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
    r: [rack, ...many("/obj/item/tank/internals/plasma/full", 2), at("/obj/item/wrench", -6, -4), at("/obj/item/storage/toolbox/syndicate", 2, 4), "/obj/item/analyzer"],
    s: [rack, o("/obj/item/stack/sheet/mineral/plasma", { amount: 25 }), at("/obj/item/weldingtool/largetank", -5, 3), at("/obj/item/clothing/head/welding", 5, -3), "/obj/item/extinguisher"],
    x: "/obj/structure/closet/firecloset",
    h: "/obj/machinery/space_heater",
    b: "/obj/machinery/portable_atmospherics/scrubber",
    o: "/obj/effect/decal/cleanable/oil",
    g: "/obj/structure/closet/radiation",
    t: "/obj/structure/reagent_dispensers/watertank",
  };
  D.lay(pod, room(3, 29, ["rsC..xb", "C.o....", "t......", "g..o..h", "...F..."]), "the port engine pod");
  D.lay(pod, room(35, 29, ["bx..Csr", "....o.C", "......t", "h..o..g", "...F..."]), "the starboard engine pod");
  const apron = new Lines().h(4, 8, 33, "s").h(36, 40, 33, "s").rows();
  D.stripes("s", apron);

  // ================= the hall =================
  D.lay(
    {
      p: plant,
      s: chair("comfy/black", EAST),
      t: chair("comfy/black", WEST),
      w: "/obj/structure/reagent_dispensers/water_cooler",
      e: "/obj/structure/closet/emcloset",
      f: "/obj/structure/closet/firecloset",
      U: "/obj/structure/displaycase/trophy",
      E: CORES,
      n: ["/obj/structure/table/glass", at("/obj/item/newspaper", -2, 2), P.brochure],
    },
    room(21, 7, ["p.p", "...", "...", "s..", "n.e", "s..", "...", "...", "f.p", "E.U", "p.p", "...", "...", "...", "p.w", "s.t", "...", "...", "...", "...", "p.p"]),
    "the hall",
  );
  D.decal("a", new Lines().dot(22, 9, "a").dot(22, 24, "a").rows(), "/obj/effect/turf_decal/arrows/red", { dir: NORTH });

  // ================= what hangs on her walls =================
  const sign = (type: string, side: number, vars?: Record<string, unknown>) => mount(type, "sign", vars, side);
  const button = (id: string, name: string, side: number) => mount("/obj/machinery/button/door", "button", { id, name }, side);
  const fittings = (side: number): Record<string, Mount | Mount[]> => ({
    L: light(side),
    l: bulb(side),
    D: mount("/obj/machinery/light", "light", { bulbColour: "#ff7a66", brightness: 6 }, side),
    A: mount("/obj/machinery/airalarm/all_access", "alarm", undefined, side),
    F: mount("/obj/machinery/firealarm", "fire", undefined, side),
    P: mount("/obj/machinery/power/apc", "apc", undefined, side),
    X: mount("/obj/structure/extinguisher_cabinet", "cabinet", undefined, side),
    I: mount("/obj/item/radio/intercom", "intercom", { name: "ship's intercom" }, side),
    K: mount(CLOCK, "sign", undefined, side),
    T: sign(W.ticker, side),
    O: sign(W.org, side),
    "1": sign(W.grow, side),
    "2": sign(W.team, side),
    "3": sign(W.trust, side),
    "4": sign(W.time, side),
    "5": sign(W.hang, side),
    "6": sign(W.sign, side),
    "7": sign(W.name0, side),
    "8": sign(W.name1, side),
    C: sign("/obj/structure/sign/claims_chart", side),
    V: sign("/obj/structure/sign/warning/vacuum/external", side),
    E: sign("/obj/structure/sign/warning/explosives", side),
    Z: sign("/obj/structure/sign/warning/electricshock", side),
    R: sign("/obj/structure/sign/warning/radiation", side),
    S: sign("/obj/structure/sign/warning/securearea", side),
    M: sign("/obj/structure/sign/departments/medbay/alt", side),
    N: sign("/obj/structure/noticeboard", side, { name: "staff notices" }),
    J: sign("/obj/structure/sign/departments/custodian", side),
    G: button(GUNPORTS, "negotiation shutters", side),
    B: button(PORTS, "port shutters", side),
    w: mount("/obj/machinery/vending/wallmed", "mirror", undefined, side),
    m: [mount("/obj/structure/sink", "sink", undefined, side), mount("/obj/structure/mirror", "mirror", undefined, side)],
    k: mount("/obj/structure/sink", "sink", undefined, side),
    U: mount("/obj/machinery/status_display", "sign", undefined, side),
  });
  // Each hangs on the wall that way from its tile
  D.hang(fittings(NORTH), along({
    7: "L12 F14 L17 X16 L27 T29 T30 L32 F34",
    12: "L12 F15 L17 A16 L26 F28 L31 A32 l5 l9 l39 X36",
    17: "L5 F14 L11 A12 L18 X9 L26 O28 L30 F32 L35 l38 738 839 F40 E10",
    23: "D3 F6 l10 F11 l13 L16 F18 L26 F28 A30 l33 L37 F39",
    29: "L18 F20 L25 A24 l12 F13 l5 F7 l37 F39 l32 F31",
    26: "L33",
  }), "the fittings on north walls");
  D.hang(fittings(SOUTH), along({
    5: "L15 G18 C19 I20 P24 A25 B26 F28 L29",
    10: "L12 A14 P18 L15 311 L27 A30 I31 L32 F33",
    15: "P19 115 I13 L16 P26 L29 X31 L33 P8 A6 A36 L38 I15",
    21: "L6 V4 I9 L15 A17 214 L27 P26 A29 431 T36 T37 L38 A35 I40",
    27: "D4 A6 L16 619 A18 P19 L28 P26 A29 S29 L32 E37 L39 A40",
    33: "L19 X25 A26 l12 A14",
  }), "the fittings on south walls");
  D.hang(fittings(WEST), along({ 3: "D15", 25: "k15", 26: "n9".replace("n", "m"), 13: "S5", 20: "V3", 8: "N21", 12: "121", 15: "L21", 21: "L21", 24: "L25", 27: "521", 18: "A21", 30: "l3 Z11", 32: "l29", 10: "L21", 17: "F21" }), "the fittings on west walls");
  D.hang(fittings(EAST), along({ 3: "D29", 20: "P19 V41", 24: "P7", 10: "L23", 12: "623 M33", 15: "L23", 21: "K23", 17: "I23", 26: "I23 U23", 27: "L23", 30: "l41 l33 R27", 32: "l33 l9", 13: "G39", 14: "k33", 23: "A13 G23" }), "the fittings on east walls");
  D.hang({ P: mount("/obj/machinery/power/apc", "apc", undefined, NORTH) }, along({ 29: "P21" }), "the plant's breaker");
  D.hang({ P: mount("/obj/machinery/power/apc", "apc", undefined, WEST) }, along({ 11: "P21" }), "the hall's breaker");

  // ================= her power =================
  D.cables(
    new Lines()
      .v(22, 5, 32).h(22, 24, 5).h(18, 22, 10).h(8, 22, 15).h(22, 26, 15).h(19, 22, 20).h(22, 26, 21).h(7, 22, 22).v(7, 22, 24)
      .h(19, 22, 27).h(22, 26, 27).h(21, 22, 29).h(21, 22, 11).rows(),
  );

  // ================= her air =================
  const VENT = "/obj/machinery/atmospherics/components/unary/vent_pump/on";
  const SCRUBBER = "/obj/machinery/atmospherics/components/unary/vent_scrubber/on/layer1";
  D.pipes(
    new Lines()
      .v(21, 5, 32).dot(21, 4, "v")
      .h(16, 20, 8).dot(15, 8, "v").h(22, 25, 8).dot(26, 8, "v")
      .h(8, 20, 13).dot(7, 13, "v").dot(15, 14, "v").h(22, 35, 13).dot(36, 13, "v").dot(27, 14, "v").dot(31, 14, "v")
      .h(8, 20, 18).dot(7, 18, "v").dot(12, 17, "v")
      .h(22, 38, 19).dot(39, 19, "v").dot(31, 18, "v")
      .h(7, 20, 24).dot(6, 24, "v").dot(12, 23, "v").dot(17, 25, "v").dot(9, 25, "-").dot(9, 26, "v")
      .h(22, 37, 25).dot(38, 25, "v").dot(27, 24, "v").dot(33, 24, "v").v(37, 26, 29).dot(37, 30, "v")
      .h(22, 32, 30).dot(30, 29, "v").v(31, 31, 32).dot(30, 32, "v").dot(32, 32, "v").dot(33, 30, "v")
      .dot(20, 30, "v")
      .h(9, 20, 32).dot(8, 32, "v").dot(15, 31, "v")
      .dot(18, 33, "T").dot(19, 33, "T")
      .rows(),
    { v: VENT, T: "/obj/machinery/atmospherics/components/unary/tank/air" },
  );
  const before = new Set<unknown>();
  for (const list of D.g.objs.values()) for (const a of list) before.add(a);
  D.pipes(
    new Lines()
      .v(23, 5, 34).dot(23, 4, "s").dot(23, 35, "O")
      .h(17, 22, 9).dot(16, 9, "s").h(24, 25, 9).dot(26, 9, "s")
      .h(9, 22, 14).dot(8, 14, "s").dot(13, 13, "s").h(24, 35, 14).dot(36, 14, "s").dot(29, 13, "s").dot(33, 13, "s")
      .h(10, 22, 20).dot(9, 20, "s").dot(17, 21, "s")
      .h(24, 34, 20).dot(35, 20, "s").dot(31, 19, "s")
      .h(12, 22, 26).dot(11, 26, "s").dot(16, 25, "s").h(24, 35, 26).dot(36, 26, "s").dot(29, 25, "s")
      .h(24, 26, 31).dot(26, 30, "s")
      .rows(),
    { s: SCRUBBER, O: "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer1" },
    { colour: "scrubbers" },
  );
  for (const list of D.g.objs.values()) for (const a of list) if (!before.has(a) && a.type.startsWith("/obj/machinery/atmospherics/pipe/")) a.type += "/layer1";
  // Plant upkeep, product analysis, and communications
  D.put(20, 29, FR.COOLANT_TANK).put(20, 30, at(FR.COOLANT_DRUM, -6, 4), at(FR.COOLANT_DRUM, 4, 0)).put(23, 29, FR.ROD_RACK);
  D.put(14, 12, o(FR.ASSAY_BENCH, { name: "product assay bench", desc: "What is it, what is it worth, and who else knows. It is good at the first." })).put(5, 27, FR.SIGNAL_RACK);
  // The original's own science and medicine, for whoever knows how: research, and people grown again
  D.put(12, 18, "/obj/machinery/rnd/production/circuit_imprinter").put(13, 18, "/obj/machinery/rnd/destructive_analyzer").put(12, 19, o("/obj/machinery/computer/rdconsole/core", { name: "product development console", dir: SOUTH })).put(13, 19, "/obj/machinery/rnd/production/protolathe").put(4, 25, o("/obj/machinery/rnd/server", { name: "intellectual property" }));
  D.put(25, 5, o(FR.CREW_START, { post: "mind" })).put(24, 29, "/obj/machinery/recharge_station", o(FR.CREW_START, { post: "unit" }));
  D.put(28, 12, "/obj/machinery/dna_scannernew").put(28, 13, o("/obj/machinery/computer/cloning", { name: "staff retention console", dir: SOUTH })).put(27, 13, o("/obj/machinery/clonepod", { name: "staff retention pod", desc: "Resignations are accepted in writing, by the next of you." }));
  return D.toMap();
}
SHIP_TEMPLATES[COMPOUND] = compoundInterest;
