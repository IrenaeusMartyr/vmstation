// What still goes on aboard the Vigil (a departure, docs/2026-12-21-frontier.md).
//
// What moves. Grey moths, come down from the orchard's silkworms, that live on lamplight; and cats, in the orchard,
// that live on moths. Live ends, which are severed cables with current in them and a very short temper. The watch,
// which is empty pressure suits still walking the round that was set in their joints. And the Boatswain, a lading
// engine three times the weight of a man, told to let nobody into the hold until it was relieved. A landing party of
// three can break it, with trouble; anybody at all can relieve it, if they know the words.
//
// What can be put right. Three boards want jars of current, which are lying about her: forward, the Street and aft.
// With current a section's lamps come up and its bulkhead doors run back. Five plates of the watch log, played in the
// log room, give the words of relief. The bell calls the change of watch. The watch lamp shows a light to Carrow. The
// playhouse still has its play. And in the berths there is one card that nobody has turned over.
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Item as ItemClass } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { FACTIONS, factionOfMob } from "../frontier/factions";
import { addCredits, addInfluence, tellReach } from "../frontier/influence";
import { isFrontier } from "../frontier/mode";
import { prompts } from "../input";
import { PodDoor } from "../machinery/doors";
import { Living } from "../mobs/living";
import { AIStatus, HostileAnimal } from "../mobs/simple";
import { Cell } from "../power/cell";
import { pick } from "../util";
import { Weather, registerWeather } from "../weather";
import { AMBER, GREEN, ICON, OUT, PROP, VigilProp, glow, prop } from "./planet_vigil_parts";

const T = (path: string) => ({ $type: path });
const cheb = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** Everybody aboard, wherever they are in her */
const aboard = (z: number) => [...world.players].map((p) => p.mob).filter((m): m is Mob => !!m && m.getTurf()?.z === z);
/** Lines said one after another by something that can't be hurried */
function tell(from: Atom, lines: string[], gap: number, then?: () => void) {
  lines.forEach((l, i) => from.addTimer(() => { if (!from.destroyed) from.visibleMessage(l); }, i * gap));
  if (then) from.addTimer(() => { if (!from.destroyed) then(); }, lines.length * gap);
}
/** What the Reach pays a crew for putting a thing right */
function thanked(user: Mob, credits: number, influence: number, why: string) {
  const f = factionOfMob(user);
  if (!isFrontier() || !f) return null;
  addCredits(f, credits);
  addInfluence(f, influence, "surveys", why);
  return f;
}

// ================= the sky here =================
/** There is no weather where there is no air. This is what a planet's sky is given to do instead, and it does nothing */
export const STILLNESS = "/datum/weather/vigil_stillness";
defineType(STILLNESS, "/datum/weather", { probability: 0, targetTrait: "planet", name: "stillness", desc: "Nothing is happening, as it has been for some time.", telegraphMessage: "", weatherMessage: "", endMessage: "", telegraphDuration: 10, weatherDurationLower: 10, weatherDurationUpper: 20, endDuration: 10, areaType: `${OUT}/nowhere`, immunityType: "vigil", aesthetic: true });
class Stillness extends Weather {}
registerWeather(STILLNESS, Stillness);

// ================= jars of current, and the boards that want them =================
export const JAR = "/obj/item/stock_parts/cell/vigil";
defineType(JAR, "/obj/item/stock_parts/cell", { name: "jar of current", desc: "Glass, copper and something blue that leans toward your hand. It was put up for the winter by somebody who labelled it, like jam: GOOD.", icon: ICON, iconState: "item_jar", maxcharge: 20000, chargerate: 400, rating: 4, ...glow(2, 0.7, "#8fb8ff") });
class Jar extends Cell {
  override type = JAR;
  override buildOverlays() {
    return [];
  }
}
registerType(JAR, Jar);

