// Arcade machines. Space Villain 2000: attack, heal, recharge, win a toy. Emag it and the stakes get... higher.
// Ported from machinery/computer/arcade.dm (battle). the random arcade picks a game when it spawns like the original
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Computer } from "./computer";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

/** Original GLOB.arcade_prize_pool */
export const ARCADE_PRIZES: Record<string, number> = { "/obj/item/storage/box/snappops": 2, "/obj/item/toy/talking/AI": 2, "/obj/item/toy/talking/codex_gigas": 2, "/obj/item/clothing/under/syndicate/tacticool": 2, "/obj/item/toy/sword": 2, "/obj/item/toy/gun": 2, "/obj/item/gun/ballistic/shotgun/toy/crossbow": 2, "/obj/item/storage/box/fakesyndiesuit": 2, "/obj/item/storage/crayons": 2, "/obj/item/toy/spinningtoy": 2, "/obj/item/toy/prize/ripley": 1, "/obj/item/toy/prize/fireripley": 1, "/obj/item/toy/prize/deathripley": 1, "/obj/item/toy/prize/gygax": 1, "/obj/item/toy/prize/durand": 1, "/obj/item/toy/prize/honk": 1, "/obj/item/toy/prize/marauder": 1, "/obj/item/toy/prize/seraph": 1, "/obj/item/toy/prize/mauler": 1, "/obj/item/toy/prize/odysseus": 1, "/obj/item/toy/prize/phazon": 1, "/obj/item/toy/prize/reticence": 1, "/obj/item/toy/cards/deck": 2, "/obj/item/toy/nuke": 2, "/obj/item/toy/minimeteor": 2, "/obj/item/toy/redbutton": 2, "/obj/item/toy/talking/owl": 2, "/obj/item/toy/talking/griffin": 2, "/obj/item/coin/antagtoken": 2, "/obj/item/stack/tile/fakespace/loaded": 2, "/obj/item/stack/tile/fakepit/loaded": 2, "/obj/item/toy/toy_xeno": 2, "/obj/item/storage/box/actionfigure": 1, "/obj/item/restraints/handcuffs/fake": 2, "/obj/item/grenade/chem_grenade/glitter/pink": 1, "/obj/item/grenade/chem_grenade/glitter/blue": 1, "/obj/item/grenade/chem_grenade/glitter/white": 1, "/obj/item/toy/eightball": 2, "/obj/item/toy/windupToolbox": 2, "/obj/item/toy/clockwork_watch": 2, "/obj/item/toy/toy_dagger": 2, "/obj/item/extendohand/acme": 1, "/obj/item/hot_potato/harmless/toy": 1, "/obj/item/card/emagfake": 1, "/obj/item/clothing/shoes/wheelys": 2, "/obj/item/clothing/shoes/kindleKicks": 2, "/obj/item/storage/belt/military/snack": 2 };

function pickWeight(w: Record<string, number>) {
  const entries = Object.entries(w).filter(([p]) => typeExists(p));
  let r = Math.random() * entries.reduce((a, [, n]) => a + n, 0);
  for (const [p, n] of entries) if ((r -= n) <= 0) return p;
  return entries[0]?.[0] ?? null;
}
const rand = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

