// machinery/computer/arcade.dm: the arcade machines. A plain "random arcade" becomes Space Villain 2000, the Orion
// Trail or, rarely, Mediborg's Amputation Adventure. Winning vends a prize from the pool; an EMP throws a few out with
// a bang. Emagged, Space Villain is Cuban Pete with a real bomb, and the Orion Trail is Realism Mode, where the trail
// fights back and the prize is a toy ship with a very unstable reactor
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, pathOf, typeExists } from "../../engine/typetree";
import { EMAGGED } from "../../engine/obj";
import { Computer } from "./computer";
import { NOPOWER, BROKEN } from "./machinery";
import { closeUIFor, openUI, updateUIs, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { dismember } from "../mobs/limbs";
import { namesFile } from "../strings";
import { messageAdmins, messageAdminsHtml } from "../announce";
import { adminLookupFlw } from "../admin_links";
import { logBomber } from "../../admin/secrets_logs";
import { areaCoord, keyName } from "../investigate";
import { explosion } from "../explosion";
import { addMoodEvent } from "../mood";
import { log, LogCategory } from "../../log";
import { englishList, pick, pickWeight, prob, rand } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

/** EMP_PROTECT_SELF */
const EMP_PROTECT_SELF = 1;

/** GLOB.arcade_prize_pool */
export const ARCADE_PRIZES: Record<string, number> = {
  "/obj/item/storage/box/snappops": 2,
  "/obj/item/toy/talking/AI": 2,
  "/obj/item/toy/talking/codex_gigas": 2,
  "/obj/item/clothing/under/syndicate/tacticool": 2,
  "/obj/item/toy/sword": 2,
  "/obj/item/toy/gun": 2,
  "/obj/item/gun/ballistic/shotgun/toy/crossbow": 2,
  "/obj/item/storage/box/fakesyndiesuit": 2,
  "/obj/item/storage/crayons": 2,
  "/obj/item/toy/spinningtoy": 2,
  "/obj/item/toy/prize/ripley": 1,
  "/obj/item/toy/prize/fireripley": 1,
  "/obj/item/toy/prize/deathripley": 1,
  "/obj/item/toy/prize/gygax": 1,
  "/obj/item/toy/prize/durand": 1,
  "/obj/item/toy/prize/honk": 1,
  "/obj/item/toy/prize/marauder": 1,
  "/obj/item/toy/prize/seraph": 1,
  "/obj/item/toy/prize/mauler": 1,
  "/obj/item/toy/prize/odysseus": 1,
  "/obj/item/toy/prize/phazon": 1,
  "/obj/item/toy/prize/reticence": 1,
  "/obj/item/toy/cards/deck": 2,
  "/obj/item/toy/nuke": 2,
  "/obj/item/toy/minimeteor": 2,
  "/obj/item/toy/redbutton": 2,
  "/obj/item/toy/talking/owl": 2,
  "/obj/item/toy/talking/griffin": 2,
  "/obj/item/coin/antagtoken": 2,
  "/obj/item/stack/tile/fakespace/loaded": 2,
  "/obj/item/stack/tile/fakepit/loaded": 2,
  "/obj/item/toy/toy_xeno": 2,
  "/obj/item/storage/box/actionfigure": 1,
  "/obj/item/restraints/handcuffs/fake": 2,
  "/obj/item/grenade/chem_grenade/glitter/pink": 1,
  "/obj/item/grenade/chem_grenade/glitter/blue": 1,
  "/obj/item/grenade/chem_grenade/glitter/white": 1,
  "/obj/item/toy/eightball": 2,
  "/obj/item/toy/windupToolbox": 2,
  "/obj/item/toy/clockwork_watch": 2,
  "/obj/item/toy/toy_dagger": 2,
  "/obj/item/extendohand/acme": 1,
  "/obj/item/hot_potato/harmless/toy": 1,
  "/obj/item/card/emagfake": 1,
  "/obj/item/clothing/shoes/wheelys": 2,
  "/obj/item/clothing/shoes/kindleKicks": 2,
  "/obj/item/storage/belt/military/snack": 2,
};

/** The random arcade's odds: a board, and so a game */
const GAME_ODDS: Record<string, number> = {
  "/obj/item/circuitboard/computer/arcade/battle": 49,
  "/obj/item/circuitboard/computer/arcade/orion_trail": 49,
  "/obj/item/circuitboard/computer/arcade/amputation": 2,
};

/** A deciseconds' wait, as sleep() */
const sleep = (A: Atom, ds: number) => new Promise<void>((resolve) => A.addTimer(resolve, ds));

/** /obj/machinery/computer/arcade */
export class Arcade extends Computer implements UIHost {
  override type = "/obj/machinery/computer/arcade";
  uiKind = "browse";
  uiSize: [number, number] = [400, 700];
  prizeOverride: Record<string, number> | null = null;

  override initialize() {
    super.initialize();
    // If it's a generic arcade machine, pick a random arcade circuit board for it and make the new machine
    if (!this.circuit) {
      const thegame = pickWeight(GAME_ODDS)!;
      const buildPath = pathOf(initial(thegame, "buildPath"));
      if (buildPath && typeExists(buildPath)) {
        const M = world.spawn<Computer>(buildPath, this.loc);
        M.dir = this.dir;
      }
      // INITIALIZE_HINT_QDEL
      this.qdel();
      return;
    }
    this.reset();
  }
  /** Reset() */
  reset() {}
  uiData(_user: Mob): { html: string } {
    return { html: "" };
  }
  uiAct(_user: Mob, _action: string, _params: Record<string, unknown>): boolean | Promise<boolean> {
    return false;
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }

  /** prizevend() */
  prizevend(user: Mob) {
    addMoodEvent(user, "arcade", "arcade");
    // 1 in a million
    if (prob(0.0001)) world.spawn("/obj/item/gun/energy/pulse/prize", this);
    if (!this.contents.length) {
      const prizeselect = pickWeight(this.prizeOverride ?? ARCADE_PRIZES);
      if (prizeselect && typeExists(prizeselect)) world.spawn(prizeselect, this);
    }
    if (!this.contents.length) return;
    const thePrize = pick(this.contents);
    this.visibleMessage(`<span class='notice'>${e(this.name)} dispenses ${e(thePrize.name)}!</span>`, "<span class='notice'>You hear a chime and a clunk.</span>");
    thePrize.forceMove(this.getTurf());
  }

  override empAct(severity: number) {
    const protection = super.empAct(severity) as number | void;
    const override = !!this.prizeOverride;
    if (this.stat & (NOPOWER | BROKEN) || (Number(protection) || 0) & EMP_PROTECT_SELF) return protection;
    let numOfPrizes = 0;
    switch (severity) {
      case 1:
        numOfPrizes = rand(1, 4);
        break;
      case 2:
        numOfPrizes = rand(0, 2);
        break;
    }
    for (let i = numOfPrizes; i > 0; i--) {
      const empprize = pickWeight(override ? this.prizeOverride! : ARCADE_PRIZES);
      if (empprize && typeExists(empprize)) world.spawn(empprize, this.loc);
    }
    explosion(this.getTurf(), -1, 0, 1 + numOfPrizes, null, true, false, 1 + numOfPrizes);
    return protection;
  }

  /** The browser's Close link */
  protected close(user: Mob) {
    user.unsetMachine();
    closeUIFor(user, this);
  }
}

// ** BATTLE ** //

/** /obj/machinery/computer/arcade/battle: Space Villain 2000 */
export class BattleArcade extends Arcade {
  override type = "/obj/machinery/computer/arcade/battle";
  override uiSize: [number, number] = [300, 300];
  enemyName = "Space Villain";
  /** Temporary message, for attack messages, etc */
  temp = "Winners don't use space drugs";
  /** Player health/attack points */
  playerHp = 30;
  playerMp = 10;
  /** Enemy health/attack points */
  enemyHp = 45;
  enemyMp = 20;
  gameover = false;
  /** Player cannot attack/heal while set */
  blocked = false;
  turtle = 0;

  override reset() {
    const nameAction = pick(["Defeat ", "Annihilate ", "Save ", "Strike ", "Stop ", "Destroy ", "Robust ", "Romance ", "Pwn ", "Own ", "Ban "]);
    const namePart1 = pick(["the Automatic ", "Farmer ", "Lord ", "Professor ", "the Cuban ", "the Evil ", "the Dread King ", "the Space ", "Lord ", "the Great ", "Duke ", "General "]);
    const namePart2 = pick(["Melonoid", "Murdertron", "Sorcerer", "Ruin", "Jeff", "Ectoplasm", "Crushulon", "Uhangoid", "Vhakoid", "Peteoid", "slime", "Griefer", "ERPer", "Lizard Man", "Unicorn", "Bloopers"]);
    this.enemyName = (namePart1 + namePart2).replaceAll("the ", "");
    this.name = nameAction + namePart1 + namePart2;
  }
  uiTitle() {
    return "Space Villain 2000";
  }
  override uiData(_user: Mob) {
    let dat = "<a href='#' data-act='close'>Close</a>";
    dat += `<center><h4>${this.enemyName}</h4></center>`;
    dat += `<br><center><h3>${this.temp}</h3></center>`;
    dat += `<br><center>Health: ${this.playerHp} | Magic: ${this.playerMp} | Enemy Health: ${this.enemyHp}</center>`;
    if (this.gameover) dat += "<center><b><a href='#' data-act='newgame'>New Game</a>";
    else {
      dat += "<center><b><a href='#' data-act='attack'>Attack</a> | ";
      dat += "<a href='#' data-act='heal'>Heal</a> | ";
      dat += "<a href='#' data-act='charge'>Recharge Power</a>";
    }
    dat += "</b></center>";
    return { html: dat };
  }
  private sfx(s: string) {
    this.playSound(`sound/arcade/${s}.ogg`, 50, true, -3);
  }
  override async uiAct(user: Mob, action: string, _params: Record<string, unknown>): Promise<boolean> {
    if (!this.blocked && !this.gameover) {
      if (action === "attack") {
        this.blocked = true;
        const attackamt = rand(2, 6);
        this.temp = `You attack for ${attackamt} damage!`;
        this.sfx("hit");
        this.updateUIs();
        if (this.turtle > 0) this.turtle--;
        await sleep(this, 10);
        this.enemyHp -= attackamt;
        await this.arcadeAction(user);
      } else if (action === "heal") {
        this.blocked = true;
        const pointamt = rand(1, 3);
        const healamt = rand(6, 8);
        this.temp = `You use ${pointamt} magic to heal for ${healamt} damage!`;
        this.sfx("heal");
        this.updateUIs();
        this.turtle++;
        await sleep(this, 10);
        this.playerMp -= pointamt;
        this.playerHp += healamt;
        this.blocked = true;
        this.updateUIs();
        await this.arcadeAction(user);
      } else if (action === "charge") {
        this.blocked = true;
        const chargeamt = rand(4, 7);
        this.temp = `You regain ${chargeamt} points`;
        this.sfx("mana");
        this.playerMp += chargeamt;
        if (this.turtle > 0) this.turtle--;
        this.updateUIs();
        await sleep(this, 10);
        await this.arcadeAction(user);
      }
    }
    if (action === "close") this.close(user);
    else if (action === "newgame") {
      // Reset everything
      this.temp = "New Round";
      this.playerHp = 30;
      this.playerMp = 10;
      this.enemyHp = 45;
      this.enemyMp = 20;
      this.gameover = false;
      this.turtle = 0;
      if (this.objFlags & EMAGGED) {
        this.reset();
        this.objFlags &= ~EMAGGED;
      }
    }
    world.events.emit("touched", this, user, null);
    return true;
  }
  private updateUIs() {
    updateUIs(this);
  }

  /** arcade_action(): the villain's turn */
  async arcadeAction(user: Mob) {
    if (this.enemyMp <= 0 || this.enemyHp <= 0) {
      if (!this.gameover) {
        this.gameover = true;
        this.temp = `${this.enemyName} has fallen! Rejoice!`;
        this.sfx("win");
        if (this.objFlags & EMAGGED) {
          world.spawn("/obj/effect/spawner/newbomb/timer/syndicate", this.loc);
          world.spawn("/obj/item/clothing/head/collectable/petehat", this.loc);
          messageAdminsHtml(`${adminLookupFlw(user)} has outbombed Cuban Pete and been awarded a bomb.`);
          log(LogCategory.Game, `${keyName(user)} has outbombed Cuban Pete and been awarded a bomb.`);
          this.reset();
          this.objFlags &= ~EMAGGED;
        } else this.prizevend(user);
        SSblackbox.recordFeedback(FeedbackType.NestedTally, "arcade_results", 1, ["win", this.objFlags & EMAGGED ? "emagged" : "normal"]);
      }
    } else if (this.objFlags & EMAGGED && this.turtle >= 4) {
      const boomamt = rand(5, 10);
      this.temp = `${this.enemyName} throws a bomb, exploding you for ${boomamt} damage!`;
      this.sfx("boom");
      this.playerHp -= boomamt;
    } else if (this.enemyMp <= 5 && prob(70)) {
      const stealamt = rand(2, 3);
      this.temp = `${this.enemyName} steals ${stealamt} of your power!`;
      this.sfx("steal");
      this.playerMp -= stealamt;
      this.updateUIs();
      if (this.playerMp <= 0) {
        this.gameover = true;
        await sleep(this, 10);
        this.temp = "You have been drained! GAME OVER";
        this.sfx("lose");
        if (this.objFlags & EMAGGED && user instanceof Living) user.gib();
        SSblackbox.recordFeedback(FeedbackType.NestedTally, "arcade_results", 1, ["loss", "mana", this.objFlags & EMAGGED ? "emagged" : "normal"]);
      }
    } else if (this.enemyHp <= 10 && this.enemyMp > 4) {
      this.temp = `${this.enemyName} heals for 4 health!`;
      this.sfx("heal");
      this.enemyHp += 4;
      this.enemyMp -= 4;
    } else {
      const attackamt = rand(3, 6);
      this.temp = `${this.enemyName} attacks for ${attackamt} damage!`;
      this.sfx("hit");
      this.playerHp -= attackamt;
    }
    if (this.playerMp <= 0 || this.playerHp <= 0) {
      this.gameover = true;
      this.temp = "You have been crushed! GAME OVER";
      this.sfx("lose");
      if (this.objFlags & EMAGGED && user instanceof Living) user.gib();
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "arcade_results", 1, ["loss", "hp", this.objFlags & EMAGGED ? "emagged" : "normal"]);
    }
    this.blocked = false;
  }

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    user?.toChat("<span class='warning'>A mesmerizing Rhumba beat starts playing from the arcade machine's speakers!</span>");
    this.temp = "If you die in the game, you die for real!";
    this.playerHp = 30;
    this.playerMp = 10;
    this.enemyHp = 45;
    this.enemyMp = 20;
    this.gameover = false;
    this.blocked = false;
    this.objFlags |= EMAGGED;
    this.enemyName = "Cuban Pete";
    this.name = "Outbomb Cuban Pete";
    this.updateUIs();
    return true;
  }
}