export const SECTIONS = { bow: "forward", ring: "the Street", stern: "aft" } as const;
export type Section = keyof typeof SECTIONS;
export const BOARD = `${PROP}/board`;
defineType(BOARD, PROP, { name: "section board", desc: "A slate switchboard with brass clips on it, at the height of your chest.", iconState: "board", density: true, top: "board_top", section: "ring", need: 1 });
/** The least a cell can hold and be any use to a ship */
const ENOUGH = 900;
export class Board extends VigilProp {
  override type = BOARD;
  need = 1;
  have = 0;
  get live() {
    return this.have >= this.need;
  }
  private get where() {
    return SECTIONS[this.section as Section] ?? "this section";
  }
  override examine(user: Mob): string[] {
    const l = super.examine(user);
    const left = this.need - this.have;
    l.push(this.live ? `<span class='notice'>It hums. Its needle stands at the top, and the card under it says: ${this.where.toUpperCase()}.</span>` : `<span class='notice'>The card under it says: ${this.where.toUpperCase()}. ${left === 1 ? "One pair of clips is empty" : `${left} pairs of clips are empty`}. The ship's own jars would fit, or any good power cell.</span>`);
    return l;
  }
  override attackHand(user: Mob): boolean {
    user.toChat(this.live ? "<span class='notice'>It is warm. Leave it be.</span>" : "<span class='notice'>You work the switch. It makes a good solid sound, and nothing else happens. It wants current.</span>");
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(item instanceof Cell)) return super.attackBy(item, user, params);
    if (this.live) return user.toChat("<span class='notice'>It has all it wants.</span>"), true;
    if (item.charge < ENOUGH) return user.toChat("<span class='warning'>The needle twitches and lies down again. There isn't enough in it.</span>"), true;
    void this.fit(item, user);
    return true;
  }
  private async fit(cell: Item, user: Mob) {
    if (!(await user.doAfter(25, this)) || this.live || cell.destroyed) return;
    cell.qdel();
    this.have++;
    this.playSound("sound/vm/space/power_shift.ogg", 60);
    if (!this.live) return void user.visibleMessage(`<span class='notice'>${e(user.name)} clips a cell into the board. The needle comes up half way.</span>`, "<span class='notice'>It goes home between the clips. The needle comes up half way, and waits.</span>");
    this.iconState = "board_live";
    this.top = "board_live_top";
    this.lightRange = 3;
    this.lightPower = 0.8;
    this.lightColor = AMBER;
    this.updateIcon();
    this.changed();
    user.visibleMessage("<span class='boldnotice'>The needle goes all the way over. Somewhere under the deck a thing that has been waiting two hundred years takes the load.</span>");
    for (const M of aboard(this.z)) if (cheb(M, this) > 8) M.toChat(`<span class='notice'><i>A tremor comes through the deck, and steadies. There is current ${this.section === "ring" ? "on the Street" : this.where} again.</i></span>`);
    // The lamps come up along the ship one after another, the near ones first
    const all = [...world.instancesOf(VigilProp)].filter((P) => !P.destroyed && P.z === this.z && P !== this && P.section === this.section);
    for (const P of all) this.addTimer(() => { if (!P.destroyed) P.powered(); }, 5 + cheb(P, this) * 1.5);
    this.addTimer(() => {
      for (const D of world.instancesOf(PodDoor)) if (D.z === this.z && D.mapId === `vigil_${this.section}` && D.density) void D.open();
    }, 30);
  }
}
registerType(BOARD, Board);
const liveOn = (A: Atom, section: string) => [...world.instancesOf(Board)].some((B) => B.z === A.z && B.section === section && B.live);