export class BattleArcade extends Computer implements UIHost {
  override type = "/obj/machinery/computer/arcade";
  enemyName = "Space Villain";
  temp = "Winners don't use space drugs";
  playerHp = 30;
  playerMp = 10;
  enemyHp = 45;
  enemyMp = 20;
  gameover = false;
  blocked = false;
  turtle = 0;
  uiKind = "arcade";
  uiSize: [number, number] = [360, 240];
  override initialize() {
    super.initialize();
    this.reset();
  }
  /** the generic arcade rolls battle vs orion trail once the map is in */
  lateInitialize() {
    world.events.emit("arcadeRoll", this);
  }
  reset() {
    const action = pick(["Defeat ", "Annihilate ", "Save ", "Strike ", "Stop ", "Destroy ", "Robust ", "Romance ", "Pwn ", "Own ", "Ban "]);
    const p1 = pick(["the Automatic ", "Farmer ", "Lord ", "Professor ", "the Cuban ", "the Evil ", "the Dread King ", "the Space ", "Lord ", "the Great ", "Duke ", "General "]);
    const p2 = pick(["Melonoid", "Murdertron", "Sorcerer", "Ruin", "Jeff", "Ectoplasm", "Crushulon", "Uhangoid", "Vhakoid", "Peteoid", "slime", "Griefer", "ERPer", "Lizard Man", "Unicorn", "Bloopers"]);
    this.enemyName = (p1 + p2).replace(/the /g, "");
    this.name = action + p1 + p2;
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='warning'>A mesmerizing Rhumba beat starts playing from the arcade machine's speakers!</span>");
    this.temp = "If you die in the game, you die for real!";
    this.playerHp = 30;
    this.playerMp = 10;
    this.enemyHp = 45;
    this.enemyMp = 20;
    this.gameover = false;
    this.blocked = false;
    this.enemyName = "Cuban Pete";
    this.name = "Outbomb Cuban Pete";
    updateUIs(this);
    return true;
  }
  sfx(s: string) {
    this.playSound(`sound/arcade/${s}.ogg`, 50, true);
  }
  uiData() {
    return { title: this.name, enemy: this.enemyName, temp: this.temp, playerHp: this.playerHp, playerMp: this.playerMp, enemyHp: this.enemyHp, gameover: this.gameover, blocked: this.blocked };
  }
  uiAct(user: Mob, action: string) {
    if (action === "newgame") {
      this.temp = "New Round";
      this.playerHp = 30;
      this.playerMp = 10;
      this.enemyHp = 45;
      this.enemyMp = 20;
      this.gameover = false;
      this.turtle = 0;
      if (this.emagged) {
        this.reset();
        this.emagged = false;
      }
      return true;
    }
    if (this.blocked || this.gameover) return false;
    this.blocked = true;
    if (action === "attack") {
      const amt = rand(2, 6);
      this.temp = `You attack for ${amt} damage!`;
      this.sfx("hit");
      if (this.turtle > 0) this.turtle--;
      this.addTimer(() => {
        this.enemyHp -= amt;
        this.enemyTurn(user);
      }, 10);
    } else if (action === "heal") {
      const mp = rand(1, 3), hp = rand(6, 8);
      this.temp = `You use ${mp} magic to heal for ${hp} damage!`;
      this.sfx("heal");
      this.turtle++;
      this.addTimer(() => {
        this.playerMp -= mp;
        this.playerHp += hp;
        this.enemyTurn(user);
      }, 10);
    } else if (action === "charge") {
      const amt = rand(4, 7);
      this.temp = `You regain ${amt} points`;
      this.sfx("mana");
      this.playerMp += amt;
      if (this.turtle > 0) this.turtle--;
      this.addTimer(() => this.enemyTurn(user), 10);
    } else {
      this.blocked = false;
      return false;
    }
    return true;
  }
  /** Original arcade_action */
  enemyTurn(user: Mob) {
    if (this.enemyMp <= 0 || this.enemyHp <= 0) {
      if (!this.gameover) {
        this.gameover = true;
        this.temp = `${this.enemyName} has fallen! Rejoice!`;
        this.sfx("win");
        SSblackbox.recordFeedback(FeedbackType.NestedTally, "arcade_results", 1, ["win", this.emagged ? "emagged" : "normal"]);
        if (this.emagged) {
          const t = this.getTurf();
          if (t && typeExists("/obj/effect/spawner/newbomb/timer/syndicate")) world.spawn("/obj/effect/spawner/newbomb/timer/syndicate", t);
          if (t && typeExists("/obj/item/clothing/head/collectable/petehat")) world.spawn("/obj/item/clothing/head/collectable/petehat", t);
          messageAdmins(`${user.ckey} has outbombed Cuban Pete and been awarded a bomb.`);
          log(LogCategory.Game, `${user.ckey} has outbombed Cuban Pete and been awarded a bomb.`);
          this.reset();
          this.emagged = false;
        } else this.prizeVend(user);
      }
    } else if (this.emagged && this.turtle >= 4) {
      const amt = rand(5, 10);
      this.temp = `${this.enemyName} throws a bomb, exploding you for ${amt} damage!`;
      this.sfx("boom");
      this.playerHp -= amt;
    } else if (this.enemyMp <= 5 && prob(70)) {
      const amt = rand(2, 3);
      this.temp = `${this.enemyName} steals ${amt} of your power!`;
      this.sfx("steal");
      this.playerMp -= amt;
      if (this.playerMp <= 0) {
        this.gameover = true;
        this.temp = "You have been drained! GAME OVER";
        this.sfx("lose");
        SSblackbox.recordFeedback(FeedbackType.NestedTally, "arcade_results", 1, ["loss", "mana", this.emagged ? "emagged" : "normal"]);
        if (this.emagged && user instanceof Living) user.gib();
      }
    } else if (this.enemyHp <= 10 && this.enemyMp > 4) {
      this.temp = `${this.enemyName} heals for 4 health!`;
      this.sfx("heal");
      this.enemyHp += 4;
      this.enemyMp -= 4;
    } else {
      const amt = rand(3, 6);
      this.temp = `${this.enemyName} attacks for ${amt} damage!`;
      this.sfx("hit");
      this.playerHp -= amt;
    }
    if (!this.gameover && (this.playerMp <= 0 || this.playerHp <= 0)) {
      this.gameover = true;
      this.temp = "You have been crushed! GAME OVER";
      this.sfx("lose");
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "arcade_results", 1, ["loss", "hp", this.emagged ? "emagged" : "normal"]);
      if (this.emagged && user instanceof Living) user.gib();
    }
    this.blocked = false;
    updateUIs(this);
  }
  prizeVend(user: Mob) {
    const t = this.getTurf();
    if (!t) return;
    const p = prob(0.0001) && typeExists("/obj/item/gun/energy/pulse/prize") ? "/obj/item/gun/energy/pulse/prize" : pickWeight(ARCADE_PRIZES);
    if (!p) return;
    const prize = world.spawn<Item>(p, t);
    this.visibleMessage(`<span class='notice'>${this.name} dispenses ${prize.name}!</span>`);
    void user;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.stat) return;
    const n = severity === 1 ? rand(1, 4) : rand(0, 1);
    for (let i = 0; i < n; i++) {
      const p = pickWeight(ARCADE_PRIZES);
      const t = this.getTurf();
      if (p && t) world.spawn(p, t);
    }
  }
}

registerType("/obj/machinery/computer/arcade", BattleArcade);
