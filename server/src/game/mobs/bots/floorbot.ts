// Floorbots (mob/living/simple_animal/bot/floorbot.dm). A floorbot patches hull breaches with plating (or tiled floor),
// repairs broken and burnt floors, tiles bare plating, swaps tiles for a loaded custom tile type, and in line mode
// lays a bridge across space in one direction. An emagged floorbot rips floors up into lattice.
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import type { Turf } from "../../../engine/turf";
import type { Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { resolvedVars } from "../../../engine/typetree";
import { dirTo, dirName } from "@vmstation/shared";
import { Bot, BotMode, FLOOR_BOT } from "./bot";
import { Floor, Plating, Space } from "../../turfs/turfs";
import { Stack } from "../../items/items";
import { prompts } from "../../input";
import { doSparks } from "../../effects/effects";
import { prob } from "../../util";

/** process_type: what process_scan() looks for */
export const HULL_BREACH = 1, LINE_SPACE_MODE = 2, FIX_TILE = 3, AUTO_TILE = 4, PLACE_TILE = 5, REPLACE_TILE = 6, TILE_EMAG = 7;

const isFloorTurf = (T: Atom | null): T is Floor => T instanceof Floor;
const isPlatingTurf = (T: Atom | null): T is Plating => T instanceof Plating;
const isSpaceTurf = (T: Atom | null): T is Space => T instanceof Space;

let pendingToolboxColor = "";
/** new /mob/living/simple_animal/bot/floorbot(loc, toolbox_color) */
export function spawnFloorbot(loc: Atom | null, toolboxColor: string): Floorbot {
  pendingToolboxColor = toolboxColor;
  try {
    return world.spawn<Floorbot>("/mob/living/simple_animal/bot/floorbot", loc);
  } finally {
    pendingToolboxColor = "";
  }
}

export class Floorbot extends Bot {
  override type = "/mob/living/simple_animal/bot/floorbot";
  override spacewalk = true;
  override radioKey = "/obj/item/encryptionkey/headset_eng";
  override radioChannel = "Engineering";
  override botType = FLOOR_BOT;
  override model = "Floorbot";
  override botCoreType = "/obj/machinery/bot_core/floorbot";
  override windowId = "autofloor";
  override windowName = "Automatic Station Floor Repairer v1.1";
  override pathImageColor = "#FFA500";

  /** What process_scan() does with a found target */
  processType = 0;
  /** Line mode's direction */
  targetdirection: number | null = null;
  replacetiles = false;
  placetiles = false;
  specialtiles = 0;
  maxtiles = 100;
  /** The loaded custom tiles' type */
  tiletype: string | null = null;
  fixfloors = true;
  autotile = false;
  maxTargets = 50;
  target: Turf | null = null;
  oldloc: Atom | null = null;
  toolbox = "/obj/item/storage/toolbox/mechanical";
  toolboxColor = "";

  override initialize() {
    super.initialize();
    this.toolboxColor = pendingToolboxColor;
    this.updateIcon();
    this.addJobAccess("Station Engineer");
    if (this.toolboxColor === "s") {
      this.health = 100;
      this.maxHealth = 100;
    }
  }

  override turnOn() {
    const r = super.turnOn();
    this.updateIcon();
    return r;
  }
  override turnOff() {
    super.turnOff();
    this.updateIcon();
  }
  override botReset() {
    super.botReset();
    this.target = null;
    this.oldloc = null;
    this.ignoreList = [];
    this.anchored = false;
    this.updateIcon();
  }
  override setCustomTexts() {
    this.textHack = `You corrupt ${this.name}'s construction protocols.`;
    this.textDehack = `You detect errors in ${this.name} and reset his programming.`;
    this.textDehackFail = `${this.name} is not responding to reset commands!`;
  }

  override getControls(user: Mob): string {
    let dat = this.hack(user) + this.showpai(user);
    dat += "<TT><B>Floor Repairer Controls v1.1</B></TT><BR><BR>";
    dat += `Status: ${this.link({ power: 1 }, this.on ? "On" : "Off")}<BR>`;
    dat += `Maintenance panel panel is ${this.open ? "opened" : "closed"}<BR>`;
    dat += "Special tiles: ";
    dat += this.specialtiles ? `${this.link({ operation: "eject" }, `Loaded [${this.specialtiles}/${this.maxtiles}]`)}<BR>` : "None Loaded<BR>";
    dat += `Behaviour controls are ${this.locked ? "locked" : "unlocked"}<BR>`;
    if (!this.locked || this.isSiliconOrAdmin(user)) {
      dat += `Add tiles to new hull plating: ${this.link({ operation: "autotile" }, this.autotile ? "Yes" : "No")}<BR>`;
      dat += `Place floor tiles: ${this.link({ operation: "place" }, this.placetiles ? "Yes" : "No")}<BR>`;
      dat += `Replace existing floor tiles with custom tiles: ${this.link({ operation: "replace" }, this.replacetiles ? "Yes" : "No")}<BR>`;
      dat += `Repair damaged tiles and platings: ${this.link({ operation: "fix" }, this.fixfloors ? "Yes" : "No")}<BR>`;
      dat += `Traction Magnets: ${this.link({ operation: "anchor" }, this.anchored ? "Engaged" : "Disengaged")}<BR>`;
      dat += `Patrol Station: ${this.link({ operation: "patrol" }, this.autoPatrol ? "Yes" : "No")}<BR>`;
      dat += `Line Mode : ${this.link({ operation: "linemode" }, this.targetdirection ? dirName(this.targetdirection) : "disabled")}<BR>`;
    }
    return dat;
  }

  override attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/stack/tile/plasteel")) {
      user.toChat("<span class='notice'>The floorbot can produce normal tiles itself.</span>");
      return true;
    }
    if (this.specialtiles && W.isType("/obj/item/stack/tile") && W.type !== this.tiletype) {
      user.toChat("<span class='warning'>Different custom tiles are already inside the floorbot.</span>");
      return true;
    }
    if (W.isType("/obj/item/stack/tile") && W instanceof Stack) {
      if (this.specialtiles >= this.maxtiles) return true;
      this.tiletype = W.type;
      const loaded = Math.min(this.maxtiles - this.specialtiles, W.amount);
      W.use(loaded);
      this.specialtiles += loaded;
      if (loaded > 0) user.toChat(`<span class='notice'>You load ${loaded} tiles into the floorbot. It now contains ${this.specialtiles} tiles.</span>`);
      else user.toChat(`<span class='warning'>You need at least one floor tile to put into ${e(this.name)}!</span>`);
      return true;
    }
    return super.attackBy(W, user);
  }
  override emagAct(user: Mob | null) {
    const r = super.emagAct(user);
    if (this.emagged === 2) user?.toChat(`<span class='danger'>${e(this.name)} buzzes and beeps.</span>`);
    return r;
  }

  override topic(user: Mob, params: Record<string, unknown>): boolean {
    if (super.topic(user, params)) return true;
    switch (params.operation) {
      case "replace":
        this.replacetiles = !this.replacetiles;
        break;
      case "place":
        this.placetiles = !this.placetiles;
        break;
      case "fix":
        this.fixfloors = !this.fixfloors;
        break;
      case "autotile":
        this.autotile = !this.autotile;
        break;
      case "anchor":
        this.anchored = !this.anchored;
        break;
      case "eject":
        if (this.specialtiles && this.tiletype) this.emptyTiles();
        break;
      case "linemode":
        void prompts.choose(user, "Select construction direction:", ["north", "east", "south", "west", "disable"]).then((setdir) => {
          const dirs: Record<string, number | null> = { north: 1, south: 2, east: 4, west: 8, disable: null };
          if (setdir && setdir in dirs) this.targetdirection = dirs[setdir];
          this.updateControls();
        });
        break;
    }
    return false;
  }

  /** empty_tiles() */
  emptyTiles() {
    if (this.tiletype) world.spawn(this.tiletype, this.getTurf(), { amount: this.specialtiles });
    this.specialtiles = 0;
    this.tiletype = null;
  }

  override handleAutomatedAction(): boolean {
    if (!super.handleAutomatedAction()) return false;
    if (this.mode === BotMode.Repairing) return true;
    if (prob(5)) this.audibleMessage(`${e(this.name)} makes an excited booping beeping sound!`);
    // The normal scan, when not emagged
    if (!this.target && this.emagged < 2) {
      if (this.targetdirection !== null) {
        // Line mode
        const T = this.getTurf()?.getStep(this.targetdirection) ?? null;
        if (isSpaceTurf(T)) {
          this.target = T;
          this.processType = LINE_SPACE_MODE;
        }
        if (isFloorTurf(T)) this.target = T;
      }
      if (!this.target) {
        // So it doesn't try to "fix" open space or shuttle docking zones
        this.processType = HULL_BREACH;
        this.target = this.scan<Turf>("/turf/open/space");
      }
      // A floor without a tile, to tile
      if (!this.target && this.placetiles) {
        this.processType = PLACE_TILE;
        this.target = this.scan<Turf>("/turf/open/floor");
      }
      // Damaged floors and tiles
      if (!this.target && this.fixfloors) {
        this.processType = FIX_TILE;
        this.target = this.scan<Turf>("/turf/open/floor");
      }
      // A tiled floor, to replace with custom tiles
      if (!this.target && this.replacetiles && this.specialtiles > 0) {
        this.processType = REPLACE_TILE;
        this.target = this.scan<Turf>("/turf/open/floor");
      }
    }
    // Emagged: time to rip up the floors
    if (!this.target && this.emagged === 2) {
      this.processType = TILE_EMAG;
      this.target = this.scan<Turf>("/turf/open/floor");
    }
    if (!this.target && this.autoPatrol) {
      if (this.mode === BotMode.Idle || this.mode === BotMode.StartPatrol) this.startPatrol();
      if (this.mode === BotMode.Patrol) this.botPatrol();
    }
    const target = this.target;
    if (target) {
      if (this.loc === target || this.loc === target.getTurf()) {
        if (this.checkBot(target)) {
          this.shuffleScan = true;
          // A 50% chance to repair anyway, so two floorbots don't both fail to fix the last breach
          if (prob(50)) {
            this.target = null;
            this.setPath(null);
            return true;
          }
        }
        if (this.emagged < 2) void this.repair(target);
        else if (this.emagged === 2 && isFloorTurf(target)) {
          this.anchored = true;
          this.mode = BotMode.Repairing;
          replaceWithLattice(target);
          this.audibleMessage(`<span class='danger'>${e(this.name)} makes an excited booping sound.</span>`);
          this.addTimer(() => this.goIdle(), 500);
        }
        this.setPath(null);
        return true;
      }
      if (!this.path.length) {
        this.setPath(this.getPathTo(target.getTurf(), 30));
        if (!this.botMove(target)) {
          this.addToIgnore(target);
          this.target = null;
          this.mode = BotMode.Idle;
          return true;
        }
      } else if (!this.botMove(target)) {
        this.target = null;
        this.mode = BotMode.Idle;
        return true;
      }
    }
    this.oldloc = this.loc;
    return true;
  }

  goIdle() {
    this.anchored = false;
    this.mode = BotMode.Idle;
    this.target = null;
  }

  /** is_hull_breach(): space that belongs to the station, not open space or a shuttle docking area */
  isHullBreach(t: Turf) {
    const area = t.area;
    return !(area && (area.name === "Space" || area.name.includes("huttle")));
  }

  /** process_scan(): each job's conditions on a found turf */
  override processScan(scanTarget: Atom): Atom | null {
    const F = scanTarget;
    switch (this.processType) {
      case HULL_BREACH:
        // The most common job, patching breaches in the hull
        if (this.isHullBreach(scanTarget as Turf)) {
          // So it isn't blown off course on the way
          this.anchored = true;
          return scanTarget;
        }
        return null;
      case LINE_SPACE_MODE:
        if (dirTo(this.x, this.y, scanTarget.x, scanTarget.y) === this.targetdirection) {
          this.anchored = true;
          return scanTarget;
        }
        return null;
      case PLACE_TILE:
        // The floor must not already have a tile
        return isPlatingTurf(F) ? F : null;
      case REPLACE_TILE:
        // The floor must already have a tile
        return isFloorTurf(F) && !isPlatingTurf(F) ? F : null;
      case FIX_TILE:
        return isFloorTurf(F) && (F.broken || F.burnt) ? F : null;
      case TILE_EMAG:
        // Rip up the floor and breach to space
        return !isPlatingTurf(F) ? F : null;
      default:
        return scanTarget;
    }
  }

  /** repair(): five seconds of work on the tile it stands on */
  async repair(targetTurf: Turf) {
    if (isSpaceTurf(targetTurf)) {
      // It must be a hull breach, or line mode
      if (!this.isHullBreach(targetTurf) && !this.targetdirection) {
        this.target = null;
        return;
      }
    } else if (!isFloorTurf(targetTurf)) return;
    const tileTurf = this.tiletype ? (resolvedVars(this.tiletype).turfType as string | null | undefined) ?? null : null;
    const sleep = () => new Promise<void>((r) => this.addTimer(r, 5000));
    if (isSpaceTurf(targetTurf)) {
      this.anchored = true;
      this.iconState = `${this.toolboxColor}floorbot-c`;
      this.visibleMessage(`<span class='notice'>${this.targetdirection ? `${e(this.name)} begins installing a bridge plating.` : `${e(this.name)} begins to repair the hole.`} </span>`);
      this.mode = BotMode.Repairing;
      await sleep();
      if (this.mode === BotMode.Repairing && this.loc === targetTurf) {
        // A floor with a tile, or bare hull plating
        targetTurf.changeTurf(this.autotile ? "/turf/open/floor/plasteel" : "/turf/open/floor/plating");
      }
    } else {
      let F = targetTurf as Floor;
      // The original's operator precedence: a broken floor of the custom tile's own type is never repaired
      if ((F.type !== tileTurf && (F.broken || F.burnt || isPlatingTurf(F))) || F.type === (tileTurf && (F.broken || F.burnt))) {
        this.anchored = true;
        this.iconState = `${this.toolboxColor}floorbot-c`;
        this.mode = BotMode.Repairing;
        this.visibleMessage(`<span class='notice'>${e(this.name)} begins repairing the floor.</span>`);
        await sleep();
        if (this.mode === BotMode.Repairing && !F.destroyed && this.loc === F) {
          F.broken = false;
          F.burnt = false;
          F = F.changeTurf("/turf/open/floor/plasteel") as Floor;
        }
      }
      if (this.replacetiles && F.type !== tileTurf && this.specialtiles && !isPlatingTurf(F)) {
        this.anchored = true;
        this.iconState = `${this.toolboxColor}floorbot-c`;
        this.mode = BotMode.Repairing;
        this.visibleMessage(`<span class='notice'>${e(this.name)} begins replacing the floor tiles.</span>`);
        await sleep();
        if (this.mode === BotMode.Repairing && !F.destroyed && this.loc === F && tileTurf) {
          F.broken = false;
          F.burnt = false;
          F.changeTurf(tileTurf);
          this.specialtiles -= 1;
          if (this.specialtiles === 0) this.botSpeak("Requesting refill of custom floortiles to continue replacing.");
        }
      }
    }
    this.mode = BotMode.Idle;
    this.updateIcon();
    this.anchored = false;
    this.target = null;
  }

  override updateIconState() {
    this.iconState = `${this.toolboxColor}floorbot${this.on ? 1 : 0}`;
  }

  override explode() {
    this.on = false;
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} blows apart!</span>`);
    const Tsec = this.getTurf();
    this.dropPart(this.toolbox, Tsec);
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    if (this.specialtiles && this.tiletype) this.emptyTiles();
    if (prob(50)) this.dropPart(this.robotArm, Tsec);
    world.spawn("/obj/item/stack/tile/plasteel", Tsec, { amount: 1 });
    doSparks(3, true, this);
    super.explode();
  }

  /** UnarmedAttack(): a player-controlled floorbot repairs the turf it clicks */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (A.isTurf()) {
      void this.repair(A as Turf);
      return;
    }
    return super.unarmedAttack(A, proximity);
  }
}

/** ReplaceWithLattice(): scrape the floor away and leave a lattice */
function replaceWithLattice(T: Turf) {
  const N = T.scrapeAway();
  world.spawn("/obj/structure/lattice", N);
}

registerType("/mob/living/simple_animal/bot/floorbot", Floorbot);