// ================= the log, in pieces =================
export const PLATE_N = 5;
export const LOGPLATE = "/obj/item/vigil_logplate";
defineType(LOGPLATE, "/obj/item", { name: "watch plate", desc: "A disc of blue glass the size of a saucer, with a groove in it. It wants the reader in the log room, forward.", icon: ICON, iconState: "item_plate", wClass: 1, part: 0, force: 1, throwforce: 2 });
class LogPlate extends ItemClass {
  override type = LOGPLATE;
  part = 0;
  override attackSelf(user: Mob) {
    user.toChat("<span class='notice'>You tilt it to the light and see the groove go round. It is a voice. It wants something to play it on.</span>");
  }
}
registerType(LOGPLATE, LogPlate);
const PLATE_NAMES = ["the asking", "the first night", "the long middle", "the last night", "the turns"];
export const logPlate = (part: number) => ({ type: LOGPLATE, vars: { part, name: `watch plate: ${PLATE_NAMES[part]}` } });
const SPOKEN: string[][] = [
  [
    "They came down in the meadow behind the school, very tall, and stood there until somebody offered them a chair.",
    "They said the lamp was going out, and that there were ten of us round it. They'd asked the rest. The rest was only ground.",
    "They said what it would take. They said it twice, so that there shouldn't be any mistake. Then they said that we could say no.",
    "We talked about it for a year. My mother said: well, it's cold out, and we've got the coat.",
  ],
  [
    "First night. All hands on the Street with chairs.",
    "She went in at sundown, what used to be sundown. She went in very quietly. Somebody had left the lights on in the town.",
    "Then the star came up like a lamp when you turn the wick, and you could see everybody's face.",
    "Nobody cheered. We all said it together, I don't know who began it. <b>Lit, and all's well.</b> Somebody ought to write that down.",
  ],
  [
    "They built us a drive to go anywhere we liked in. We had a vote on where. It was a very good list.",
    "Then old Teck got up and said: who's going to see that it stays lit? And everybody sat down again.",
    "We vote every year. It is mostly for the cake.",
    "Lit, and all's well. Lit, and all's well. Lit, and all's well. My grandfather wrote that. I've got his chair.",
  ],
  [
    "Eleven minutes past four in the last watch. The star took a breath. I don't have another word for it.",
    "It went down, and down, and I had time to think, not on my watch. Then it all came back at once.",
    "She broke in three. She was very old. I don't think she felt it.",
    "I went back to the glass first, before I went to look for anybody. I'm sorry for that. I wrote it down. <b>Lit.</b> I couldn't write the rest.",
  ],
  [
    "Four hundred of us, and current for forty berths. Nobody drew lots. Lots are for when you don't trust each other.",
    "A year each, and wake the next. Wipe it down. Leave it warm. The rest of us will manage, and when we can't, we can't.",
    "The Boatswain is minding the hold. It won't let anybody by until it's relieved, and that's as it should be. It is what we saved.",
    "If you're the relief, say so. The words are: <b>I have the watch.</b> That's all. You just have to mean it.",
  ],
];
export const TICKET = "/obj/item/vigil_ticket";
defineType(TICKET, "/obj/item", { name: "relief ticket", desc: "An enamel tag on a loop of cord, worn smooth. One side says RELIEF. The other says I HAVE THE WATCH. Hold it up where the Boatswain can see it.", icon: ICON, iconState: "item_ticket", wClass: 1, slotFlags: 0 });
class Ticket extends ItemClass {
  override type = TICKET;
  private busy = false;
  override attackSelf(user: Mob) {
    void this.show(user);
  }
  private async show(user: Mob) {
    if (this.busy) return;
    const B = [...world.instancesOf(Boatswain)].find((b) => !b.destroyed && !b.stat && !b.relieved && b.z === user.z && cheb(b, user) <= 8);
    if (!B) return void user.toChat("<span class='notice'>You turn it over. I HAVE THE WATCH. There is nobody here to say it to.</span>");
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} holds up an enamel tag.</span>`, "<span class='notice'>You hold it up, and stand where it can see you, and say the words.</span>");
    const ok = await user.doAfter(20, user.getTurf() as Atom);
    this.busy = false;
    if (ok && !B.destroyed && !B.stat) B.relieve(user);
  }
}
registerType(TICKET, Ticket);

export const READER = prop("reader", "log reader", "A cabinet with a horn, a turntable and five numbered slots. The horn is for company. What is said comes up in a strip of glass along the front, so that it can be read by somebody who can't hear, or where there's no air to hear in.", { density: true, top: "reader_top", ...glow(2, 0.6, "#8fb8ff") });
class Reader extends VigilProp {
  override type = READER;
  private held = new Set<number>();
  private busy = false;
  private done = false;
  override examine(user: Mob): string[] {
    const l = super.examine(user);
    l.push(`<span class='notice'>${this.held.size === PLATE_N ? "All five slots are filled." : `Slots filled: ${this.held.size} of ${PLATE_N}. Empty: ${PLATE_NAMES.filter((_, i) => !this.held.has(i)).join("; ")}.`}</span>`);
    return l;
  }
  override attackHand(user: Mob): boolean {
    if (this.busy) return user.toChat("<span class='notice'>It is still speaking.</span>"), true;
    if (!this.held.size) return user.toChat("<span class='notice'>The turntable goes round. There is nothing on it.</span>"), true;
    this.play(pick([...this.held]));
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(item instanceof LogPlate)) return super.attackBy(item, user, params);
    if (this.busy) return user.toChat("<span class='notice'>It is still speaking. Let it finish.</span>"), true;
    if (this.held.has(item.part)) return user.toChat("<span class='notice'>It has that one.</span>"), true;
    this.held.add(item.part);
    const part = item.part;
    item.qdel();
    user.visibleMessage(`<span class='notice'>${e(user.name)} sets a plate on the reader. It begins to turn.</span>`);
    this.play(part, user);
    return true;
  }
  private play(part: number, user?: Mob) {
    this.busy = true;
    this.playSound("sound/machines/click.ogg", 50);
    this.flick("reader_play", 12000);
    tell(this, SPOKEN[part].map((l) => `<span style='color:#9fc4ff'><b>The log</b>: <i>${l}</i></span>`), 40, () => {
      this.busy = false;
      if (this.done || this.held.size < PLATE_N) return;
      this.done = true;
      this.playSound("sound/machines/chime.ogg", 60);
      this.visibleMessage("<span class='boldnotice'>The last plate stops. A drawer under the turntable, which didn't look like a drawer, slides out as far as it can go.</span>");
      const here = this.getTurf()?.getStep(2) ?? this.getTurf();
      world.spawn(TICKET, here);
      world.spawn("/obj/item/clothing/accessory/medal/gold", here, { name: "watch medal", desc: "An open hand with a star in it. There is no name on the back. There's a space for one." });
      world.spawn("/obj/item/stack/sheet/mineral/gold", here, { amount: 6 });
      if (user && !user.destroyed) thanked(user, 300, 3, "The watch log of the Vigil has been put together again, and played to the end.");
    });
  }
}
registerType(READER, Reader);

// ================= the bell, and the lamp =================
const BELL_REST = 3000;
/** How long the watch stands to when the bell goes */
export const STAND_TO = 1200;
export const BELL = prop("bell", "the ship's bell", "White bronze, cast from the bells of a town. They are all still in it, somebody told somebody, if you know how to listen. EIGHT FOR THE CHANGE OF WATCH, says the plate.", { density: true, big: "bell", section: "bow", resistanceFlags: 64 });
class ShipBell extends VigilProp {
  override type = BELL;
  private quiet = 0;
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if (!liveOn(this, "bow")) return user.toChat("<span class='notice'>The striker is worked from the board. Without current it is only a very handsome hat.</span>"), true;
    if (world.time < this.quiet) return user.toChat("<span class='notice'>It is still going, in the metal. Let it finish.</span>"), true;
    this.quiet = world.time + BELL_REST;
    this.big = "bell_ring";
    this.updateIcon();
    this.addTimer(() => {
      this.big = "bell";
      this.updateIcon();
    }, 64);
    user.visibleMessage(`<span class='boldnotice'>${e(user.name)} pulls the lanyard, and the bell strikes the change of watch.</span>`);
    for (let i = 0; i < 8; i++) this.addTimer(() => this.playSound("sound/effects/gong.ogg", 70, false, 14), i * 8 + (i % 2 ? 0 : 3));
    for (const M of aboard(this.z)) if (cheb(M, this) > 10) M.toChat("<span class='notice'><i>Eight strokes come up through your boots, in pairs. All over the ship, something stops walking.</i></span>");
    for (const H of world.instancesOf(LateWatch)) if (!H.destroyed && !H.stat && H.z === this.z) H.standTo(STAND_TO);
    return true;
  }
}
registerType(BELL, ShipBell);

const LAMP_FEE = 500;
export const WATCHLAMP = prop("watchlamp", "the watch lamp", "A shuttered lamp as tall as you, on a brass quadrant, laid on Carrow. Every night at the change of watch they opened the shutter for as long as it takes to say so, and Carrow opened one back.", { density: true, big: "watchlamp", section: "bow", resistanceFlags: 64 });
class WatchLamp extends VigilProp {
  override type = WATCHLAMP;
  private shown = false;
  private busy = false;
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if (!liveOn(this, "bow")) return user.toChat("<span class='notice'>You work the shutter. It clacks open and shut on nothing. It wants current.</span>"), true;
    if (this.busy) return user.toChat("<span class='notice'>Wait. It's a long way, there and back.</span>"), true;
    this.busy = true;
    const first = !this.shown;
    this.shown = true;
    this.playSound("sound/machines/clockcult/integration_cog_install.ogg", 50, true);
    this.show(true);
    user.visibleMessage(`<span class='boldnotice'>${e(user.name)} opens the shutter. A bar of white light goes out over the dark, toward Carrow.</span>`);
    this.addTimer(() => this.show(false), 40);
    this.addTimer(() => {
      this.busy = false;
      if (!first) return void this.visibleMessage("<span class='notice'><i>Far off, low down, a green light opens and shuts.</i></span>");
      this.playSound("sound/vm/space/crystal_chime.ogg", 60);
      this.visibleMessage("<span class='boldnotice'>Nothing. Nothing, for as long as it takes to begin to feel foolish. Then, far off and low down, a green light opens, and stays open while you might count ten, and shuts.</span>");
      const f = user.destroyed ? null : thanked(user, LAMP_FEE, 5, "The Vigil showed a light to Carrow, and it was we who showed it.");
      if (f) tellReach("A light on the Vigil", `The old wreck has shown a light. Candlewick's lighthouse keeper, who wrote it down, says that something on Carrow showed one back. It was the work of <b style='color:${FACTIONS[f].color}'>${e(FACTIONS[f].theName)}</b>.`);
    }, 200);
    return true;
  }
  private show(on: boolean) {
    this.big = on ? "watchlamp_lit" : "watchlamp";
    this.lightRange = on ? 10 : 0;
    this.lightPower = 1.4;
    this.lightColor = "#fff4d8";
    this.updateIcon();
    this.changed();
  }
}
registerType(WATCHLAMP, WatchLamp);

