// Hands for hire (a departure, docs/2026-12-21-frontier.md): people out of Candlewick's crew hall, for a ship with more
// posts than crew. A shell-runner keeps her guns fed, a fitter mends what is wrecked and closes what is open, a
// barber-surgeon sees to the hurt, and a guard stands in the way. Each is one person, with a name, a wage and an
// opinion; one who is killed is gone for the round, and the hall remembers whose ship it was on.
//
// They do what a player would, with the ship's own things: shells come out of her racks, and what a fitter uses is paid
// for. They are slower at it than somebody who is trying.
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { findPath } from "../../engine/path";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { prompts } from "../input";
import { Item } from "../../engine/item";
import { BROKEN, type Machinery } from "../machinery/machinery";
import { Living } from "../mobs/living";
import { containingShuttle } from "../shuttle/shuttle";
import { currentSector, inSpace } from "../overmap/overmap";
import { pick, prob } from "../util";
import { shipAccess } from "./access";
import { ShellRack, combatHooks, gunsOf, type ShipGun } from "./combat";
import { FACTIONS, FACTION_IDS, factionOfMob, standings, type FactionId } from "./factions";
import { addInfluence, spend, tellFaction } from "./influence";
import { COOLANT_DRUM, type ShellKind } from "./parts";
import { faultsOf } from "./faults";
import { RodRack, loadRod, plantOf, relight, wontLight } from "./plant";
import { FrontierHand, HAND } from "./rivals";
import { Reactor, SensorArray, ShieldGenerator, machinesOf, note, tellShip, type ShipState } from "./systems";
import { freePad, padsOf } from "./trade";

const ICON = "icons/vm/space/fr_hires";
export const HIRED = `${HAND}/hired`;
/** The most a faction may have on its books */
export const HANDS = 4;
/** Deciseconds between one payday and the next */
const PAYDAY = 6000;
/** Deciseconds for one to come out by launch, and in harbour */
const LAUNCH = 400;
const GANGWAY = 80;
/** What a fitter's plate and wire cost the purse, for each thing closed or mended */
const MATERIALS = 15;