// *** THE ORION TRAIL ** //

const ORION_TRAIL_WINTURN = 9;

/** The trail's events, by name */
export const enum OrionEvent {
  Raiders = "Raiders",
  Flux = "Interstellar Flux",
  Illness = "Illness",
  Breakdown = "Breakdown",
  Ling = "Changelings?",
  LingAttack = "Changeling Ambush",
  Malfunction = "Malfunction",
  Collision = "Collision",
  Spaceport = "Spaceport",
  BlackHole = "BlackHole",
}

export const enum OrionStatus {
  Start = 1,
  Normal = 2,
  GameOver = 3,
  Market = 4,
}

const ORION_NAME = "The Orion Trail";
const ORION_DESC = "Learn how our ancestors got to Orion, and have fun in the process!";

/** /obj/machinery/computer/arcade/orion_trail */
export class OrionTrail extends Arcade {
  override type = "/obj/machinery/computer/arcade/orion_trail";
  /** prevent clickspam that allowed people to ~speedrun~ the game. */
  busy = false;
  engine = 0;
  hull = 0;
  electronics = 0;
  food = 80;
  fuel = 60;
  turns = 4;
  alive = 4;
  eventdat: string | null = null;
  event: string | null = null;
  settlers: string[] = ["Harry", "Larry", "Bob"];
  events: Record<string, number> = {
    [OrionEvent.Raiders]: 3,
    [OrionEvent.Flux]: 1,
    [OrionEvent.Illness]: 3,
    [OrionEvent.Breakdown]: 2,
    [OrionEvent.Ling]: 3,
    [OrionEvent.Malfunction]: 2,
    [OrionEvent.Collision]: 1,
    [OrionEvent.Spaceport]: 2,
  };
  stops: string[] = [];
  stopblurbs: string[] = [];
  lingsAboard = 0;
  spaceportRaided = 0;
  spaceportFreebie = 0;
  lastSpaceportAction = "";
  gameStatus = OrionStatus.Start;
  canContinueEvent = 0;