// ================= the play =================
const PLAY = [
  "The curtain goes up by itself, in jerks. A painted meadow; nine painted houses, and one more, down at the front, with a light in the window.",
  "Nine hats rise on wires from behind nine fences. An orange cloth flaps at the back, on two poles. It is the fire. It is not doing well.",
  "One after another the hats go to the fire, and shiver, and go home.",
  "The nearest door opens. A tenth hat comes out. It looks at the fire. It looks at the nine houses, one at a time. It takes its time over this.",
  "It goes back in. The light in its window goes out. It comes out again with the whole house, folded up small, under its arm.",
  "It puts the house on the fire.",
  "The orange cloth goes up and up, to the top of the stage, and every window lights.",
  "The nine hats are taken off. They stay off. The tenth hat bows to the seats, and there is a mark worn in the boards where it always does.",
  "The curtain comes down. In a full house, by the state of the seats, everybody stood.",
];
export const PROMPTER = prop("prompter", "prompter's lever", "A lever by the side of the stage, with a card: ONE PULL, THEN LEAVE IT ALONE, IT KNOWS THE PLAY.", { density: true, section: "ring" });
class Prompter extends VigilProp {
  override type = PROMPTER;
  private playing = false;
  private paid = false;
  override attackHand(user: Mob): boolean {
    if (!liveOn(this, "ring")) return user.toChat("<span class='notice'>The lever goes over with a clank. Behind the curtain something says <i>tk</i>. It wants current.</span>"), true;
    if (this.playing) return user.toChat("<span class='notice'>Shh.</span>"), true;
    this.playing = true;
    this.playSound("sound/machines/clockcult/integration_cog_install.ogg", 50, true);
    const S = [...world.instancesOf(StageSet)].find((s) => s.z === this.z);
    S?.set("stage_open");
    tell(this, PLAY.map((l) => `<span class='notice'><i>${l}</i></span>`), 45, () => {
      this.playing = false;
      S?.set("stage");
      if (this.paid) return;
      this.paid = true;
      const at = this.getTurf()?.getStep(2) ?? this.getTurf();
      this.visibleMessage("<span class='boldnotice'>A flap opens at the foot of the stage, where the takings used to come out. It has been keeping them.</span>");
      this.playSound("sound/vm/space/trade_chime.ogg", 50);
      world.spawn("/obj/item/stack/spacecash/c500", at, { name: "playhouse takings", amount: 2 });
      world.spawn("/obj/item/clothing/head/bowler", at, { name: "the tenth hat", desc: "A plain round hat, darned. The band inside has been written in by everybody who ever wore it, and there isn't any more room." });
      if (!user.destroyed) thanked(user, 200, 2, "The playhouse on the Vigil gave its play again, to a house of one or two.");
    });
    return true;
  }
}
registerType(PROMPTER, Prompter);
export const STAGE = prop("stage", "the stage", "A curtain, and a very old draught behind it.", { density: true, big: "stage", resistanceFlags: 64 });
class StageSet extends VigilProp {
  override type = STAGE;
  set(state: string) {
    this.big = state;
    this.lightRange = state === "stage" ? 0 : 5;
    this.lightPower = 0.9;
    this.lightColor = AMBER;
    this.updateIcon();
    this.changed();
  }
}
registerType(STAGE, StageSet);