export type Trade = "runner" | "fitter" | "barber" | "guard";
export const TRADES: Record<Trade, { name: string; does: string }> = {
  runner: { name: "Shell-runner", does: "Carries shells from the racks to the guns, and keeps them loaded" },
  fitter: { name: "Fitter", does: "Mends wrecked machines, closes holes in the hull and shores up the frame" },
  barber: { name: "Barber-surgeon", does: "Patches up anyone hurt, aboard or at your heels" },
  guard: { name: "Guard", does: "Sees off boarders, or goes where you go and shoots what you'd rather it did" },
};
interface Person {
  id: string;
  name: string;
  trade: Trade;
  about: string;
  /** Credits to sign on, and every ten minutes after */
  cost: number;
  wage: number;
  /** How quick they are at it, one being usual */
  pace: number;
  health: number;
  vars?: object;
  /** Coming aboard, at work, idle, hurt, and leaving */
  hello: string;
  work: string[];
  idle: string[];
  bye: string;
}
const RIFLE = { ranged: 1, retreatDistance: 2, minimumDistance: 3, rangedCooldownTime: 22, projectiletype: { $type: "/obj/item/projectile/beam/laser" }, projectilesound: "sound/weapons/laser.ogg" };
const SCATTER = { ranged: 1, retreatDistance: null, minimumDistance: 2, rangedCooldownTime: 26, casingtype: { $type: "/obj/item/ammo_casing/shotgun/buckshot" }, projectilesound: "sound/weapons/gunshot.ogg" };
export const PEOPLE: Person[] = [
  { id: "tam", name: "Lucky Tam", trade: "runner", cost: 350, wage: 60, pace: 1, health: 90, about: "Has been on five ships that sank and was ashore for every one.", hello: "Which way's the magazine? And which way's the lifeboat? No reason.", work: ["Shell's up!", "Loaded. Don't thank me, thank the hoist.", "One in the pipe."], idle: ["My lucky number's six. It's how many ships I've been on.", "You've got a good feel, this ship. The last one had a good feel."], bye: "Nothing personal. I've got a feeling." },
  { id: "ottoline", name: "Ottoline Brace", trade: "runner", cost: 600, wage: 110, pace: 1.7, health: 100, about: "Ran shells on a Confederate monitor for twenty years. Deaf in the left ear. Quicker than a hoist.", hello: "WHERE DO YOU WANT ME?", work: ["LOADED!", "SHE'S HOT, MIND YOUR HANDS!", "THAT ONE'S GOT THEIR NAME ON!"], idle: ["WHAT?", "I LIKE IT HERE. IT'S QUIET."], bye: "RIGHT YOU ARE!" },
  { id: "nib", name: "Nib", trade: "runner", cost: 250, wage: 40, pace: 0.7, health: 70, about: "Fifteen, or says so. Wants to be a captain by the end of the month.", hello: "Is that a real one? Can I touch it? Is it loaded? Can I load it?", work: ["I did it! Did you see?", "They're heavier than they look!", "Loaded! I think. Yes!"], idle: ["What does this one do?", "When I'm captain there'll be biscuits.", "I've counted all the rivets in here. Do you want to know?"], bye: "Will you write me a letter that says I was good?" },
  { id: "hask", name: "Hask-of-the-Ninth-Rib", trade: "runner", cost: 450, wage: 80, pace: 1.3, health: 120, about: "Left the Empire's gun decks over a point of theology. Sings while loading.", hello: "I greet your guns. I will greet you also, when they are fed.", work: ["Eat, bronze one.", "It is fed. Point it at somebody worthy.", "A shell is a small sun. Be polite to it."], idle: ["In the Empire every gun has a name. What are yours called? ... I will wait while you think of some.", "The theology? It was about soup."], bye: "Your guns will miss me. They have said so." },

  { id: "quill", name: "Marrow Quill", trade: "fitter", cost: 400, wage: 70, pace: 1, health: 90, about: "Can fix anything, and will tell you who broke it.", hello: "Who wired this? No, don't tell me. I want to be angry at everybody.", work: ["There. It was somebody's fault.", "Mended. Don't touch it. Don't look at it.", "Whoever did that last time should be ashamed. It was me. I'm ashamed."], idle: ["That noise? That's fine. It's when it stops.", "I could make this ship so much better if there weren't people in it."], bye: "It'll hold till I'm off the ramp." },
  { id: "bess", name: "Bess Halloran", trade: "fitter", cost: 700, wage: 120, pace: 1.8, health: 100, about: "Built half the lighters in Candlewick. Charges like it.", hello: "Lovely lines on her. Shame about the state. Give me ten minutes.", work: ["Good as new. Better: I did it.", "Closed. You can breathe in there again.", "That's a proper weld, that is. Frame it."], idle: ["You never hear a ship say thank you, but they do.", "I'd have put the reactor on the other side."], bye: "Look after her. I'll know if you don't." },
  { id: "tock", name: "Tock", trade: "fitter", cost: 550, wage: 60, pace: 1.3, health: 140, about: "A maintenance unit that bought itself at auction. Accepts wages, and doesn't know what for.", hello: "THIS UNIT IS PLEASED TO BE EMPLOYED. THIS UNIT IS PLEASED TO BE ABLE TO SAY SO.", work: ["REPAIR COMPLETE. SATISFACTION: PRESENT.", "THE HOLE IS NO LONGER A HOLE.", "FAULT CLEARED. NO FEELINGS WERE INVOLVED. ONE FEELING WAS INVOLVED."], idle: ["THIS UNIT HAS SAVED ENOUGH CREDITS FOR A HAT.", "QUERY: WHAT DO YOU DO WITH THE CREDITS?"], bye: "GOODBYE. THIS UNIT WILL REMEMBER YOU EXACTLY." },
  { id: "pell", name: "Old Pell", trade: "fitter", cost: 250, wage: 40, pace: 0.65, health: 75, about: "Slow. Very slow. Has never once had to do a job twice.", hello: "No hurry, is there? There's never any hurry.", work: ["There now. That'll see me out.", "Measure twice. Then have a sit down. Then measure.", "Done. What year is it?"], idle: ["I knew a ship like this. She was younger then, too.", "In my day a hole was a hole."], bye: "I'll be off, then. Slowly." },

  { id: "crake", name: "Dr Crake", trade: "barber", cost: 500, wage: 90, pace: 1.4, health: 80, about: "Struck off on three worlds for telling patients the truth.", hello: "Good. Somebody here is going to need me. I'd rather not say who.", work: ["You'll live. I give it a year.", "That will scar. It'll be the most interesting thing about you.", "Hold still. It hurts me less than it hurts you."], idle: ["Do you always breathe like that?", "Statistically, one of us is ill."], bye: "Drink water. Nobody ever does." },
  { id: "maudie", name: "Maudie Fenn", trade: "barber", cost: 350, wage: 60, pace: 1, health: 90, about: "Midwife, barber, and holder of the port's record for arrows removed in one evening.", hello: "Hello, my loves. Who's been in the wars?", work: ["There we are. All the blood on the inside.", "Brave as brave. Have a sweet.", "Up you get, my love."], idle: ["You want feeding, you do.", "I could do something about that fringe while it's quiet."], bye: "Mind how you go, my loves." },
  { id: "sixfold", name: "Sixfold Amity", trade: "barber", cost: 420, wage: 75, pace: 1.2, health: 85, about: "Learned surgery from a book with the last chapter missing. Has been guessing it ever since.", hello: "May I see your hands? Thank you. Those are good hands. Try to keep both.", work: ["That is closed. I believe it was meant to be closed.", "This is as far as the book goes. The rest is me.", "You are well. Please act surprised."], idle: ["If anybody has chapter nineteen, I would pay.", "I hum when I cut. It is a good sign. Mostly."], bye: "If something falls off, it was not me." },
  { id: "wick", name: "Brother Wick", trade: "barber", cost: 250, wage: 40, pace: 0.7, health: 100, about: "Of the Lamp's own order. Heals slowly, by candle, and won't take a tip.", hello: "Peace on this deck. Where is the pain?", work: ["The light finds the way in. I only hold the candle.", "Rest a moment. Even the star rests. No: it doesn't. But you should.", "Whole again."], idle: ["We keep a flame for everybody who goes out. We have never had to be told their names.", "Have you eaten? The Lamp has opinions about that."], bye: "It will be lit for you. Go carefully." },

  { id: "dolorous", name: "Dolorous Finch", trade: "guard", cost: 400, wage: 70, pace: 1, health: 130, vars: RIFLE, about: "A good shot and poor company. Expects the worst, and has so far been right.", hello: "Well, here I am. It won't help.", work: ["That's one. There'll be more.", "I said this would happen.", "They'd have been happier at home."], idle: ["We're all going to be on the news.", "It's too quiet. It was too quiet last time, as well."], bye: "I'd say see you again." },
  { id: "bricks", name: "Two Bricks", trade: "guard", cost: 650, wage: 120, pace: 1, health: 220, vars: SCATTER, about: "Two metres each way. Carries a shotgun as other people carry a pen.", hello: "'Lo.", work: ["Oi.", "No.", "Stay down."], idle: ["...", "Nice boat.", "Hungry."], bye: "'Bye." },
  { id: "vesna", name: "Vesna of the Wall", trade: "guard", cost: 550, wage: 95, pace: 1.2, health: 140, vars: { ...RIFLE, rangedCooldownTime: 15 }, about: "Held a gate on Isenmark for a winter. Doesn't say against what.", hello: "Show me the doors. All of them. Then the door you forgot.", work: ["Down.", "Not this door.", "Next."], idle: ["You sleep with your back to that? Hm.", "It is warm here. I don't trust it."], bye: "Keep your doors shut." },
  { id: "peregrine", name: "Sir Peregrine Holt", trade: "guard", cost: 300, wage: 50, pace: 0.9, health: 110, vars: { attacktext: "runs through", attackSound: "sound/weapons/bladeslice.ogg", meleeDamageLower: 16, meleeDamageUpper: 24 }, about: "Knighted, he says, by a king nobody has heard of, for something he won't go into. Has a sword.", hello: "My blade is yours! Subject to the usual terms, payable in advance.", work: ["Have at you!", "For the ... what's this ship called?", "Yield! Oh. Well, never mind."], idle: ["Did I tell you about the dragon? It was more of a goose.", "A knight never sits. It's the trousers."], bye: "Until honour calls, or you find the money." },
];