  override reset() {
    // Sets up the main trail
    this.stops = ["Pluto", "Asteroid Belt", "Proxima Centauri", "Dead Space", "Rigel Prime", "Tau Ceti Beta", "Black Hole", "Space Outpost Beta-9", "Orion Prime"];
    this.stopblurbs = [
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
  }
  uiTitle() {
    return "The Orion Trail";
  }

  /** newgame() */
  newgame(usr: Mob | null) {
    // Set names of settlers in crew
    this.settlers = [];
    for (let i = 1; i <= 3; i++) this.addCrewmember();
    this.addCrewmember(usr ? usr.name : "");
    // Re-set items to defaults
    this.engine = 1;
    this.hull = 1;
    this.electronics = 1;
    this.food = 80;
    this.fuel = 60;
    this.alive = 4;
    this.turns = 1;
    this.event = null;
    this.gameStatus = OrionStatus.Normal;
    this.lingsAboard = 0;
    // spaceport junk
    this.spaceportRaided = 0;
    this.spaceportFreebie = 0;
    this.lastSpaceportAction = "";
  }

  override uiData(user: Mob) {
    const a = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    if (this.fuel <= 0 || this.food <= 0 || this.settlers.length === 0) {
      this.gameStatus = OrionStatus.GameOver;
      this.event = null;
    }
    let dat = "";
    if (this.gameStatus === OrionStatus.GameOver) {
      dat = "<center><h1>Game Over</h1></center>";
      dat += "Like many before you, your crew never made it to Orion, lost to space... <br><b>Forever</b>.";
      if (!this.settlers.length) dat += "<br>Your entire crew died, and your ship joins the fleet of ghost-ships littering the galaxy.";
      else {
        if (this.food <= 0) {
          dat += "<br>You ran out of food and starved.";
          if (this.objFlags & EMAGGED) {
            // yeah you pretty hongry
            (user as Mob & { setNutrition?(n: number): void }).setNutrition?.(0);
            user.toChat("<span class='userdanger'>Your body instantly contracts to that of one who has not eaten in months. Agonizing cramps seize you as you fall to the floor.</span>");
          }
        }
        if (this.fuel <= 0) {
          dat += "<br>You ran out of fuel, and drift, slowly, into a star.";
          if (this.objFlags & EMAGGED && user instanceof Living) {
            user.adjustFireStacks(5);
            // flew into a star, so you're on fire
            user.igniteMob();
            user.toChat("<span class='userdanger'>You feel an immense wave of heat emanate from the arcade machine. Your skin bursts into flames.</span>");
          }
        }
      }
      if (this.objFlags & EMAGGED) {
        user.toChat("<span class='userdanger'>You're never going to make it to Orion...</span>");
        user.death();
        // removes the emagged status after you lose
        this.objFlags &= ~EMAGGED;
        this.gameStatus = OrionStatus.Start;
        this.name = ORION_NAME;
        this.desc = ORION_DESC;
      }
      dat += `<P ALIGN=Right>${a("menu", "May They Rest In Peace")}</P>`;
    } else if (this.event) dat = this.eventdat ?? "";
    else if (this.gameStatus === OrionStatus.Normal) {
      const title = this.stops[this.turns - 1];
      const subtext = this.stopblurbs[this.turns - 1];
      dat = `<center><h1>${title}</h1></center>`;
      dat += subtext;
      dat += "<h3><b>Crew:</b></h3>";
      dat += e(englishList(this.settlers));
      dat += `<br><b>Food: </b>${this.food} | <b>Fuel: </b>${this.fuel}`;
      dat += `<br><b>Engine Parts: </b>${this.engine} | <b>Hull Panels: </b>${this.hull} | <b>Electronics: </b>${this.electronics}`;
      if (this.turns === 7) dat += `<P ALIGN=Right>${a("pastblack", "Go Around")} ${a("blackhole", "Continue")}</P>`;
      else dat += `<P ALIGN=Right>${a("continue", "Continue")}</P>`;
      dat += `<P ALIGN=Right>${a("killcrew", "Kill a Crewmember")}</P>`;
      dat += `<P ALIGN=Right>${a("close", "Close")}</P>`;
    } else {
      dat = "<center><h2>The Orion Trail</h2></center>";
      dat += "<br><center><h3>Experience the journey of your ancestors!</h3></center><br><br>";
      dat += `<center><b>${a("newgame", "New Game")}</b></center>`;
      dat += `<P ALIGN=Right>${a("close", "Close")}</P>`;
    }
    return { html: dat };
  }

  override async uiAct(usr: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (action === "close") this.close(usr);
    if (this.busy) return false;
    this.busy = true;
    try {
      await this.topic(usr, action, params);
    } finally {
      world.events.emit("touched", this, usr, null);
      this.busy = false;
    }
    return true;
  }

  private async topic(usr: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      // Continue your travels
      case "continue": {
        if (this.gameStatus === OrionStatus.Normal && !this.event && this.turns !== 7) {
          if (this.turns >= ORION_TRAIL_WINTURN) this.win(usr);
          else {
            this.food -= (this.alive + this.lingsAboard) * 2;
            this.fuel -= 5;
            if (this.turns === 2 && prob(30)) {
              this.event = OrionEvent.Collision;
              this.runEvent();
            } else if (prob(75)) {
              this.event = pickWeight(this.events);
              if (this.lingsAboard && (this.event === OrionEvent.Ling || prob(55))) this.event = OrionEvent.LingAttack;
              this.runEvent();
            }
            this.turns += 1;
          }
        }
        if (this.objFlags & EMAGGED) await this.realism(usr);
        break;
      }
      // Reset everything
      case "newgame":
        if (this.gameStatus === OrionStatus.Start) this.newgame(usr);
        break;
      // back to the main menu
      case "menu":
        if (this.gameStatus === OrionStatus.GameOver) {
          this.gameStatus = OrionStatus.Start;
          this.event = null;
          this.food = 80;
          this.fuel = 60;
          this.settlers = ["Harry", "Larry", "Bob"];
        }
        break;
      // slow down
      case "slow":
        if (this.event === OrionEvent.Flux) {
          this.food -= (this.alive + this.lingsAboard) * 2;
          this.fuel -= 5;
        }
        this.event = null;
        break;
      case "pastblack":
        if (this.turns === 7) {
          this.food -= (this.alive + this.lingsAboard) * 2 * 3;
          this.fuel -= 15;
          this.turns += 1;
          this.event = null;
        }
        break;
      // use parts
      case "useengine":
        if (this.event === OrionEvent.Breakdown) {
          this.engine = Math.max(0, this.engine - 1);
          this.event = null;
        }
        break;
      case "useelec":
        if (this.event === OrionEvent.Malfunction) {
          this.electronics = Math.max(0, this.electronics - 1);
          this.event = null;
        }
        break;
      case "usehull":
        if (this.event === OrionEvent.Collision) {
          this.hull = Math.max(0, this.hull - 1);
          this.event = null;
        }
        break;
      // wait 3 days
      case "wait":
        if (this.event === OrionEvent.Breakdown || this.event === OrionEvent.Malfunction || this.event === OrionEvent.Collision) {
          this.food -= (this.alive + this.lingsAboard) * 2 * 3;
          this.event = null;
        }
        break;
      // keep speed
      case "keepspeed":
        if (this.event === OrionEvent.Flux) {
          if (prob(75)) {
            this.event = OrionEvent.Breakdown;
            this.runEvent();
          } else this.event = null;
        }
        break;
      // keep speed past a black hole
      case "blackhole":
        if (this.turns === 7) {
          if (prob(75)) {
            this.event = OrionEvent.BlackHole;
            this.runEvent();
            if (this.objFlags & EMAGGED) {
              this.playSound("sound/effects/supermatter.ogg", 100, true);
              this.say(`A miniature black hole suddenly appears in front of ${this.name}, devouring ${usr.name} alive!`);
              // you can't run :^)
              if (usr instanceof Living) usr.stun(200, true);
              const S = world.spawn<Atom>("/obj/singularity/academy", usr.loc);
              this.addTimer(() => this.say(`${S.name} winks out, just as suddenly as it appeared.`), 50);
              S.addTimer(() => S.qdel(), 50);
            }
          } else {
            this.event = null;
            this.turns += 1;
          }
        }
        break;
      case "holedeath":
        if (this.event === OrionEvent.BlackHole) {
          this.gameStatus = OrionStatus.GameOver;
          this.event = null;
        }
        break;
      // end an event
      case "eventclose":
        if (this.canContinueEvent) this.event = null;
        break;
      // shoot a crewmember
      case "killcrew":
        if (this.gameStatus === OrionStatus.Normal || this.event === OrionEvent.Ling) {
          // I shot the sheriff
          const sheriff = this.removeCrewmember();
          this.playSound("sound/weapons/gunshot.ogg", 100, true);
          if (this.settlers.length === 0 || this.alive === 0) {
            this.say(`The last crewmember ${sheriff}, shot themselves, GAME OVER!`);
            if (this.objFlags & EMAGGED) {
              usr.death(false);
              // only the emag's own bit is kept
              this.objFlags &= EMAGGED;
            }
            this.gameStatus = OrionStatus.GameOver;
            this.event = null;
          } else if (this.objFlags & EMAGGED && usr.name === sheriff) {
            this.say(`The crew of the ship chose to kill ${usr.name}!`);
            usr.death(false);
          }
          // only ends the ORION_TRAIL_LING event, since you can do this action in multiple places
          if (this.event === OrionEvent.Ling) this.event = null;
        }
        break;

      // Spaceport specific interactions: most don't reset the event (it's a shop, you leave when you want to), and
      // they run the event again to regenerate its page
      case "buycrew":
        if (this.gameStatus === OrionStatus.Market && !this.spaceportRaided && this.food >= 10 && this.fuel >= 10) {
          const bought = this.addCrewmember();
          this.lastSpaceportAction = `You hired ${bought} as a new crewmember.`;
          this.fuel -= 10;
          this.food -= 10;
          this.runEvent();
        }
        break;
      case "sellcrew":
        if (this.gameStatus === OrionStatus.Market && !this.spaceportRaided && this.settlers.length > 1) {
          const sold = this.removeCrewmember();
          this.lastSpaceportAction = `You sold your crewmember, ${sold}!`;
          this.fuel += 7;
          this.food += 7;
          this.runEvent();
        }
        break;
      case "leave_spaceport":
        if (this.gameStatus === OrionStatus.Market) {
          this.event = null;
          this.gameStatus = OrionStatus.Normal;
          this.spaceportRaided = 0;
          this.spaceportFreebie = 0;
          this.lastSpaceportAction = "";
        }
        break;
      case "raid_spaceport":
        if (this.gameStatus === OrionStatus.Market && !this.spaceportRaided) {
          // default crew (4) have a 60% chance
          const success = Math.min(15 * this.alive, 100);
          this.spaceportRaided = 1;
          let FU = 0;
          let FO = 0;
          if (prob(success)) {
            FU = rand(5, 15);
            FO = rand(5, 15);
            this.lastSpaceportAction = `You successfully raided the spaceport! You gained ${FU} Fuel and ${FO} Food! (+${FU}FU,+${FO}FO)`;
          } else {
            FU = rand(-15, -5);
            FO = rand(-15, -5);
            this.lastSpaceportAction = `You failed to raid the spaceport! You lost ${FU * -1} Fuel and ${FO * -1} Food in your scramble to escape! (${FU}FU,${FO}FO)`;
            // your chance of lose a crewmember is 1/2 your chance of success; this makes higher % failures hurt more,
            // don't get cocky space cowboy!
            if (prob(success * 5)) {
              const lostCrew = this.removeCrewmember();
              this.lastSpaceportAction = `You failed to raid the spaceport! You lost ${FU * -1} Fuel and ${FO * -1} Food, AND ${lostCrew} in your scramble to escape! (${FU}FI,${FO}FO,-Crew)`;
              if (this.objFlags & EMAGGED) {
                this.say("WEEWOO! WEEWOO! Spaceport security en route!");
                this.playSound("sound/items/weeoo1.ogg", 100, false);
                for (let i = 0; i <= 3; i++) {
                  const O = world.spawn<Atom & { target?: Atom | null }>("/mob/living/simple_animal/hostile/syndicate/ranged/smg/orion", this.getTurf());
                  O.target = usr;
                }
              }
            }
          }
          this.fuel += FU;
          this.food += FO;
          this.runEvent();
        }
        break;
      case "buyparts":
        if (this.gameStatus === OrionStatus.Market && !this.spaceportRaided && this.fuel > 5) {
          switch (Number(params.buyparts)) {
            case 1:
              this.engine++;
              this.lastSpaceportAction = "Bought Engine Parts";
              break;
            case 2:
              this.hull++;
              this.lastSpaceportAction = "Bought Hull Plates";
              break;
            case 3:
              this.electronics++;
              this.lastSpaceportAction = "Bought Spare Electronics";
              break;
          }
          // they all cost 5
          this.fuel -= 5;
          this.runEvent();
        }
        break;
      case "trade":
        if (this.gameStatus === OrionStatus.Market && !this.spaceportRaided) {
          switch (Number(params.trade)) {
            case 1:
              if (this.fuel > 5) {
                this.fuel -= 5;
                this.food += 5;
                this.lastSpaceportAction = "Traded Fuel for Food";
                this.runEvent();
              }
              break;
            case 2:
              if (this.food > 5) {
                this.fuel += 5;
                this.food -= 5;
                this.lastSpaceportAction = "Traded Food for Fuel";
                this.runEvent();
              }
              break;
          }
        }
        break;
    }
  }