// ================= the last berth =================
export const SLEEPER = prop("sleeper", "Berth 40", "The only one with a light on it. There is a woman in it, asleep, in a blue coat, with her hands folded. The card on the handle has never been turned over. It says YOUR TURN, and a year two hundred years ago. The light is amber, and it is the last amber there is.", { density: true, top: "sleeper_top", resistanceFlags: 64, ...glow(3, 0.9, AMBER) });
class Sleeper extends VigilProp {
  override type = SLEEPER;
  private fate: "" | "kept" | "woken" | "robbed" = "";
  private asked = false;
  override attackHand(user: Mob): boolean {
    if (this.fate) user.toChat({ kept: "<span class='notice'>Green, and steady. She has turned over.</span>", woken: "<span class='notice'>It is empty, and wiped down, and turned back.</span>", robbed: "<span class='notice'>There is nothing here to put right.</span>" }[this.fate]);
    else void this.ask(user);
    return true;
  }
  private async ask(user: Mob) {
    if (this.asked) return;
    this.asked = true;
    const c = await prompts.choose(user, "Berth 40", ["Leave her", "Wake her", "Take the cell"], { title: "Berth 40", message: "There is enough current for one more year, or for one waking. If you had a cell to give it, it could go on. The cell it runs on is a very good one." });
    this.asked = false;
    if (!c || c === "Leave her" || this.fate || user.destroyed || user.stat || cheb(user, this) > 1) return;
    if (c === "Wake her") return this.wake(user);
    if (!(await user.doAfter(50, this)) || this.fate) return;
    this.end("robbed", "pod_dark", "Dark. The card has fallen off the handle.");
    world.spawn("/obj/item/stock_parts/cell/bluespace", this.getTurf()?.getStep(2) ?? user.getTurf(), { name: "berth cell", desc: "Cold, heavy, and full. It has kept a promise for two hundred years, and could have kept it a while longer." });
    user.visibleMessage(`<span class='warning'>${e(user.name)} draws the cell from the last berth. The amber light goes out.</span>`, "<span class='warning'>It comes out with a click. The amber light goes out. It was a very small light. The room is a great deal darker.</span>");
    for (const M of aboard(this.z)) M.toChat("<span class='danger'><i>All over the ship, something that was walking has stopped, and turned round.</i></span>");
    for (const H of world.instancesOf(LateWatch)) if (!H.destroyed && !H.stat && H.z === this.z) H.rouse(user);
  }
  private wake(user: Mob) {
    this.fate = "woken";
    this.playSound("sound/vm/space/cryo_open.ogg", 60);
    tell(this, [
      "<span class='notice'>The lid goes up. For a while nothing else happens. Then she opens her eyes, and finds you, and isn't surprised.</span>",
      "<span style='color:#ffd9a0'><b>The sleeper</b> says, \"Is it lit?\"</span>",
      "<span class='notice'>You tell her that it is.</span>",
      "<span style='color:#ffd9a0'><b>The sleeper</b> says, \"Oh, <i>good</i>.\" She thinks about it. \"Did anybody eat the apples?\"</span>",
      "<span class='notice'>She takes something from round her neck, and puts it in your hand, and shuts your fingers over it.</span>",
      "<span style='color:#ffd9a0'><b>The sleeper</b> says, \"Then you have the watch.\" She puts her hands back where they were, and shuts her eyes, and is off it.</span>",
    ], 40, () => {
      const at = user.destroyed || user.z !== this.z ? this.getTurf()?.getStep(2) : user.getTurf();
      world.spawn(TICKET, at ?? this.getTurf());
      this.end("woken", "pod", "Open, and wiped down, and turned back. The card on the handle has been turned over. On this side it says THANK YOU.");
    });
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(item instanceof Cell) || this.fate) return super.attackBy(item, user, params);
    if (item.charge < ENOUGH) return user.toChat("<span class='warning'>There isn't enough in it to be a kindness.</span>"), true;
    void this.keep(item, user);
    return true;
  }
  private async keep(cell: Item, user: Mob) {
    if (!(await user.doAfter(40, this)) || this.fate || cell.destroyed) return;
    cell.qdel();
    this.end("kept", "sleeper_kept", "The light is green. She has turned over, and pulled the coat up. It will do another two hundred years.");
    this.lightColor = GREEN;
    this.lightRange = 4;
    this.changed();
    this.playSound("sound/vm/space/alert_clear.ogg", 45);
    user.visibleMessage("<span class='boldnotice'>The light on the lid goes from amber to green. A tray slides out under the berth, with a label: NEXT OF WATCH.</span>");
    const at = this.getTurf()?.getStep(2) ?? user.getTurf();
    world.spawn("/obj/item/stack/sheet/mineral/diamond", at, { amount: 3 });
    world.spawn("/obj/item/stack/spacecash/c1000", at, { name: "a year's wages", desc: "Somebody has worked out what a year's watch was worth, in money that wasn't invented yet, and got it about right." });
    thanked(user, 200, 5, "There is one of the Vigil's people still asleep aboard her, and she will go on sleeping.");
  }
  private end(fate: "kept" | "woken" | "robbed", state: string, desc: string) {
    this.fate = fate;
    this.iconState = state;
    this.top = `${state}_top`;
    this.desc = desc;
    if (fate !== "kept") this.lightRange = 0;
    this.updateIcon();
    this.changed();
  }
}
registerType(SLEEPER, Sleeper);