defineType(HIRED, HAND, { name: "hired hand", desc: "On the books, for now.", icon: ICON, iconState: "tam", iconLiving: "tam", iconDead: "tam_dead", faction: ["neutral"], turnsPerMove: 8, environmentSmash: 0, attacktext: "thumps", meleeDamageLower: 6, meleeDamageUpper: 10, density: false });
for (const P of PEOPLE) defineType(`${HIRED}/${P.id}`, HIRED, { name: P.name, desc: P.about, iconState: P.id, iconLiving: P.id, iconDead: `${P.id}_dead`, health: P.health, maxHealth: P.health, ...P.vars });

const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

export class HiredHand extends FrontierHand {
  override type = HIRED;
  employer: FactionId = "nanotrasen";
  ship: ShipState | null = null;
  who: Person = PEOPLE[0];
  leader: Mob | null = null;
  /** Told to stand where they are */
  staying = false;
  paid = 0;
  owed = false;
  doing = "Coming aboard";
  private way: Turf[] = [];
  private dest: Turf | null = null;
  private stuck = 0;
  private shell: ShellKind | null = null;
  private busyTill = 0;
  private job: (() => void) | null = null;
  private saidAt = 0;
  override get side(): FactionId {
    return this.employer;
  }
  /** Only a guard goes looking for trouble */
  override handleAutomatedAction(): unknown {
    return this.who.trade === "guard" ? super.handleAutomatedAction() : undefined;
  }
  override handleAutomatedMovement(): unknown {
    if (this.way.length || this.job || this.staying || this.leader || this.target) return undefined;
    // They stretch their legs on the deck, and don't try doors: their card opens all of them, the outer ones too
    if (!prob(12)) return undefined;
    const T = pick([NORTH, SOUTH, EAST, WEST].map((d) => this.getTurf()?.getStep(d)));
    if (T?.isType("/turf/open/floor") && !T.isBlocked() && !T.contents.some((c) => c.isType("/obj/machinery/door")) && containingShuttle(this) === this.ship?.S.shuttle && this.ship.S.shuttle.turfs().includes(T)) this.stepTo(T);
    return true;
  }
  line(from: string[], odds = 100) {
    if (this.stat || world.time < this.saidAt || !prob(odds)) return;
    this.saidAt = world.time + 150;
    this.say(pick(from));
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    out.push(`${e(TRADES[this.who.trade].name)}, signed on with <b style='color:${FACTIONS[this.employer].color}'>${e(FACTIONS[this.employer].theName)}</b>.`);
    if (!this.stat && factionOfMob(user) === this.employer) out.push(`${e(this.doing)}. <span class='notice'>An empty hand, on help intent, to give them orders.</span>`);
    return out;
  }
  override attackHand(user: Mob) {
    if (this.stat || !(user instanceof Living) || user.intent !== Intent.Help || factionOfMob(user) !== this.employer) return super.attackHand(user);
    void this.orders(user);
    return true;
  }
  private async orders(user: Living) {
    const come = "Come with me";
    const stay = "Stay here";
    const back = "Back to work";
    const go = "That will be all, thank you";
    const said = await prompts.choose(user, `${this.name}: ${this.doing}`, [this.leader === user ? "" : come, this.staying ? "" : stay, this.leader || this.staying ? back : "", go].filter(Boolean));
    if (!said || this.stat || this.destroyed || user.stat || user.z !== this.z || cheb(user, this) > 4 || factionOfMob(user) !== this.employer) return;
    if (said === go) return void dismiss(this);
    this.leader = said === come ? user : null;
    this.staying = said === stay;
    this.drop();
    this.doing = said === come ? `With ${user.name}` : said === stay ? "Standing by" : "At work";
    this.visibleMessage(`<span class='notice'>${e(this.name)} nods.</span>`);
  }
  /** Puts down whatever they were about */
  drop() {
    this.way = [];
    this.dest = null;
    this.job = null;
  }
  /** On the way to somewhere. True once they are beside it */
  private reach(A: { x: number; y: number; z: number; getTurf(): Turf | null }, within = 1): boolean {
    const T = A.getTurf();
    const from = this.getTurf();
    if (!T || !from || T.z !== from.z) return false;
    if (cheb(from, T) <= within) {
      this.way = [];
      this.dest = null;
      return true;
    }
    if (this.dest !== T || !this.way.length) {
      // Not again at once, when there was no way last time
      if (this.dest === T && world.time < this.stuck) return false;
      this.dest = T;
      const opts = { minDist: within, maxNodes: 2500, passThrough: (c: Atom) => c.isType("/obj/machinery/door") && (c as unknown as { allowed(m: Mob): boolean }).allowed(this) };
      // By the decks if they can, and over the outside if there is nothing left of the decks
      this.way = findPath(this, from, T, { ...opts, bars: (t) => t.isType("/turf/open/space") }) ?? findPath(this, from, T, opts) ?? [];
      if (!this.way.length) {
        this.stuck = world.time + 100;
        this.noWay.set(A, world.time + 600);
      }
    }
    return false;
  }
  /** Something that takes a while, done standing still */
  private work(seconds: number, doing: string, then: () => void) {
    this.doing = doing;
    this.busyTill = world.time + (seconds * 10) / this.who.pace;
    this.job = then;
  }
  /** Walks: six steps between one turn and the next */
  private walkOn() {
    if (!this.way.length) return;
    for (let i = 0; i < 6; i++) this.addTimer(() => {
      const T = this.way[0];
      if (!T || this.stat || this.pulledBy || (this.target && this.who.trade === "guard")) return;
      if (this.getTurf() === T || (this.stepTo(T) && this.getTurf() === T)) this.way.shift();
      else if (++this.tries > 8) {
        this.tries = 0;
        this.way = [];
      }
    }, 1 + i * 3);
  }
  private tries = 0;
  /** What they have found no way to, and when to look again: there is other work meanwhile */
  private noWay = new WeakMap<object, number>();
  private readonly near = (A: object) => world.time >= (this.noWay.get(A) ?? 0);
  /** Turns spent off the ship with no way back found */
  private outside = 0;

