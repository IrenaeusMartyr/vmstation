// The Orion Trail. Ported from machinery/computer/arcade.dm (orion_trail). Get your crew to Orion: manage food
// and fuel, survive raiders, breakdowns, flux, collisions, changelings, black holes and the odd spaceport.
// Emag it for Realism Mode, where the trail fights back
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { BattleArcade, ARCADE_PRIZES } from "./arcade";
import { Computer } from "./computer";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Floor, Space } from "../turfs/turfs";
import { namesFile } from "../strings";
import { messageAdmins } from "../announce";
import { explosion } from "../explosion";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";

const WINTURN = 9;
enum Ev {
  Raiders = "Raiders", Flux = "Interstellar Flux", Illness = "Illness", Breakdown = "Breakdown", Ling = "Changelings?", LingAttack = "Changeling Ambush",
  Malfunction = "Malfunction", Collision = "Collision", Spaceport = "Spaceport", BlackHole = "BlackHole",
}
enum Status { Start = 1, Normal, GameOver, Market }
const EVENTS: [Ev, number][] = [[Ev.Raiders, 3], [Ev.Flux, 1], [Ev.Illness, 3], [Ev.Breakdown, 2], [Ev.Ling, 3], [Ev.Malfunction, 2], [Ev.Collision, 1], [Ev.Spaceport, 2]];
const STOPS = ["Pluto", "Asteroid Belt", "Proxima Centauri", "Dead Space", "Rigel Prime", "Tau Ceti Beta", "Black Hole", "Space Outpost Beta-9", "Orion Prime"];
const BLURBS = [
  "Pluto, long since occupied with long-range sensors and scanners, stands ready to, and indeed continues to probe the far reaches of the galaxy.",
  "At the edge of the Sol system lies a treacherous asteroid belt. Many have been crushed by stray asteroids and misguided judgement.",
  "The nearest star system to Sol, in ages past it stood as a reminder of the boundaries of sub-light travel, now a low-population sanctuary for adventurers and traders.",
  "This region of space is particularly devoid of matter. Such low-density pockets are known to exist, but the vastness of it is astounding.",
  "Rigel Prime, the center of the Rigel system, burns hot, basking its planetary bodies in warmth and radiation.",
  "Tau Ceti Beta has recently become a waypoint for colonists headed towards Orion. There are many ships and makeshift stations in the vicinity.",
  "Sensors indicate that a black hole's gravitational field is affecting the region of space we were headed through. We could stay of course, but risk of being overcome by its gravity, or we could change course to go around, which will take longer.",
  "You have come into range of the first man-made structure in this region of space. It has been constructed not by travellers from Sol, but by colonists from Orion. It stands as a monument to the colonists' success.",
  "You have made it to Orion! Congratulations! Your crew is one of the few to start a new foothold for mankind!",
];
const pickWeight = <T>(l: [T, number][]) => {
  let r = Math.random() * l.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of l) if ((r -= w) <= 0) return v;
  return l[0][0];
};
const rand = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
const englishList = (l: string[]) => (l.length <= 1 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

interface Btn { act: string; label: string; params?: Record<string, unknown> }

export class OrionTrail extends Computer implements UIHost {
  override type = "/obj/machinery/computer/arcade/orion_trail";
  busy = false;
  engine = 0;
  hull = 0;
  electronics = 0;
  food = 80;
  fuel = 60;
  turns = 4;
  alive = 4;
  event: Ev | null = null;
  eventText: string[] = [];
  eventButtons: Btn[] = [];
  canContinueEvent = false;
  settlers = ["Harry", "Larry", "Bob"];
  lingsAboard = 0;
  spaceportRaided = false;
  spaceportFreebie = false;
  lastSpaceportAction = "";
  status = Status.Start;
  uiKind = "textgame";
  uiSize: [number, number] = [420, 560];
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    user?.toChat(`<span class='notice'>You override the cheat code menu and skip to Cheat #${rand(1, 50)}: Realism Mode.</span>`);
    this.name = "The Orion Trail: Realism Edition";
    this.desc = "Learn how our ancestors got to Orion, and try not to die in the process!";
    if (user) this.newGame(user);
    this.emagged = true;
    return true;
  }
  addCrew(specific = "") {
    const n = specific || pick(prob(50) ? namesFile("first_male") : namesFile("first_female"));
    this.settlers.push(n);
    this.alive++;
    return n;
  }
  removeCrew(): string {
    if (!this.settlers.length) return "";
    const n = pick(this.settlers);
    if (this.lingsAboard && prob(40 * this.lingsAboard)) this.lingsAboard = Math.max(0, this.lingsAboard - 1);
    this.settlers = this.settlers.filter((s) => s !== n);
    this.alive--;
    return n;
  }
  newGame(user: Mob) {
    this.settlers = [];
    this.alive = 0;
    for (let i = 0; i < 3; i++) this.addCrew();
    this.addCrew(user.name);
    this.engine = this.hull = this.electronics = 1;
    this.food = 80;
    this.fuel = 60;
    this.turns = 1;
    this.event = null;
    this.status = Status.Normal;
    this.lingsAboard = 0;
    this.spaceportRaided = this.spaceportFreebie = false;
    this.lastSpaceportAction = "";
  }
  stats() {
    return [`<b>Crew:</b> ${escapeHtml(englishList(this.settlers))}`, `<b>Food:</b> ${this.food} | <b>Fuel:</b> ${this.fuel}`, `<b>Engine Parts:</b> ${this.engine} | <b>Hull Panels:</b> ${this.hull} | <b>Electronics:</b> ${this.electronics}`];
  }
  uiData(user: Mob) {
    if (this.status !== Status.Start && this.status !== Status.GameOver && (this.fuel <= 0 || this.food <= 0 || !this.settlers.length)) {
      this.status = Status.GameOver;
      this.event = null;
      this.realismLoss(user);
    }
    if (this.status === Status.GameOver) {
      const lines = ["Like many before you, your crew never made it to Orion, lost to space... <b>Forever</b>."];
      if (!this.settlers.length) lines.push("Your entire crew died, and your ship joins the fleet of ghost-ships littering the galaxy.");
      else {
        if (this.food <= 0) lines.push("You ran out of food and starved.");
        if (this.fuel <= 0) lines.push("You ran out of fuel, and drift, slowly, into a star.");
      }
      return { title: "Game Over", lines, buttons: [{ act: "menu", label: "May They Rest In Peace" }] };
    }
    if (this.event) return { title: this.event === Ev.BlackHole ? "Black Hole" : this.event, lines: this.eventText, buttons: this.eventButtons };
    if (this.status === Status.Normal) {
      const buttons: Btn[] = this.turns === 7 ? [{ act: "pastblack", label: "Go Around" }, { act: "blackhole", label: "Continue" }] : [{ act: "continue", label: "Continue" }];
      buttons.push({ act: "killcrew", label: "Kill a Crewmember" });
      return { title: STOPS[this.turns - 1], lines: [escapeHtml(BLURBS[this.turns - 1]), ...this.stats()], buttons };
    }
    return { title: "The Orion Trail", lines: ["<b>Experience the journey of your ancestors!</b>"], buttons: [{ act: "newgame", label: "New Game" }] };
  }
  /** emagged: losing actually hurts */
  realismLoss(user: Mob) {
    if (!this.emagged || !(user instanceof Living)) return;
    if (this.food <= 0 && user instanceof Human) {
      user.nutrition = 0;
      user.toChat("<span class='userdanger'>Your body instantly contracts to that of one who has not eaten in months. Agonizing cramps seize you as you fall to the floor.</span>");
    }
    if (this.fuel <= 0) {
      user.adjustFireStacks(5);
      user.igniteMob();
      user.toChat("<span class='userdanger'>You feel an immense wave of heat emanate from the arcade machine. Your skin bursts into flames.</span>");
    }
    user.toChat("<span class='userdanger'>You're never going to make it to Orion...</span>");
    user.death();
    this.emagged = false;
    this.status = Status.Start;
    this.name = "The Orion Trail";
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.busy) return false;
    this.busy = true;
    try {
      this.act(user, action, params);
    } finally {
      this.busy = false;
    }
    return true;
  }
  act(user: Mob, action: string, params: Record<string, unknown>) {
    const eat = (mult = 1) => (this.food -= (this.alive + this.lingsAboard) * 2 * mult);
    switch (action) {
      case "continue":
        if (this.status !== Status.Normal || this.event || this.turns === 7) return;
        if (this.turns >= WINTURN) return this.win(user);
        eat();
        this.fuel -= 5;
        if (this.turns === 2 && prob(30)) this.startEvent(Ev.Collision, user);
        else if (prob(75)) {
          let e = pickWeight(EVENTS);
          if (this.lingsAboard && (e === Ev.Ling || prob(55))) e = Ev.LingAttack;
          this.startEvent(e, user);
        }
        this.turns++;
        return;
      case "newgame":
        if (this.status === Status.Start) this.newGame(user);
        return;
      case "menu":
        if (this.status === Status.GameOver) {
          this.status = Status.Start;
          this.event = null;
          this.food = 80;
          this.fuel = 60;
          this.settlers = ["Harry", "Larry", "Bob"];
        }
        return;
      case "slow":
        if (this.event === Ev.Flux) {
          eat();
          this.fuel -= 5;
        }
        this.event = null;
        return;
      case "keepspeed":
        if (this.event === Ev.Flux) {
          if (prob(75)) this.startEvent(Ev.Breakdown, user);
          else this.event = null;
        }
        return;
      case "pastblack":
        if (this.turns === 7) {
          eat(3);
          this.fuel -= 15;
          this.turns++;
          this.event = null;
        }
        return;
      case "blackhole":
        if (this.turns !== 7) return;
        if (prob(75)) {
          this.startEvent(Ev.BlackHole, user);
          if (this.emagged && user instanceof Living) {
            this.playSound("sound/effects/supermatter.ogg", 100, true);
            this.say(`A miniature black hole suddenly appears in front of ${this.name}, devouring ${user.name} alive!`);
            user.stun(200);
            user.gib();
          }
        } else {
          this.event = null;
          this.turns++;
        }
        return;
      case "holedeath":
        if (this.event === Ev.BlackHole) {
          this.status = Status.GameOver;
          this.event = null;
        }
        return;
      case "useengine":
        if (this.event === Ev.Breakdown) (this.engine = Math.max(0, this.engine - 1)), (this.event = null);
        return;
      case "useelec":
        if (this.event === Ev.Malfunction) (this.electronics = Math.max(0, this.electronics - 1)), (this.event = null);
        return;
      case "usehull":
        if (this.event === Ev.Collision) (this.hull = Math.max(0, this.hull - 1)), (this.event = null);
        return;
      case "wait":
        if (this.event === Ev.Breakdown || this.event === Ev.Malfunction || this.event === Ev.Collision) {
          eat(3);
          this.event = null;
        }
        return;
      case "eventclose":
        if (this.canContinueEvent) this.event = null;
        return;
      case "killcrew": {
        if (this.status !== Status.Normal && this.event !== Ev.Ling) return;
        const sheriff = this.removeCrew();
        this.playSound("sound/weapons/gunshot.ogg", 100, true);
        if (!this.settlers.length || this.alive <= 0) {
          this.say(`The last crewmember ${sheriff}, shot themselves, GAME OVER!`);
          if (this.emagged && user instanceof Living) user.death();
          this.status = Status.GameOver;
          this.event = null;
        } else if (this.emagged && user.name === sheriff && user instanceof Living) {
          this.say(`The crew of the ship chose to kill ${user.name}!`);
          user.death();
        }
        if (this.event === Ev.Ling) this.event = null;
        return;
      }
      // ---- spaceport ----
      case "buycrew":
        if (this.status === Status.Market && !this.spaceportRaided && this.food >= 10 && this.fuel >= 10) {
          this.lastSpaceportAction = `You hired ${this.addCrew()} as a new crewmember.`;
          this.fuel -= 10;
          this.food -= 10;
          this.spaceport();
        }
        return;
      case "sellcrew":
        if (this.status === Status.Market && !this.spaceportRaided && this.settlers.length > 1) {
          this.lastSpaceportAction = `You sold your crewmember, ${this.removeCrew()}!`;
          this.fuel += 7;
          this.food += 7;
          this.spaceport();
        }
        return;
      case "leave":
        if (this.status === Status.Market) {
          this.event = null;
          this.status = Status.Normal;
          this.spaceportRaided = this.spaceportFreebie = false;
          this.lastSpaceportAction = "";
        }
        return;
      case "raid": {
        if (this.status !== Status.Market || this.spaceportRaided) return;
        const success = Math.min(15 * this.alive, 100);
        this.spaceportRaided = true;
        let fu: number, fo: number;
        if (prob(success)) {
          fu = rand(5, 15);
          fo = rand(5, 15);
          this.lastSpaceportAction = `You successfully raided the spaceport! You gained ${fu} Fuel and ${fo} Food! (+${fu}FU,+${fo}FO)`;
        } else {
          fu = -rand(5, 15);
          fo = -rand(5, 15);
          this.lastSpaceportAction = `You failed to raid the spaceport! You lost ${-fu} Fuel and ${-fo} Food in your scramble to escape! (${fu}FU,${fo}FO)`;
          if (prob(success * 5)) {
            this.lastSpaceportAction = `You failed to raid the spaceport! You lost ${-fu} Fuel and ${-fo} Food, AND ${this.removeCrew()} in your scramble to escape! (${fu}FI,${fo}FO,-Crew)`;
            if (this.emagged) {
              this.say("WEEWOO! WEEWOO! Spaceport security en route!");
              this.playSound("sound/items/weeoo1.ogg", 100, false);
              const sec = "/mob/living/simple_animal/hostile/syndicate/ranged/smg/orion";
              for (let i = 0; i < 3; i++) if (typeExists(sec)) world.spawn(sec, this.getTurf());
            }
          }
        }
        this.fuel += fu;
        this.food += fo;
        this.spaceport();
        return;
      }
      case "buyparts":
        if (this.status === Status.Market && !this.spaceportRaided && this.fuel > 5) {
          const n = Number(params.part);
          if (n === 1) (this.engine++, (this.lastSpaceportAction = "Bought Engine Parts"));
          else if (n === 2) (this.hull++, (this.lastSpaceportAction = "Bought Hull Plates"));
          else if (n === 3) (this.electronics++, (this.lastSpaceportAction = "Bought Spare Electronics"));
          else return;
          this.fuel -= 5;
          this.spaceport();
        }
        return;
      case "trade":
        if (this.status !== Status.Market || this.spaceportRaided) return;
        if (Number(params.what) === 1 && this.fuel > 5) {
          this.fuel -= 5;
          this.food += 5;
          this.lastSpaceportAction = "Traded Fuel for Food";
        } else if (Number(params.what) === 2 && this.food > 5) {
          this.fuel += 5;
          this.food -= 5;
          this.lastSpaceportAction = "Traded Food for Fuel";
        }
        this.spaceport();
        return;
    }
  }
  /** Original event(): builds the event screen (and for realism mode, makes it hurt) */
  startEvent(e: Ev, user: Mob) {
    this.event = e;
    this.canContinueEvent = false;
    const t: string[] = [];
    const b: Btn[] = [];
    const cont = () => {
      b.push({ act: "eventclose", label: "Continue" });
      this.canContinueEvent = true;
    };
    const fixOrWait = (part: number, act: string) => (part >= 1 ? b.push({ act, label: "Use Part" }, { act: "wait", label: "Wait" }) : b.push({ act: "wait", label: "Wait" }));
    switch (e) {
      case Ev.Raiders:
        t.push("Raiders have come aboard your ship!");
        if (prob(50)) {
          const sf = rand(1, 10), su = rand(1, 10);
          this.food -= sf;
          this.fuel -= su;
          t.push(`They have stolen ${sf} <b>Food</b> and ${su} <b>Fuel</b>.`);
        } else if (prob(10)) t.push(`${escapeHtml(this.removeCrew())} tried to fight back, but was killed.`);
        else t.push("Fortunately, you fended them off without any trouble.");
        cont();
        if (this.emagged && user instanceof Living && prob(50)) {
          user.toChat("<span class='userdanger'>Something strikes you from behind! It hurts like hell and feel like a blunt weapon, but nothing is there...</span>");
          user.adjustBruteLoss(30);
        }
        break;
      case Ev.Flux:
        t.push("This region of space is highly turbulent.", "If we go slowly we may avoid more damage, but if we keep our speed we won't waste supplies.", "What will you do?");
        b.push({ act: "slow", label: "Slow Down" }, { act: "keepspeed", label: "Continue" });
        if (this.emagged && user instanceof Living && prob(75)) {
          user.paralyze(60);
          this.say(`A sudden gust of powerful wind slams ${user.name} into the floor!`);
          user.adjustBruteLoss(25);
        }
        break;
      case Ev.Illness:
        t.push("A deadly illness has been contracted!", `${escapeHtml(this.removeCrew())} was killed by the disease.`);
        cont();
        if (this.emagged && user instanceof Human) {
          const sev = rand(1, 3);
          if (sev >= 2) user.stun(sev === 2 ? 60 : 100);
          if (sev === 3) user.vomit(10);
          user.toChat(`<span class='userdanger'>${["You suddenly feel slightly nauseated.", "You suddenly feel extremely nauseated and hunch over until it passes.", "An overpowering wave of nausea consumes over you."][sev - 1]}</span>`);
        }
        break;
      case Ev.Breakdown:
        t.push("Oh no! The engine has broken down!", "You can repair it with an engine part, or you can make repairs for 3 days.");
        fixOrWait(this.engine, "useengine");
        break;
      case Ev.Malfunction:
        t.push("The ship's systems are malfunctioning!", "You can replace the broken electronics with spares, or you can spend 3 days troubleshooting the AI.");
        fixOrWait(this.electronics, "useelec");
        if (this.emagged) {
          this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} malfunctions, randomizing in-game stats!</span>`);
          if (!this.electronics) {
            this.food = Math.floor(rand(10, 80) / rand(1, 2));
            this.fuel = Math.floor(rand(10, 60) / rand(1, 2));
          }
        }
        break;
      case Ev.Collision:
        t.push("Something hit us! Looks like there's some hull damage.");
        if (prob(25)) {
          const sf = rand(5, 15), su = rand(5, 15);
          this.food -= sf;
          this.fuel -= su;
          t.push(`${sf} <b>Food</b> and ${su} <b>Fuel</b> was vented out into space.`);
        }
        if (prob(10)) t.push(`${escapeHtml(this.removeCrew())} was killed by rapid depressurization.`);
        t.push("You can repair the damage with hull plates, or you can spend the next 3 days welding scrap together.");
        fixOrWait(this.hull, "usehull");
        if (this.emagged && prob(90)) {
          // Realism mode: the floor around the machine goes to space for a moment
          this.playSound("sound/effects/bang.ogg", 100, true);
          const turfs = [...world.turfsInRange(this, 1)].filter((x) => x instanceof Floor && x !== this.getTurf());
          for (const f of turfs) f.scrapeAway();
          this.say(`Something slams into the floor around ${this.name}, exposing it to space!`);
          if (this.hull) this.addTimer(() => {
            for (const x of world.turfsInRange(this, 1)) if (x instanceof Space) x.changeTurf("/turf/open/floor/plating");
            this.say(`A new floor suddenly appears around ${this.name}. What the hell?`);
          }, 10);
        }
        break;
      case Ev.BlackHole:
        t.push("You were swept away into the black hole.");
        b.push({ act: "holedeath", label: "Oh..." });
        this.settlers = [];
        break;
      case Ev.Ling:
        t.push("Strange reports warn of changelings infiltrating crews on trips to Orion...");
        if (this.settlers.length <= 2) {
          t.push("Your crew's chance of reaching Orion is so slim the changelings likely avoided your ship...");
          if (prob(10)) this.lingsAboard = Math.min(this.lingsAboard + 1, 2);
          cont();
        } else {
          if (this.lingsAboard ? prob(20) : prob(70)) this.lingsAboard = Math.min(this.lingsAboard + 1, 2);
          b.push({ act: "killcrew", label: "Kill a Crewmember" }, { act: "eventclose", label: "Risk it" });
          this.canContinueEvent = true;
        }
        break;
      case Ev.LingAttack: {
        if (this.lingsAboard <= 0) {
          t.push("Haha, fooled you, there are no changelings on board!");
          cont();
          break;
        }
        const l1 = this.removeCrew();
        const l2 = this.lingsAboard >= 2 ? this.removeCrew() : "";
        t.push("Changelings among your crew suddenly burst from hiding and attack!", l2 ? `${escapeHtml(l1)} and ${escapeHtml(l2)}'s arms twist and contort into grotesque blades!` : `${escapeHtml(l1)}'s arm twists and contorts into a grotesque blade!`);
        if (prob(this.alive * 20)) {
          if (prob(30 * this.lingsAboard - 5 * this.alive)) {
            const dead = this.removeCrew();
            t.push(pick([`The changeling${l2 ? "s" : ""} bring${l2 ? "" : "s"} down ${dead} and disembowel${l2 ? "" : "s"} them in a spray of gore!`, `${l2 ? pick([l1, l2]) : l1} corners ${dead} and impales them through the stomach!`, `${l2 ? pick([l1, l2]) : l1} decapitates ${dead} in a single cleaving arc!`]));
          } else {
            t.push(`<b>You valiantly fight off the changeling${l2 ? "s" : ""}!</b>`, `<i>Well, it's perfectly good food...</i> You cut the changeling${l2 ? "s" : ""} into meat, gaining <b>${l2 ? 30 : 15}</b> Food!`);
            this.food += l2 ? 30 : 15;
            this.lingsAboard = Math.max(0, this.lingsAboard - (l2 ? 2 : 1));
          }
        } else {
          t.push(`${pick(["Sensing unfavorable odds", "After a failed attack", "Suddenly breaking nerve"])}, the changeling${l2 ? "s" : ""} vanish${l2 ? "" : "es"} into space through the airlocks! You're safe... for now.`);
          this.lingsAboard = Math.max(0, this.lingsAboard - (l2 ? 2 : 1));
        }
        cont();
        break;
      }
      case Ev.Spaceport:
        this.status = Status.Market;
        return this.spaceport();
    }
    this.eventText = t;
    this.eventButtons = b;
  }
  spaceport() {
    this.event = Ev.Spaceport;
    const t: string[] = [];
    const b: Btn[] = [];
    if (this.spaceportRaided) {
      t.push("The spaceport is on high alert! You've been barred from docking by the local authorities after your failed raid.");
      if (this.lastSpaceportAction) t.push(`<b>Last Spaceport Action:</b> ${escapeHtml(this.lastSpaceportAction)}`);
      b.push({ act: "leave", label: "Depart Spaceport" });
    } else {
      t.push("Your jump into the sector yields a spaceport - a lucky find!", "This spaceport is home to travellers who failed to reach Orion, but managed to find a different home...", "Trading terms: FU = Fuel, FO = Food");
      if (this.lastSpaceportAction) t.push(`<b>Last action:</b> ${escapeHtml(this.lastSpaceportAction)}`);
      if (!this.spaceportFreebie && (this.fuel < 20 || this.food < 20)) {
        this.spaceportFreebie = true;
        const big = prob(30);
        const fu = big ? 25 : 10, fo = big ? 25 : 10;
        this.fuel += fu;
        this.food += fo;
        t.push(`The traders of the spaceport take pity on you, and generously give you some free supplies! (+${fu}FU, +${fo}FO)`);
        if (prob(10)) {
          this.addCrew();
          t.push("You also gain a new crewmember!");
        }
      }
      t.push(...this.stats());
      if (this.food >= 10 && this.fuel >= 10) b.push({ act: "buycrew", label: "Hire a New Crewmember (-10FU, -10FO)" });
      if (this.settlers.length > 1) b.push({ act: "sellcrew", label: "Sell Crew for Fuel and Food (+7FU, +7FO)" });
      if (this.fuel > 5) b.push({ act: "buyparts", label: "Buy Engine Parts (-5FU)", params: { part: 1 } }, { act: "buyparts", label: "Buy Hull Plates (-5FU)", params: { part: 2 } }, { act: "buyparts", label: "Buy Spare Electronics (-5FU)", params: { part: 3 } }, { act: "trade", label: "Trade Fuel for Food (-5FU,+5FO)", params: { what: 1 } });
      if (this.food > 5) b.push({ act: "trade", label: "Trade Food for Fuel (+5FU,-5FO)", params: { what: 2 } });
      b.push({ act: "raid", label: "!! Raid Spaceport !!" }, { act: "leave", label: "Depart Spaceport" });
    }
    this.eventText = t;
    this.eventButtons = b;
  }
  win(user: Mob) {
    this.status = Status.Start;
    this.say("Congratulations, you made it to Orion!");
    const t = this.getTurf();
    if (this.emagged) {
      if (t) world.spawn("/obj/item/orion_ship", t);
      messageAdmins(`${user.ckey} made it to Orion on an emagged machine and got an explosive toy ship.`);
      log(LogCategory.Game, `${user.ckey} made it to Orion on an emagged machine and got an explosive toy ship.`);
    } else if (t) {
      const entries = Object.entries(ARCADE_PRIZES).filter(([p]) => typeExists(p));
      let r = Math.random() * entries.reduce((a, [, w]) => a + w, 0);
      const p = entries.find(([, w]) => (r -= w) <= 0)?.[0] ?? entries[0]?.[0];
      if (p) world.spawn(p, t);
    }
    this.emagged = false;
    this.name = "The Orion Trail";
    updateUIs(this);
  }
}