// ================= the orchard's fruit =================
export const APPLE_TREE = prop("tree_apple", "apple tree", "Old, propped, and in very good heart. There are apples on it. They came off a world that isn't there, and this is the only place they grow.", { density: true, big: "tree_apple" });
class AppleTree extends VigilProp {
  override type = APPLE_TREE;
  private bare = false;
  override attackHand(user: Mob): boolean {
    void this.pickSome(user);
    return true;
  }
  private async pickSome(user: Mob) {
    if (this.bare) return void user.toChat("<span class='notice'>There are some left, right at the top, which is where you leave some.</span>");
    if (!(await user.doAfter(30, this)) || this.bare || this.destroyed) return;
    this.bare = true;
    this.big = "tree_live";
    this.updateIcon();
    for (let i = 0; i < 4; i++) world.spawn("/obj/item/reagent_containers/food/snacks/grown/apple", user.getTurf(), { name: "Vigil apple", desc: "Small, crooked, yellow on one side, and better than any apple you have had." });
    user.toChat("<span class='notice'>You fill your pockets. It lets go of them easily.</span>");
    this.addTimer(() => {
      this.bare = false;
      this.big = "tree_apple";
      this.updateIcon();
    }, 9000);
  }
}
registerType(APPLE_TREE, AppleTree);

// ================= what moves =================
const MOB = `${ICON}_mob`;
const BEAST = `${ICON}_beast`;
const nothing = { min_oxy: 0, max_oxy: 0, min_tox: 0, max_tox: 0, min_co2: 0, max_co2: 0, min_n2: 0, max_n2: 0 };
/** None of them breathes, and the cold is where they live */
const VACUUM = { atmosRequirements: nothing, minbodytemp: 0, maxbodytemp: 1500, unsuitableAtmosDamage: 0, gender: "neuter", speakChance: 0, goldCoreSpawnable: 0, weatherImmunities: ["vigil"] };

export const MOTH = "/mob/living/simple_animal/vigil_moth";
defineType(MOTH, "/mob/living/simple_animal", { ...VACUUM, name: "lamp moth", desc: "Silver-grey, as wide as your hand, and it hasn't noticed that there's no air. They came down from the orchard's silkworms, and live on lamplight and old wool.", icon: MOB, iconState: "moth", iconLiving: "moth", iconDead: "moth_dead", health: 5, maxHealth: 5, movementType: 2, density: false, layer: 4.7, mobSize: 0, turnsPerMove: 2, mobBiotypes: ["organic", "bug"], responseHelp: "holds out a finger to", responseDisarm: "wafts away", responseHarm: "swats", emoteSee: ["opens and shuts its wings.", "walks once round the lamp."], speakEmote: ["flutters"], lightRange: 1, lightPower: 0.5, lightColor: "#c8d8ff" });

export const CAT = "/mob/living/simple_animal/vigil_cat";
defineType(CAT, "/mob/living/simple_animal", { ...VACUUM, name: "ship's cat", desc: "Long in the leg, blue-grey, and descended from about a hundred generations of ship's cats, all of whom were in charge.", icon: MOB, iconState: "cat", iconLiving: "cat", iconDead: "cat_dead", health: 25, maxHealth: 25, density: false, passFlags: 1, mobSize: 1, turnsPerMove: 5, speakChance: 2, speak: ["Mrow.", "Prrt.", "Mrrrow?"], speakEmote: ["mews"], emoteHear: ["purrs."], emoteSee: ["sits down with its back to you.", "washes a paw that was clean.", "watches a moth, and pretends not to.", "sits where the lamp makes a warm place."], mobBiotypes: ["organic", "beast"], responseHelp: "strokes", responseDisarm: "gently moves", responseHarm: "kicks" });