  /** Realism Mode: the event the continue landed on happens to the player too */
  private async realism(usr: Mob) {
    const M = usr as Mob & Partial<Carbon>;
    switch (this.event) {
      case OrionEvent.Raiders:
        if (prob(50)) {
          usr.toChat("<span class='userdanger'>You hear battle shouts. The tramping of boots on cold metal. Screams of agony. The rush of venting air. Are you going insane?</span>");
          if (usr instanceof Living) usr.hallucination += 30;
        } else {
          usr.toChat("<span class='userdanger'>Something strikes you from behind! It hurts like hell and feel like a blunt weapon, but nothing is there...</span>");
          if (usr instanceof Living) usr.takeBodypartDamage(30);
          this.playSound("sound/weapons/genhit2.ogg", 100, true);
        }
        break;
      case OrionEvent.Illness: {
        // pray to RNGesus. PRAY, PIGS
        const severity = rand(1, 3);
        if (severity === 1) usr.toChat("<span class='userdanger'>You suddenly feel slightly nauseated.</span>");
        if (severity === 2) {
          usr.toChat("<span class='userdanger'>You suddenly feel extremely nauseated and hunch over until it passes.</span>");
          if (usr instanceof Living) usr.stun(60);
        }
        // you didn't pray hard enough
        if (severity >= 3) {
          usr.toChat("<span class='warning'>An overpowering wave of nausea consumes over you. You hunch over, your stomach's contents preparing for a spectacular exit.</span>");
          if (usr instanceof Living) usr.stun(100);
          await sleep(this, 30);
          M.vomit?.(10, false, true, 5);
        }
        break;
      }
      case OrionEvent.Flux:
        if (prob(75)) {
          if (usr instanceof Living) usr.paralyze(60);
          this.say(`A sudden gust of powerful wind slams ${usr.name} into the floor!`);
          if (usr instanceof Living) usr.takeBodypartDamage(25);
          this.playSound("sound/weapons/genhit.ogg", 100, true);
        } else usr.toChat("<span class='userdanger'>A violent gale blows past you, and you barely manage to stay standing!</span>");
        break;
      // by far the most damaging event
      case OrionEvent.Collision:
        if (prob(90)) {
          this.playSound("sound/effects/bang.ogg", 100, true);
          for (const F of this.orange1()) if (F.isType("/turf/open/floor")) F.scrapeAway();
          this.say(`Something slams into the floor around ${this.name}, exposing it to space!`);
          if (this.hull) {
            await sleep(this, 10);
            this.say(`A new floor suddenly appears around ${this.name}. What the hell?`);
            this.playSound("sound/weapons/genhit.ogg", 100, true);
            for (const T of this.orange1()) if (T.isType("/turf/open/space")) T.placeOnTop("/turf/open/floor/plating");
          }
        } else {
          this.say(`Something slams into the floor around ${this.name} - luckily, it didn't get through!`);
          this.playSound("sound/effects/bang.ogg", 50, true);
        }
        break;
      case OrionEvent.Malfunction: {
        this.playSound("sound/effects/empulse.ogg", 50, true);
        this.visibleMessage(`<span class='danger'>${e(this.name)} malfunctions, randomizing in-game stats!</span>`);
        const oldfood = this.food;
        const oldfuel = this.fuel;
        this.food = rand(10, 80) / rand(1, 2);
        this.fuel = rand(10, 60) / rand(1, 2);
        if (this.electronics) {
          await sleep(this, 10);
          if (oldfuel > this.fuel && oldfood > this.food) this.audibleMessage(`<span class='danger'>${e(this.name)} lets out a somehow reassuring chime.</span>`);
          else if (oldfuel < this.fuel || oldfood < this.food) this.audibleMessage(`<span class='danger'>${e(this.name)} lets out a somehow ominous chime.</span>`);
          this.food = oldfood;
          this.fuel = oldfuel;
          this.playSound("sound/machines/chime.ogg", 50, true);
        }
        break;
      }
    }
  }