/** The prize for beating Realism Mode. It has a tiny unstable reactor. Guess what happens */
export class OrionShip extends Item {
  override type = "/obj/item/orion_ship";
  active = false;
  override attackSelf(user: Mob) {
    if (this.active) return;
    this.active = true;
    log(LogCategory.Attack, `${user.ckey} primed an orion ship at ${this.x},${this.y},${this.z}`);
    user.toChat(`<span class='warning'>You flip the switch on the underside of ${escapeHtml(this.name)}.</span>`);
    this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} softly beeps and whirs to life!</span>`);
    this.say(`This is ship ID #${rand(1, 1000)} to Orion Port Authority. We're coming in for landing, over.`);
    this.addTimer(() => {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} begins to vibrate...</span>`);
      this.say("Uh, Port? Having some issues with our reactor, could you check it out? Over.");
    }, 20);
    this.addTimer(() => {
      this.say("Oh, God! Code Eight! CODE EIGHT! IT'S GONNA BL-");
      const t = this.getTurf();
      this.addTimer(() => {
        if (t) explosion(t, -1, 1, 3, 6);
        this.qdel();
      }, 3);
    }, 50);
  }
}

/** The plain "random arcade" picks a game when the map loads, like the original (amputation adventure stays in the bin) */
world.events.on("arcadeRoll", (a: BattleArcade) => pickArcade(a));
export function pickArcade(a: BattleArcade) {
  if (a.type !== "/obj/machinery/computer/arcade") return;
  const t = a.getTurf();
  if (!t || prob(50)) return;
  const o = world.spawn("/obj/machinery/computer/arcade/orion_trail", t);
  o.dir = a.dir;
  a.qdel();
}

registerType("/obj/machinery/computer/arcade/orion_trail", OrionTrail);
registerType("/obj/item/orion_ship", OrionShip);