export const LIVE_END = "/mob/living/simple_animal/hostile/vigil_live_end";
defineType(LIVE_END, "/mob/living/simple_animal/hostile", {
  ...VACUUM, name: "live end", desc: "A cable as thick as your wrist, parted two hundred years ago, with a blue spark in the end of it and a grudge. It is still made fast to something. Stay further off than it is long.",
  icon: MOB, iconState: "live_end", iconLiving: "live_end", iconDead: "live_end_dead", health: 40, maxHealth: 40, wander: 0, visionRange: 3, aggroVisionRange: 4, moveToDelay: 3, density: false, layer: 3.6, mobBiotypes: ["robotic"], healable: 0,
  damageCoeff: { brute: 1, fire: 0.3, tox: 0, clone: 0, stamina: 0, oxy: 0 }, meleeDamageLower: 9, meleeDamageUpper: 14, meleeDamageType: "fire", objDamage: 0, environmentSmash: 0, attacktext: "lashes", attackSound: "sound/effects/sparks4.ogg", speakEmote: ["spits"], faction: ["vigil"], aIntent: "harm", lightRange: 2, lightPower: 0.8, lightColor: "#8fc0ff", deathmessage: "spits once more, and hangs straight.", loot: [T("/obj/item/stack/cable_coil")],
});
/** It is tied by the other end: it never goes further than its own length from where it hangs */
class LiveEnd extends HostileAnimal {
  override type = LIVE_END;
  private root: Turf | null = null;
  override initialize() {
    super.initialize();
    this.root = this.getTurf();
  }
  override canAttack(A: Atom | null): boolean {
    return super.canAttack(A) && !!A && !!this.root && Math.max(Math.abs(A.x - this.root.x), Math.abs(A.y - this.root.y)) <= 3;
  }
  override loseTarget() {
    super.loseTarget();
    if (!this.stat && this.root && this.getTurf() !== this.root) this.walkTo(this.root, 0, this.moveToDelay);
  }
}
registerType(LIVE_END, LiveEnd);

export const LATE_WATCH = "/mob/living/simple_animal/hostile/vigil_watch";
defineType(LATE_WATCH, "/mob/living/simple_animal/hostile", {
  ...VACUUM, name: "late watch", desc: "A pressure suit, walking its round with a lamp in its hand. The joints have motors in them, and were set to go round for whoever was inside, if they were tired. There isn't anybody inside. You can see that when it turns.",
  icon: MOB, iconState: "watch", iconLiving: "watch", iconDead: "watch_dead", health: 85, maxHealth: 85, speed: 2, moveToDelay: 5, turnsPerMove: 3, visionRange: 4, aggroVisionRange: 7, mobBiotypes: ["robotic"], healable: 0, damageCoeff: { brute: 1, fire: 0.7, tox: 0, clone: 0, stamina: 0, oxy: 0 },
  meleeDamageLower: 11, meleeDamageUpper: 17, objDamage: 15, environmentSmash: 0, attacktext: "takes hold of", attackSound: "sound/weapons/smash.ogg", speakEmote: ["ticks"], faction: ["vigil"], aIntent: "harm", lightRange: 3, lightPower: 0.8, lightColor: "#ffd9a0", deathmessage: "stops, and folds up from the knees. It was full of moths.",
});
export class LateWatch extends HostileAnimal {
  override type = LATE_WATCH;
  /** Until when it stands to and minds nobody */
  private standing = 0;
  private wronged = new Set<Atom>();
  /** The change of watch: it stops where it is and waits to be told. A blow will still set it off */
  standTo(ds: number) {
    this.standing = world.time + ds;
    this.wronged.clear();
    this.loseTarget();
    this.walk(0);
    this.visibleMessage("<span class='notice'>The suit stops, comes to attention, and holds its lamp out to one side, for somebody to take.</span>");
  }
  /** It has been given a reason */
  rouse(by: Mob) {
    this.standing = 0;
    this.visionRange = this.baseVisionRange = 8;
    this.moveToDelay = 4;
    this.wronged.add(by);
  }
  override canAttack(A: Atom | null): boolean {
    return super.canAttack(A) && (world.time >= this.standing || this.wronged.has(A!));
  }
  override handleAutomatedMovement(): unknown {
    return world.time < this.standing && !this.target ? undefined : super.handleAutomatedMovement();
  }
  override attackedBy(item: Item, user: Mob) {
    if (user) this.wronged.add(user);
    super.attackedBy(item, user);
  }
  override death(gibbed = false) {
    const T = this.getTurf();
    const was = this.stat;
    super.death(gibbed);
    if (was || !T) return;
    for (let i = 0; i < 2; i++) world.spawn(MOTH, T);
  }
}
registerType(LATE_WATCH, LateWatch);