  /** The turfs of orange(1, src) */
  private orange1() {
    const here = this.getTurf();
    if (!here) return [];
    return [...world.turfsInRange(here, 1)].filter((T) => T !== here);
  }

  /** event(): the page for what's happening now */
  runEvent() {
    const a = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    const close = `<P ALIGN=Right>${a("close", "Close")}</P>`;
    let eventdat = `<center><h1>${this.event}</h1></center>`;
    this.canContinueEvent = 0;
    switch (this.event) {
      case OrionEvent.Raiders:
        eventdat += "Raiders have come aboard your ship!";
        if (prob(50)) {
          const sfood = rand(1, 10);
          const sfuel = rand(1, 10);
          this.food -= sfood;
          this.fuel -= sfuel;
          eventdat += `<br>They have stolen ${sfood} <b>Food</b> and ${sfuel} <b>Fuel</b>.`;
        } else if (prob(10)) {
          const deadname = this.removeCrewmember();
          eventdat += `<br>${e(deadname)} tried to fight back, but was killed.`;
        } else eventdat += "<br>Fortunately, you fended them off without any trouble.";
        eventdat += `<P ALIGN=Right>${a("eventclose", "Continue")}</P>`;
        eventdat += close;
        this.canContinueEvent = 1;
        break;
      case OrionEvent.Flux:
        eventdat += "This region of space is highly turbulent. <br>If we go slowly we may avoid more damage, but if we keep our speed we won't waste supplies.";
        eventdat += "<br>What will you do?";
        eventdat += `<P ALIGN=Right>${a("slow", "Slow Down")} ${a("keepspeed", "Continue")}</P>`;
        eventdat += close;
        break;
      case OrionEvent.Illness: {
        eventdat += "A deadly illness has been contracted!";
        const deadname = this.removeCrewmember();
        eventdat += `<br>${e(deadname)} was killed by the disease.`;
        eventdat += `<P ALIGN=Right>${a("eventclose", "Continue")}</P>`;
        eventdat += close;
        this.canContinueEvent = 1;
        break;
      }
      case OrionEvent.Breakdown:
        eventdat += "Oh no! The engine has broken down!";
        eventdat += "<br>You can repair it with an engine part, or you can make repairs for 3 days.";
        if (this.engine >= 1) eventdat += `<P ALIGN=Right>${a("useengine", "Use Part")}${a("wait", "Wait")}</P>`;
        else eventdat += `<P ALIGN=Right>${a("wait", "Wait")}</P>`;
        eventdat += close;
        break;
      case OrionEvent.Malfunction:
        eventdat += "The ship's systems are malfunctioning!";
        eventdat += "<br>You can replace the broken electronics with spares, or you can spend 3 days troubleshooting the AI.";
        if (this.electronics >= 1) eventdat += `<P ALIGN=Right>${a("useelec", "Use Part")}${a("wait", "Wait")}</P>`;
        else eventdat += `<P ALIGN=Right>${a("wait", "Wait")}</P>`;
        eventdat += close;
        break;
      case OrionEvent.Collision:
        eventdat += "Something hit us! Looks like there's some hull damage.";
        if (prob(25)) {
          const sfood = rand(5, 15);
          const sfuel = rand(5, 15);
          this.food -= sfood;
          this.fuel -= sfuel;
          eventdat += `<br>${sfood} <b>Food</b> and ${sfuel} <b>Fuel</b> was vented out into space.`;
        }
        if (prob(10)) {
          const deadname = this.removeCrewmember();
          eventdat += `<br>${e(deadname)} was killed by rapid depressurization.`;
        }
        eventdat += "<br>You can repair the damage with hull plates, or you can spend the next 3 days welding scrap together.";
        if (this.hull >= 1) eventdat += `<P ALIGN=Right>${a("usehull", "Use Part")}${a("wait", "Wait")}</P>`;
        else eventdat += `<P ALIGN=Right>${a("wait", "Wait")}</P>`;
        eventdat += close;
        break;
      case OrionEvent.BlackHole:
        eventdat += "You were swept away into the black hole.";
        eventdat += `<P ALIGN=Right>${a("holedeath", "Oh...")}</P>`;
        eventdat += close;
        this.settlers = [];
        break;
      case OrionEvent.Ling:
        eventdat += "Strange reports warn of changelings infiltrating crews on trips to Orion...";
        if (this.settlers.length <= 2) {
          eventdat += "<br>Your crew's chance of reaching Orion is so slim the changelings likely avoided your ship...";
          eventdat += `<P ALIGN=Right>${a("eventclose", "Continue")}</P>`;
          eventdat += close;
          // "likely", I didn't say it was guaranteed!
          if (prob(10)) this.lingsAboard = Math.min(this.lingsAboard + 1, 2);
        } else {
          // less likely to stack lings
          if (this.lingsAboard) {
            if (prob(20)) this.lingsAboard = Math.min(this.lingsAboard + 1, 2);
          } else if (prob(70)) this.lingsAboard = Math.min(this.lingsAboard + 1, 2);
          eventdat += `<P ALIGN=Right>${a("killcrew", "Kill a Crewmember")}</P>`;
          eventdat += `<P ALIGN=Right>${a("eventclose", "Risk it")}</P>`;
          eventdat += close;
        }
        this.canContinueEvent = 1;
        break;
      case OrionEvent.LingAttack:
        // shouldn't trigger, but hey.
        if (this.lingsAboard <= 0) {
          eventdat += "Haha, fooled you, there are no changelings on board!";
          eventdat += "<br>(You should report this to a coder :S)";
        } else {
          const ling1 = this.removeCrewmember();
          let ling2 = "";
          if (this.lingsAboard >= 2) ling2 = this.removeCrewmember();
          eventdat += "Changelings among your crew suddenly burst from hiding and attack!";
          if (ling2) eventdat += `<br>${e(ling1)} and ${e(ling2)}'s arms twist and contort into grotesque blades!`;
          else eventdat += `<br>${e(ling1)}'s arm twists and contorts into a grotesque blade!`;
          const chance2attack = this.alive * 20;
          if (prob(chance2attack)) {
            // eg: 30*2-(10) = 50%, 2 lings, 2 crew is 50% chance
            const chancetokill = 30 * this.lingsAboard - 5 * this.alive;
            if (prob(chancetokill)) {
              const deadguy = this.removeCrewmember();
              const killer = ling2 ? pick([ling1, ling2]) : ling1;
              const murderText = pick([
                `The changeling${ling2 ? "s" : ""} bring${ling2 ? "" : "s"} down ${deadguy} and disembowel${ling2 ? "" : "s"} them in a spray of gore!`,
                `${killer} corners ${deadguy} and impales them through the stomach!`,
                `${killer} decapitates ${deadguy} in a single cleaving arc!`,
              ]);
              eventdat += `<br>${e(murderText)}`;
            } else {
              eventdat += `<br><br><b>You valiantly fight off the changeling${ling2 ? "s" : ""}!</b>`;
              if (ling2) {
                this.food += 30;
                this.lingsAboard = Math.max(0, this.lingsAboard - 2);
              } else {
                this.food += 15;
                this.lingsAboard = Math.max(0, this.lingsAboard - 1);
              }
              eventdat += `<br><i>Well, it's perfectly good food...</i><br>You cut the changeling${ling2 ? "s" : ""} into meat, gaining <b>${ling2 ? "30" : "15"}</b> Food!`;
            }
          } else {
            eventdat += `<br><br>${pick(["Sensing unfavorable odds", "After a failed attack", "Suddenly breaking nerve"])}, the changeling${ling2 ? "s" : ""} vanish${ling2 ? "" : "es"} into space through the airlocks! You're safe... for now.`;
            if (ling2) this.lingsAboard = Math.max(0, this.lingsAboard - 2);
            else this.lingsAboard = Math.max(0, this.lingsAboard - 1);
          }
        }
        eventdat += `<P ALIGN=Right>${a("eventclose", "Continue")}</P>`;
        eventdat += close;
        this.canContinueEvent = 1;
        break;
      case OrionEvent.Spaceport:
        this.gameStatus = OrionStatus.Market;
        if (this.spaceportRaided) {
          eventdat += "The spaceport is on high alert! You've been barred from docking by the local authorities after your failed raid.";
          if (this.lastSpaceportAction) eventdat += `<br><b>Last Spaceport Action:</b> ${e(this.lastSpaceportAction)}`;
          eventdat += `<P ALIGN=Right>${a("leave_spaceport", "Depart Spaceport")}</P>`;
          eventdat += close;
        } else {
          eventdat += "Your jump into the sector yields a spaceport - a lucky find!";
          eventdat += "<br>This spaceport is home to travellers who failed to reach Orion, but managed to find a different home...";
          eventdat += "<br>Trading terms: FU = Fuel, FO = Food";
          if (this.lastSpaceportAction) eventdat += `<br><b>Last action:</b> ${e(this.lastSpaceportAction)}`;
          eventdat += "<h3><b>Crew:</b></h3>";
          eventdat += e(englishList(this.settlers));
          eventdat += `<br><b>Food: </b>${this.food} | <b>Fuel: </b>${this.fuel}`;
          eventdat += `<br><b>Engine Parts: </b>${this.engine} | <b>Hull Panels: </b>${this.hull} | <b>Electronics: </b>${this.electronics}`;
          // If your crew is pathetic you can get freebies (provided you haven't already gotten one from this port)
          if (!this.spaceportFreebie && (this.fuel < 20 || this.food < 20)) {
            this.spaceportFreebie++;
            let FU = 10;
            let FO = 10;
            let freecrew = 0;
            if (prob(30)) {
              FU = 25;
              FO = 25;
            }
            if (prob(10)) {
              this.addCrewmember();
              freecrew++;
            }
            eventdat += `<br>The traders of the spaceport take pity on you, and generously give you some free supplies! (+${FU}FU, +${FO}FO)`;
            if (freecrew) eventdat += "<br>You also gain a new crewmember!";
            this.fuel += FU;
            this.food += FO;
          }
          // CREW INTERACTIONS
          eventdat += "<P ALIGN=Right>Crew Management:</P>";
          // Buy crew
          if (this.food >= 10 && this.fuel >= 10) eventdat += `<P ALIGN=Right>${a("buycrew", "Hire a New Crewmember (-10FU, -10FO)")}</P>`;
          else eventdat += "<P ALIGN=Right>You cannot afford a new crewmember.</P>";
          // Sell crew
          if (this.settlers.length > 1) eventdat += `<P ALIGN=Right>${a("sellcrew", "Sell Crew for Fuel and Food (+7FU, +7FO)")}</P>`;
          else eventdat += "<P ALIGN=Right>You have no other crew to sell.</P>";
          // BUY/SELL STUFF
          eventdat += "<P ALIGN=Right>Spare Parts:</P>";
          eventdat += this.fuel > 5 ? `<P ALIGN=Right>${a("buyparts", "Buy Engine Parts (-5FU)", { buyparts: 1 })}</P>` : "<P ALIGN=Right>You cannot afford engine parts.</a>";
          eventdat += this.fuel > 5 ? `<P ALIGN=Right>${a("buyparts", "Buy Hull Plates (-5FU)", { buyparts: 2 })}</P>` : "<P ALIGN=Right>You cannot afford hull plates.</a>";
          eventdat += this.fuel > 5 ? `<P ALIGN=Right>${a("buyparts", "Buy Spare Electronics (-5FU)", { buyparts: 3 })}</P>` : "<P ALIGN=Right>You cannot afford spare electronics.</a>";
          // Trade
          eventdat += this.fuel > 5 ? `<P ALIGN=Right>${a("trade", "Trade Fuel for Food (-5FU,+5FO)", { trade: 1 })}</P>` : "<P ALIGN=Right>You don't have 5FU to trade.</P";
          eventdat += this.food > 5 ? `<P ALIGN=Right>${a("trade", "Trade Food for Fuel (+5FU,-5FO)", { trade: 2 })}</P>` : "<P ALIGN=Right>You don't have 5FO to trade.</P";
          // Raid the spaceport
          eventdat += `<P ALIGN=Right>${a("raid_spaceport", "!! Raid Spaceport !!")}</P>`;
          eventdat += `<P ALIGN=Right>${a("leave_spaceport", "Depart Spaceport")}</P>`;
        }
        break;
    }
    this.eventdat = eventdat;
  }