  /** Every two seconds */
  duty() {
    if (this.stat || this.destroyed || !this.loc?.isTurf()) return;
    if (this.job) {
      if (world.time < this.busyTill) return;
      const done = this.job;
      this.job = null;
      done();
      return;
    }
    if (this.who.trade === "guard" && this.target) return;
    if (this.leader && (this.leader.destroyed || this.leader.stat === Stat.Dead || factionOfMob(this.leader) !== this.employer)) {
      this.leader = null;
      this.doing = "Waiting for somebody to say something";
    }
    if (this.who.trade === "barber" && this.heal()) return this.walkOn();
    if (this.leader) {
      if (this.leader.z === this.z && cheb(this.leader, this) > 2) this.reach(this.leader, 2);
      else this.way = [];
      return this.walkOn();
    }
    if (this.staying) return;
    const aboard = this.ship && containingShuttle(this) === this.ship.S.shuttle;
    if (!aboard) {
      this.doing = "Waiting to be taken back aboard";
      // Home, if she is standing by
      const pad = this.ship && padsOf(this.ship)[0];
      if (pad && pad.z === this.z && !this.reach(pad) && ++this.outside > 20 && !world.mobsInView(this, 9).some((M) => M.client)) {
        // There is always a hatch, for somebody who has worked on enough ships
        this.outside = 0;
        this.forceMove(pad.getTurf());
      }
      return this.walkOn();
    }
    this.outside = 0;
    const busy = this.who.trade === "runner" ? this.run() : this.who.trade === "fitter" ? this.fit() : false;
    if (!busy) {
      this.doing = this.who.trade === "guard" ? "On guard" : "Nothing to do";
      this.line(this.who.idle, 1);
    }
    this.walkOn();
  }

