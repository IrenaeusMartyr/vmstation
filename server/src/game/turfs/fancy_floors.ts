// Floors with looks or manners of their own: wood, carpet, grass and snow, the fake volcanic rock, pit and space tiles
// (floor/fancy_floor.dm), plasteel (plasteel_floor.dm) and the glowing circuit tiles (misc_floor.dm).
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { spaceIconState, type Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { PLANE_SPACE, type Overlay } from "@vmstation/shared";
import { prob, rand } from "../util";
import { Floor, Plating, setBasaltLight } from "./turfs";

const SMALL_CRACK = "<span class='notice'>There's a <b>small crack</b> on the edge of it.</span>";

export class PlasteelFloor extends Floor {
  override type = "/turf/open/floor/plasteel";
  override examine(user: Mob) {
    return [...super.examine(user), SMALL_CRACK];
  }
  /** update_icon(): its regular look, unless broken or burnt */
  override updateIconState() {
    if (!this.broken && !this.burnt) this.iconState = this.iconRegularFloor;
  }
}

/** Planks: unscrewed they come up whole, pried off they're ruined */
export class WoodFloor extends Floor {
  override type = "/turf/open/floor/wood";
  override examine(user: Mob) {
    return [...super.examine(user), "<span class='notice'>There's a few <b>screws</b> and a <b>small crack</b> visible.</span>"];
  }
  override screwdriverAct(user: Mob, tool: Item): boolean {
    return !!this.pryTile(tool, user);
  }
  /** try_replace_tile(): a screwdriver in the other hand does it as well as a crowbar, and saves the planks */
  override async tryReplaceTile(T: Item, user: Mob, params?: Record<string, unknown>) {
    if ((T as Item & { turfType?: string }).turfType === this.type) return;
    const holding = (path: string) => user.held.find((h): h is Item => !!h && h.isType(path));
    const tool = holding("/obj/item/screwdriver") ?? holding("/obj/item/crowbar");
    if (!tool) return;
    const P = this.pryTile(tool, user, true);
    if (P instanceof Plating) await P.attackBy(T, user, params);
  }
  override pryTile(I: Item, user: Mob, silent = false): Turf | null {
    I.playToolSound(this, 80);
    return this.removeTile(user, silent, I.toolBehaviour === "screwdriver");
  }
  override removeTile(user: Mob | null, silent = false, makeTile = true): Turf | null {
    const tell = (text: string) => void (user && !silent && user.toChat(`<span class='notice'>${text}</span>`));
    if (this.broken || this.burnt) {
      this.broken = false;
      this.burnt = false;
      tell("You remove the broken planks.");
    } else if (makeTile) {
      tell("You unscrew the planks.");
      if (this.floorTile) world.spawn(this.floorTile, this);
    } else tell("You forcefully pry off the planks, destroying them in the process.");
    return this.makePlating();
  }
}

/** Grass: a shovel digs it up, leaving two of its ore */
export class GrassFloor extends Floor {
  override type = "/turf/open/floor/grass";
  oreType: string | null = "/obj/item/stack/ore/glass";
  turfverb = "uproot";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!item.isTool("shovel")) return super.attackBy(item, user, params);
    if (this.oreType) world.spawn(this.oreType, this, { amount: 2 });
    user.visibleMessage(`${e(user.name)} digs up ${e(this.name)}.`, `<span class='notice'>You ${this.turfverb} ${e(this.name)}.</span>`);
    this.playSound("sound/effects/shovel_dig.ogg", 50, true);
    this.makePlating();
    return false;
  }
}

/** Snow, and the volcanic rock made like it: nothing under it to pry, and no tile goes over it */
export class SnowFloor extends GrassFloor {
  override type = "/turf/open/floor/grass/snow";
  override async tryReplaceTile() {}
  override crowbarAct() {
    return false;
  }
}