  /** add_crewmember(): a random or specific crewmember */
  addCrewmember(specific = ""): string {
    const newcrew = specific || (prob(50) ? pick(namesFile("first_male")) : pick(namesFile("first_female")));
    if (newcrew) {
      this.settlers.push(newcrew);
      this.alive++;
    }
    return newcrew;
  }

  /** remove_crewmember(): a random one (asked for a specific one, it never removes anyone) */
  removeCrewmember(specific = "", dontRemove = ""): string {
    // the same list as the settlers, so leaving someone out takes them off the crew
    const safe2remove = this.settlers;
    let removed = "";
    if (dontRemove) {
      const i = safe2remove.indexOf(dontRemove);
      if (i >= 0) safe2remove.splice(i, 1);
    }
    if (!(specific && specific !== dontRemove)) removed = safe2remove.length ? pick(safe2remove) : "";
    if (removed) {
      // if there are 2 lings you're twice as likely to get one, obviously
      if (this.lingsAboard && prob(40 * this.lingsAboard)) this.lingsAboard = Math.max(0, this.lingsAboard - 1);
      const i = this.settlers.indexOf(removed);
      if (i >= 0) this.settlers.splice(i, 1);
      this.alive--;
    }
    return removed;
  }

  /** win() */
  win(user: Mob) {
    this.gameStatus = OrionStatus.Start;
    this.say("Congratulations, you made it to Orion!");
    if (this.objFlags & EMAGGED) {
      world.spawn("/obj/item/orion_ship", this.loc);
      messageAdminsHtml(`${adminLookupFlw(user)} made it to Orion on an emagged machine and got an explosive toy ship.`);
      log(LogCategory.Game, `${keyName(user)} made it to Orion on an emagged machine and got an explosive toy ship.`);
    } else this.prizevend(user);
    this.objFlags &= ~EMAGGED;
    this.name = ORION_NAME;
    this.desc = ORION_DESC;
  }

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    user?.toChat(`<span class='notice'>You override the cheat code menu and skip to Cheat #${rand(1, 50)}: Realism Mode.</span>`);
    this.name = "The Orion Trail: Realism Edition";
    this.desc = "Learn how our ancestors got to Orion, and try not to die in the process!";
    this.newgame(user);
    this.objFlags |= EMAGGED;
    return true;
  }
}