export const BOATSWAIN = "/mob/living/simple_animal/hostile/vigil_boatswain";
defineType(BOATSWAIN, "/mob/living/simple_animal/hostile", {
  ...VACUUM, name: "the Boatswain", desc: "A lading engine: white plate, yellow stripes, two arms that could lift a cutter, a hook on a wire, and one round lamp where you'd look for a face. There are children's drawings stuck to its back. It has been told that nobody passes until it is relieved, and it has not been relieved.",
  icon: BEAST, iconState: "boatswain", iconLiving: "boatswain", iconDead: "boatswain_dead", pixelX: -16, health: 620, maxHealth: 620, speed: 2, moveToDelay: 5, wander: 0, visionRange: 6, aggroVisionRange: 9, mobSize: 3, mobBiotypes: ["robotic"], healable: 0,
  damageCoeff: { brute: 1, fire: 0.8, tox: 0, clone: 0, stamina: 0, oxy: 0 }, meleeDamageLower: 24, meleeDamageUpper: 34, armourPenetration: 15, harmIntentDamage: 0, objDamage: 60, environmentSmash: 1, attacktext: "hammers", attackSound: "sound/effects/bang.ogg", speakEmote: ["booms"], faction: ["vigil"], aIntent: "harm", moveForce: 2999, moveResist: 2999, ranged: 1, rangedCooldownTime: 90,
  lightRange: 5, lightPower: 1, lightColor: "#ffd070", deathmessage: "goes down on one arm, and then on both. The lamp goes round the hold once, as if to count it, and out.",
  loot: [T("/obj/item/stack/sheet/plasteel/twenty"), T("/obj/item/stack/sheet/mineral/titanium/fifty"), T("/obj/item/storage/toolbox/mechanical")],
});
/** How far from its post it will go */
const LEASH = 13;
const HAILS = ["NOBODY PAST THIS LINE.", "WHO RELIEVES ME?", "STATE YOUR WATCH.", "NOT THE HOLD. ANYTHING BUT THE HOLD."];
export class Boatswain extends HostileAnimal {
  override type = BOATSWAIN;
  relieved = false;
  private post: Turf | null = null;
  private hailed = 0;
  override initialize() {
    super.initialize();
    this.post = this.getTurf();
  }
  private roped(A: Atom) {
    return !!this.post && Math.max(Math.abs(A.x - this.post.x), Math.abs(A.y - this.post.y)) <= LEASH;
  }
  override canAttack(A: Atom | null): boolean {
    return !this.relieved && super.canAttack(A) && this.roped(A!);
  }
  private call(what: string) {
    this.visibleMessage(`<span class='danger'><b>The Boatswain</b> booms, through the deck, "${what}"</span>`);
  }
  override giveTarget(target: Atom | null) {
    const r = super.giveTarget(target);
    if (target && world.time >= this.hailed) {
      this.hailed = world.time + 150;
      this.call(pick(HAILS));
      this.playSound("sound/vm/space/hull_groan.ogg", 70);
      // Fair warning: it says so before it does anything about it
      this.rangedCooldown = Math.max(this.rangedCooldown, world.time + 40);
    }
    return r;
  }
  override loseTarget() {
    super.loseTarget();
    if (!this.stat && !this.relieved && this.post && this.getTurf() !== this.post) this.walkTo(this.post, 0, this.moveToDelay + 2);
  }
  /** The hook: it draws back its arm, and whoever is still in the way a second later is fetched */
  override openFire(A: Atom) {
    if (!(A instanceof Living) || cheb(A, this) > 7 || this.relieved) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    const where = A.getTurf();
    this.faceAtom(A);
    this.visibleMessage(`<span class='userdanger'>The Boatswain draws back its arm, and the hook swings out toward ${e(A.name)}!</span>`);
    this.playSound("sound/vm/space/fuel_latch.ogg", 70);
    this.addTimer(() => {
      if (this.stat || this.destroyed || this.relieved || A.destroyed) return;
      if (A.getTurf() !== where || !world.inView(this, A, 8)) return void this.visibleMessage("<span class='warning'>The hook rings on bare deck, and is reeled in.</span>");
      A.applyDamage(9, "brute");
      A.visibleMessage(`<span class='danger'>The hook takes ${e(A.name)} by the harness!</span>`, "<span class='userdanger'>The hook takes you by the harness, and the deck goes past very fast!</span>");
      A.throwAt(this, Math.max(1, cheb(A, this) - 1), 2, this);
    }, 12);
  }
  /** Relieved, and not before time */
  relieve(by: Mob) {
    if (this.relieved || this.stat) return;
    this.relieved = true;
    this.loseTarget();
    this.walk(0);
    this.toggleAi(AIStatus.Off);
    this.density = false;
    this.lightColor = GREEN;
    this.iconState = this.iconLiving = "boatswain_off";
    this.updateIcon();
    this.changed();
    this.playSound("sound/vm/space/alert_clear.ogg", 60);
    tell(this, [
      "<span class='boldnotice'>The Boatswain stops with one arm up. It puts the arm down. It looks at the tag for a long time.</span>",
      "<span class='notice'><b>The Boatswain</b> booms, not very loud, \"YOU HAVE THE WATCH.\"</span>",
      "<span class='notice'><b>The Boatswain</b> booms, \"NOTHING TO REPORT.\" It thinks. \"IT HAS BEEN QUIET.\"</span>",
      "<span class='notice'>It lets itself down on its two great hands, and its lamp goes from yellow to green, and low. You could walk right by it.</span>",
    ], 35, () => {
      const T = this.post ?? this.getTurf();
      this.visibleMessage("<span class='notice'>It opens one hand. It has been keeping something in it.</span>");
      world.spawn("/obj/item/stack/sheet/mineral/diamond", T, { amount: 2 });
      world.spawn("/obj/item/toy/crayon/blue", T, { name: "stub of blue crayon", desc: "For the drawings. It was minding it for somebody." });
    });
    thanked(by, 400, 5, "The Boatswain of the Vigil has been relieved, two hundred years late, and with thanks.");
  }
}
registerType(BOATSWAIN, Boatswain);