  // ---- shells ----
  private run(): boolean {
    const st = this.ship!;
    const wants = (g: ShipGun, k: ShellKind) => !g.wrecked && !g.destroyed && g.loaded.length < g.spec.holds && g.spec.takes.includes(k);
    const guns = gunsOf(st).filter((g) => g.spec.holds && !g.wrecked && g.loaded.length < g.spec.holds);
    if (this.shell) {
      const k = this.shell;
      const G = guns.filter((g) => wants(g, k) && this.near(g)).sort((a, b) => cheb(this, a) - cheb(this, b))[0];
      if (!G) return false;
      this.doing = "Carrying a shell";
      if (this.reach(G)) this.work(3, "Loading", () => {
        if (!this.shell || !wants(G, this.shell) || cheb(this, G) > 1) return;
        G.loaded.push(this.shell);
        this.shell = null;
        G.playSound("sound/items/deconstruct.ogg", 50, true);
        G.updateIcon();
        note(st, `${G.label()[0].toUpperCase()}${G.label().slice(1)} loaded by ${this.name}.`);
        this.line(this.who.work, 45);
      });
      return true;
    }
    if (!guns.length) return false;
    const takes = new Set(guns.flatMap((g) => g.spec.takes));
    const racks = [...world.instancesOf(ShellRack)].filter((r) => !r.destroyed && r.count > 0 && this.near(r) && r.z === this.z && takes.has(r.shells) && containingShuttle(r) === st.S.shuttle);
    // What does most to a hull goes in first, unless her shields are the trouble; nobody asks a runner which
    const R = racks.sort((a, b) => cheb(this, a) - cheb(this, b))[0];
    if (!R) {
      if (world.time >= this.moaned) {
        this.moaned = world.time + 3000;
        note(st, `${this.name}: the racks are empty.`, true);
      }
      return false;
    }
    this.doing = "Fetching a shell";
    if (this.reach(R)) this.work(1.5, "Fetching a shell", () => {
      if (R.destroyed || !R.count || cheb(this, R) > 1) return;
      R.count--;
      this.shell = R.shells;
      R.playSound("sound/items/deconstruct.ogg", 40, true);
      R.updateIcon();
    });
    return true;
  }
  private moaned = 0;