/** orion_trail/kobayashi: the holodeck's Kobayashi Maru, with no changelings and a diploma for a prize */
class KobayashiMaru extends OrionTrail {
  override type = "/obj/machinery/computer/arcade/orion_trail/kobayashi";
  override events: Record<string, number> = { Raiders: 3, "Interstellar Flux": 1, Illness: 3, Breakdown: 2, Malfunction: 2, Collision: 1, Spaceport: 2 };
  override prizeOverride: Record<string, number> | null = { "/obj/item/paper/fluff/holodeck/trek_diploma": 1 };
  override settlers = ["Kirk", "Worf", "Gene"];
}

/** /obj/item/orion_ship: the Realism Mode prize */
export class OrionShip extends Item {
  override type = "/obj/item/orion_ship";
  /** if the ship is on */
  active = 0;

  override examine(user: Mob) {
    const out = super.examine(user);
    const t = user.getTurf();
    const here = this.getTurf();
    if (!t || !here || t.z !== here.z || Math.max(Math.abs(t.x - here.x), Math.abs(t.y - here.y)) > 1) return out;
    out.push(this.active ? "<span class='notice'>There's a little switch on the bottom. It's flipped up.</span>" : "<span class='notice'>There's a little switch on the bottom. It's flipped down.</span>");
    return out;
  }