/** Some of the rock is cracked, with lava glowing through */
function crackBasalt(T: Floor) {
  if (!prob(15)) return;
  T.iconState = `basalt${rand(0, 12)}`;
  setBasaltLight(T);
}
class BasaltSnowFloor extends SnowFloor {
  override type = "/turf/open/floor/grass/snow/basalt";
  override initialize() {
    super.initialize();
    crackBasalt(this);
  }
}
class FakeBasaltFloor extends GrassFloor {
  override type = "/turf/open/floor/grass/fakebasalt";
  override initialize() {
    super.initialize();
    crackBasalt(this);
  }
}

/** Carpet: breaking or burning it takes it off altogether */
export class CarpetFloor extends Floor {
  override type = "/turf/open/floor/carpet";
  override examine(user: Mob) {
    return [...super.examine(user), SMALL_CRACK];
  }
  override breakTile() {
    this.broken = true;
    this.ruin();
  }
  override burnTile() {
    this.burnt = true;
    this.ruin();
  }
  private ruin() {
    const under = this.makePlating();
    if (under) world.queueSmoothNeighbors(under);
  }
  override getSmoothUnderlayIcon(_underlay: Overlay, _askingTurf: Turf, _adjacencyDir: number): boolean {
    return false;
  }
}

/** A clever illusion designed to look like a bottomless pit */
class FakePit extends Floor {
  override type = "/turf/open/floor/fakepit";
  override getSmoothUnderlayIcon(underlay: Overlay, _askingTurf: Turf, _adjacencyDir: number): boolean {
    underlay.icon = "icons/turf/floors";
    underlay.state = "basalt";
    return true;
  }
}

class FakeSpace extends Floor {
  override type = "/turf/open/floor/fakespace";
  override initialize() {
    super.initialize();
    this.iconState = spaceIconState(this);
  }
  override getSmoothUnderlayIcon(underlay: Overlay, _askingTurf: Turf, _adjacencyDir: number): boolean {
    underlay.icon = "icons/turf/space";
    underlay.state = spaceIconState(this);
    underlay.plane = PLANE_SPACE;
    return true;
  }
}

/** SSmapping.nuke_tiles and nuke_threats: every circuit tile flashes red while the station's own bomb, or a rogue AI's
 *  doomsday device, counts down */
const nukeTiles = new Set<CircuitFloor>();
const nukeThreats = new Set<{ destroyed: boolean }>();
world.events.on("nukeThreat", (nuke: { destroyed: boolean }, active: boolean) => {
  if (active) nukeThreats.add(nuke);
  else nukeThreats.delete(nuke);
  for (const d of nukeThreats) if (d.destroyed) nukeThreats.delete(d);
  for (const T of nukeTiles) T.updateIcon();
});

const LIGHT_COLOR_FLARE = "#FA644B";

/** Circuit flooring, glows a little */
export class CircuitFloor extends Floor {
  override type = "/turf/open/floor/circuit";
  iconNormal = "bcircuit";
  on = true;
  override initialize() {
    nukeTiles.add(this);
    this.updateIcon();
    super.initialize();
  }
  override destroy() {
    nukeTiles.delete(this);
    super.destroy();
  }
  override updateIconState() {
    if (!this.on) {
      this.iconState = `${this.iconNormal}off`;
      this.lightRange = 0;
      return;
    }
    const alarm = nukeThreats.size > 0;
    this.iconState = alarm ? "rcircuitanim" : this.iconNormal;
    this.lightColor = alarm ? LIGHT_COLOR_FLARE : String(initial(this.type, "lightColor") ?? "#ffffff");
    this.lightRange = 1.4;
    this.lightPower = 0.5;
  }
}

registerType("/turf/open/floor/plasteel", PlasteelFloor);
registerType("/turf/open/floor/wood", WoodFloor);
registerType("/turf/open/floor/grass", GrassFloor);
registerType("/turf/open/floor/grass/snow", SnowFloor);
registerType("/turf/open/floor/grass/snow/basalt", BasaltSnowFloor);
registerType("/turf/open/floor/grass/fakebasalt", FakeBasaltFloor);
registerType("/turf/open/floor/carpet", CarpetFloor);
registerType("/turf/open/floor/fakepit", FakePit);
registerType("/turf/open/floor/fakespace", FakeSpace);
registerType("/turf/open/floor/circuit", CircuitFloor);