  // ---- mending ----
  private fit(): boolean {
    const st = this.ship!;
    const broken = [...machinesOf(st, Reactor), ...machinesOf(st, ShieldGenerator), ...machinesOf(st, SensorArray), ...gunsOf(st)].filter((m) => this.near(m) && (m.stat & BROKEN || m.objIntegrity < m.maxIntegrity * 0.7)).sort((a, b) => +!!(b.stat & BROKEN) - +!!(a.stat & BROKEN) || cheb(this, a) - cheb(this, b))[0] as Machinery | undefined;
    if (broken) {
      this.doing = `Seeing to ${broken.name}`;
      if (this.reach(broken)) {
        broken.playSound("sound/items/welder2.ogg", 40, true);
        this.work(12, `Mending ${broken.name}`, () => {
          if (broken.destroyed || cheb(this, broken) > 1 || !spend(this.employer, MATERIALS)) return;
          if (broken.stat & BROKEN) note(st, `${this.name} has ${broken.name} answering again.`);
          broken.stat &= ~BROKEN;
          broken.objIntegrity = Math.min(broken.maxIntegrity, Math.max(broken.objIntegrity, broken.maxIntegrity * 0.4) + broken.maxIntegrity * 0.3);
          broken.updateIcon();
          this.line(this.who.work, 60);
        });
      }
      return true;
    }
    // Faults, and a dead rod in the reactor while there is a good one in the rack
    const F = faultsOf(st).filter((x) => this.near(x)).sort((a, b) => +b.worse - +a.worse || cheb(this, a) - cheb(this, b))[0];
    if (F) {
      this.doing = `Seeing to a ${F.kind.name}`;
      if (this.reach(F)) this.work(9, `Seeing to a ${F.kind.name}`, () => {
        if (F.destroyed || cheb(this, F) > 1 || !spend(this.employer, MATERIALS)) return;
        F.mended(this.name);
        this.line(this.who.work, 60);
      });
      return true;
    }
    if (this.keep(st)) return true;
    const scars = [...(open.get(st) ?? [])].map(([t, was]) => ({ t, was, T: at(st, t) })).filter((x) => x.T && x.T.z === this.z);
    for (const x of scars) if (x.T!.type === x.was || x.T!.density) open.get(st)!.delete(x.t);
    const hole = scars.filter((x) => open.get(st)!.has(x.t) && !x.T!.contents.some((c) => c instanceof Living) && this.near(x.T!)).sort((a, b) => cheb(this, a.T!) - cheb(this, b.T!));
    for (const x of hole.slice(0, 3)) {
      this.doing = "Closing the hull";
      if (this.reach(x.T!)) {
        x.T!.playSound("sound/items/welder.ogg", 40, true);
        this.work(4, "Closing the hull", () => {
          const T = at(st, x.t);
          open.get(st)?.delete(x.t);
          if (!T || T.type === x.was || T.density || T.contents.some((c) => c instanceof Living) || !spend(this.employer, MATERIALS)) return;
          T.placeOnTop(null, x.was);
          if (!open.get(st)?.size) {
            note(st, `${this.name} has the hull closed.`);
            this.line(this.who.work);
          }
        });
        return true;
      }
      if (this.way.length) return true;
    }
    // The frame, as far as jacks and bad language will take it
    if (st.hull < st.spec.integrity * 0.75) {
      const M = machinesOf(st, Reactor)[0];
      if (!M) return false;
      this.doing = "Shoring up the frame";
      if (this.reach(M)) this.work(10, "Shoring up the frame", () => {
        if (spend(this.employer, MATERIALS)) st.hull = Math.min(st.spec.integrity * 0.75, st.hull + 3);
      });
      return true;
    }
    return false;
  }

  /** The reactor's housekeeping: rods from the rack, a drum in the tank, and a light if it has gone out */
  private keep(st: ShipState): boolean {
    const P = plantOf(st);
    const R = machinesOf(st, Reactor)[0];
    if (!P || !R || R.stat & BROKEN || !this.near(R)) return false;
    const rack = [...world.instancesOf(RodRack)].find((x) => !x.destroyed && x.z === this.z && containingShuttle(x) === st.S.shuttle && x.held.some((c) => c > 0.3));
    const dead = rack && P.rods.some((r) => (r ?? 0) <= 0.03);
    const dark = !wontLight(st, P);
    const drum = P.coolant < 35 ? [...world.instancesOf(Item)].find((x) => x.type === COOLANT_DRUM && !x.destroyed && x.z === this.z && containingShuttle(x) === st.S.shuttle && x.loc === x.getTurf()) : null;
    if (!dead && !dark && !drum) return false;
    this.doing = "Tending the reactor";
    if (this.reach(R)) this.work(8, "Tending the reactor", () => {
      if (dead) {
        const c = rack!.take();
        const was = c === null ? null : loadRod(P, c);
        if (was !== null) rack!.put(was);
      } else if (drum && !drum.destroyed) {
        drum.qdel();
        P.coolant = Math.min(100, P.coolant + 50);
      }
      relight(st);
      this.line(this.who.work, 60);
    });
    return true;
  }