  /** Minibomb-level explosion, just over a 5-second fuse */
  override async attackSelf(user: Mob) {
    if (this.active) return;
    // log_bomber(user, "primed an explosive", src, "for detonation")
    logBomber(`${keyName(user)} primed an explosive ${this.name} at ${areaCoord(this)} for detonation.`);
    messageAdminsHtml(`${adminLookupFlw(user)} primed an explosive ${e(this.name)} for detonation.`);
    user.toChat(`<span class='warning'>You flip the switch on the underside of ${e(this.name)}.</span>`);
    this.active = 1;
    this.visibleMessage(`<span class='notice'>${e(this.name)} softly beeps and whirs to life!</span>`);
    this.playSound("sound/machines/defib_SaftyOn.ogg", 25, true);
    this.say(`This is ship ID #${rand(1, 1000)} to Orion Port Authority. We're coming in for landing, over.`);
    await sleep(this, 20);
    this.visibleMessage(`<span class='warning'>${e(this.name)} begins to vibrate...</span>`);
    this.say("Uh, Port? Having some issues with our reactor, could you check it out? Over.");
    await sleep(this, 30);
    this.say("Oh, God! Code Eight! CODE EIGHT! IT'S GONNA BL-");
    this.playSound("sound/machines/buzz-sigh.ogg", 25, true);
    await sleep(this, 3.6);
    this.visibleMessage(`<span class='userdanger'>${e(this.name)} explodes!</span>`);
    explosion(this.getTurf(), 2, 4, 8, null, true, false, 16);
    this.qdel();
  }
}

// ** AMPUTATION ** //

/** /obj/machinery/computer/arcade/amputation: Mediborg's Amputation Adventure */
class AmputationArcade extends Arcade {
  override type = "/obj/machinery/computer/arcade/amputation";

  override attackHand(user: Mob) {
    void this.amputate(user);
    return true;
  }

  private async amputate(user: Mob) {
    if (!(user instanceof Carbon)) return;
    const cUser = user;
    if (!cUser.getBodypart("l_arm") && !cUser.getBodypart("r_arm")) return;
    cUser.toChat("<span class='warning'>You move your hand towards the machine, and begin to hesitate as a bloodied guillotine emerges from inside of it...</span>");
    if (await cUser.doAfter(50, this)) {
      cUser.toChat("<span class='userdanger'>The guillotine drops on your arm, and the machine sucks it in!</span>");
      this.playSound("sound/weapons/slice.ogg", 25, true, -1);
      let whichHand = "l_arm";
      if (!(cUser.activeHand % 2)) whichHand = "r_arm";
      const chopchop = cUser.getBodypart(whichHand);
      if (chopchop) {
        dismember(cUser, whichHand, "the arcade machine");
        chopchop.qdel();
      }
      this.playSound("sound/arcade/win.ogg", 50, true, -3);
      for (let i = 1; i <= rand(3, 5); i++) this.prizevend(user);
    } else cUser.toChat("<span class='notice'>You (wisely) decide against putting your hand in the machine.</span>");
  }
}

registerType("/obj/machinery/computer/arcade", Arcade);
registerType("/obj/machinery/computer/arcade/battle", BattleArcade);
registerType("/obj/machinery/computer/arcade/orion_trail", OrionTrail);
registerType("/obj/machinery/computer/arcade/orion_trail/kobayashi", KobayashiMaru);
registerType("/obj/machinery/computer/arcade/amputation", AmputationArcade);
registerType("/obj/item/orion_ship", OrionShip);