  // ---- healing ----
  private heal(): boolean {
    const hurt = (L: Living) => L.getBruteLoss() + L.getFireLoss();
    const mine = (L: Living) => L !== this && L.stat !== Stat.Dead && (factionOfMob(L) === this.employer || (L instanceof HiredHand && L.employer === this.employer));
    const near = (this.leader ? [...world.mobsInView(this, 9)] : [...world.mobs].filter((M) => M.z === this.z && cheb(M, this) <= 60 && containingShuttle(M) === this.ship?.S.shuttle)).filter((L): L is Living => L instanceof Living && mine(L));
    const P = near.filter((L) => (L instanceof HiredHand ? L.maxHealth - L.health > 15 : hurt(L) > 12 || L.stat) && this.near(L)).sort((a, b) => +!!b.stat - +!!a.stat || cheb(this, a) - cheb(this, b))[0];
    if (!P) return false;
    this.doing = `Seeing to ${P.name}`;
    if (this.reach(P)) this.work(2.4, `Seeing to ${P.name}`, () => {
      if (P.destroyed || cheb(this, P) > 1) return;
      const fine = !hurt(P) && !P.stat;
      if (P instanceof HiredHand) P.adjustHealth(-10);
      else {
        P.adjustBruteLoss(-5);
        P.adjustFireLoss(-5);
        if (P.stat) P.adjustOxyLoss(-8);
      }
      P.playSound("sound/items/deconstruct.ogg", 15, true);
      if (!fine) this.visibleMessage(`<span class='notice'>${e(this.name)} sees to ${e(P.name)}'s wounds.</span>`);
      this.line(this.who.work, 12);
    });
    return true;
  }

  override death(gibbed = false) {
    const first = this.stat !== Stat.Dead;
    super.death(gibbed);
    if (!first || !this.ship) return;
    lost[this.employer]++;
    gone.add(this.who.id);
    tellFaction(this.employer, `<b>${e(this.name)}</b> is dead. The crew hall will want to know why.`);
    addInfluence(this.employer, -5, "battles", `${this.name} was lost aboard.`);
  }
  override destroy() {
    this.leader = this.ship = null;
    this.drop();
    super.destroy();
  }
}
registerType(HIRED, HiredHand);

// ---- holes: what was there before a shell came through ----
type Tile = ShipState["S"]["shuttle"]["tiles"][number];
let open = new WeakMap<ShipState, Map<Tile, string>>();
const at = (st: ShipState, t: Tile): Turf | null => {
  const [x, y] = st.S.shuttle.worldPos(t);
  return world.turfAt(x, y, st.S.shuttle.z);
};
combatHooks.struck = (st, T) => {
  const m = open.get(st) ?? new Map<Tile, string>();
  open.set(st, m);
  for (const t of st.S.shuttle.tiles) {
    if (m.has(t)) continue;
    const U = at(st, t);
    if (U && cheb(U, T) <= 6 && !U.isType("/turf/open/space")) m.set(t, U.type);
  }
};

// ---- the hall ----
/** Who is ashore and looking, by id */
const ashore = new Set<string>();
/** Dead, for the round */
const gone = new Set<string>();
const lost: Record<FactionId, number> = Object.fromEntries(FACTION_IDS.map((f) => [f, 0])) as never;
/** On their way out by launch */
const coming: Record<FactionId, Set<string>> = Object.fromEntries(FACTION_IDS.map((f) => [f, new Set<string>()])) as never;
let nextIn = 0;
export const hiresOf = (f: FactionId): HiredHand[] => [...world.instancesOf(HiredHand)].filter((H) => !H.destroyed && H.stat !== Stat.Dead && H.employer === f && !!H.ship);
/** The hall charges a crew more for every one of its people they have lost */
const priceFor = (f: FactionId, P: Person) => Math.round((P.cost * (1 + lost[f] * 0.25)) / 10) * 10;

export function startHires() {
  ashore.clear();
  gone.clear();
  open = new WeakMap();
  for (const f of FACTION_IDS) {
    lost[f] = 0;
    coming[f].clear();
  }
  nextIn = world.time + 6000;
  // Two of each trade to begin with
  for (const t of Object.keys(TRADES) as Trade[]) for (let i = 0; i < 2; i++) comeIn(t);
}
function comeIn(trade?: Trade) {
  const taken = new Set([...world.instancesOf(HiredHand)].filter((H) => !H.destroyed && H.ship).map((H) => H.who.id));
  const free = PEOPLE.filter((P) => (!trade || P.trade === trade) && !ashore.has(P.id) && !gone.has(P.id) && !taken.has(P.id) && FACTION_IDS.every((f) => !coming[f].has(P.id)));
  if (free.length) ashore.add(pick(free).id);
}

/** Signs one on for a ship. A sentence when it can't be done */
export function hire(st: ShipState, id: string, user: Mob): string | null {
  const P = PEOPLE.find((x) => x.id === id);
  if (!P || !ashore.has(P.id)) return "Somebody else has taken them on.";
  const f = st.faction;
  if (hiresOf(f).length + coming[f].size >= HANDS) return `The hall won't let one crew have more than ${HANDS} of its people.`;
  if (!padsOf(st).length) return "No working cargo pad aboard for them to land on.";
  const cost = priceFor(f, P);
  if (!spend(f, cost)) return `${P.name} wants ${cost} credits to sign on, and the purse holds ${standings[f].credits}.`;
  ashore.delete(P.id);
  coming[f].add(P.id);
  const harbour = !inSpace(st.S) && currentSector(st.S)?.id === "candlewick";
  note(st, `${P.name} has signed on, ${cost} credits, and is on the way over.`);
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} hired ${P.name} for ${st.spec.name}`);
  land(st, P, harbour ? GANGWAY : LAUNCH);
  return null;
}
function land(st: ShipState, P: Person, wait: number) {
  const pad = padsOf(st)[0];
  if (!pad) return void coming[st.faction].delete(P.id), ashore.add(P.id);
  pad.flash(wait + 20);
  pad.addTimer(() => {
    // Not in the room, or already struck off by a new round
    if (!coming[st.faction].delete(P.id)) return;
    const T = freePad(st) ?? padsOf(st)[0]?.getTurf();
    if (!T) {
      ashore.add(P.id);
      return note(st, `${P.name}: nowhere to set down. Gone back to the hall.`, true);
    }
    world.spawn("/obj/effect/temp_visual/supply_drop", T);
    const H = world.spawn<HiredHand>(`${HIRED}/${P.id}`, T);
    H.who = P;
    H.employer = st.faction;
    H.faction = [st.faction];
    H.ship = st;
    H.paid = world.time;
    H.doing = "At work";
    const card = world.spawn<Item & { access: number[] }>("/obj/item/card/id", H);
    card.access = Object.values(shipAccess(st.faction));
    H.accessCard = card;
    note(st, `${P.name}, ${TRADES[P.trade].name.toLowerCase()}, is aboard.`);
    tellShip(st, `<b>${e(P.name)}</b> steps off a launch and onto the cargo pad.`);
    H.line([P.hello]);
  }, wait);
}
/** Paid off, or walks out: ashore again, once nobody is looking */
export function dismiss(H: HiredHand, why = "") {
  const f = H.employer;
  H.line([H.who.bye]);
  tellFaction(f, `<b>${e(H.name)}</b> has left us${why}.`);
  ashore.add(H.who.id);
  H.ship = null;
  H.leader = null;
  H.staying = true;
  H.doing = "Leaving";
  H.addTimer(() => {
    if (H.destroyed) return;
    H.visibleMessage(`<span class='notice'>${e(H.name)} is collected by a launch.</span>`);
    H.qdel();
  }, 60);
}
export function dismissById(st: ShipState, id: string): string | null {
  const H = hiresOf(st.faction).find((x) => x.who.id === id);
  if (!H) return "They don't work for us.";
  dismiss(H);
  return null;
}

/** Every two seconds */
export function tickHires() {
  for (const H of [...world.instancesOf(HiredHand)]) {
    if (H.destroyed || H.stat === Stat.Dead || !H.ship) continue;
    if (world.time >= H.paid + PAYDAY) {
      H.paid = world.time;
      if (spend(H.employer, H.who.wage)) H.owed = false;
      else if (H.owed) {
        dismiss(H, ", unpaid twice over");
        continue;
      } else {
        H.owed = true;
        tellFaction(H.employer, `There was nothing in the purse to pay <b>${e(H.name)}</b> with. They will wait one more payday.`);
      }
    }
    H.duty();
  }
  if (world.time >= nextIn) {
    nextIn = world.time + 6000;
    if (ashore.size < 10) comeIn();
  }
}

/** What the requisitions console shows */
export const hiresData = (st: ShipState) => ({
  limit: HANDS,
  mine: hiresOf(st.faction).map((H) => ({ id: H.who.id, name: H.name, trade: TRADES[H.who.trade].name, doing: H.doing, ship: H.ship?.spec.name ?? "", health: Math.round((H.health / H.maxHealth) * 100), wage: H.who.wage })),
  coming: [...coming[st.faction]].map((id) => PEOPLE.find((P) => P.id === id)!.name),
  ashore: PEOPLE.filter((P) => ashore.has(P.id)).map((P) => ({ id: P.id, name: P.name, trade: TRADES[P.trade].name, does: TRADES[P.trade].does, about: P.about, cost: priceFor(st.faction, P), wage: P.wage })),
});
