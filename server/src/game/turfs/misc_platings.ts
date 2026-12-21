// The platings that are bare ground or something stranger (floor/plating/misc_plating.dm, dirt.dm), and the floors and
// walls nothing can break that have a look of their own (turfs/open.dm, turfs/closed.dm).
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import type { Overlay } from "@vmstation/shared";
import { prob, rand } from "../util";
import { IndestructibleClosedTurf, IndestructibleOpenTurf, Plating } from "./turfs";

// ---- platings ----
class AlienPodPlating extends Plating {
  override type = "/turf/open/floor/plating/abductor";
  override initialize() {
    super.initialize();
    this.iconState = `alienpod${rand(1, 9)}`;
  }
}
class AlienPlating extends Plating {
  override type = "/turf/open/floor/plating/abductor2";
  override breakTile() {}
  override burnTile() {}
}

/** Ash and rocky ground: drawn from a 40-pixel sheet, four pixels down and left, to overlap what's around it */
class AshPlating extends Plating {
  override type = "/turf/open/floor/plating/ashplanet";
  smoothIcon = "icons/turf/floors/ash";
  override initialize() {
    if (this.smooth) {
      this.pixelX = -4;
      this.pixelY = -4;
      this.icon = this.smoothIcon;
    }
    super.initialize();
  }
  override breakTile() {}
  override burnTile() {}
}
class WateryRock extends AshPlating {
  override type = "/turf/open/floor/plating/ashplanet/wateryrock";
  override initialize() {
    this.iconState = `${this.iconState}${rand(1, 9)}`;
    super.initialize();
  }
}

/** Sand and surf: an explosion only hits what's on it */
class BeachPlating extends Plating {
  override type = "/turf/open/floor/plating/beach";
  override exAct(severity: number, target?: Atom) {
    this.contentsExplosion(severity, target);
  }
}
class IronSand extends Plating {
  override type = "/turf/open/floor/plating/ironsand";
  override initialize() {
    super.initialize();
    this.iconState = `ironsand${rand(1, 15)}`;
  }
  override burnTile() {}
}

// ---- indestructible floors ----
/** The squeaky floor: plays its sound for every living mob that steps on it. The original's is any mob, ghosts too: a
 *  departure, so ghosts are silent here as on bananium */
class SoundFloor extends IndestructibleOpenTurf {
  override type = "/turf/open/indestructible/sound";
  sound: string | null = null;
  override entered(AM: Movable, oldLoc: Atom | null) {
    super.entered(AM, oldLoc);
    if (AM.isType("/mob/living") && this.sound) this.playSound(this.sound, 50, true);
  }
}
class NecropolisFloor extends IndestructibleOpenTurf {
  override type = "/turf/open/indestructible/necropolis";
  override initialize() {
    super.initialize();
    if (prob(12)) this.iconState = `necro${rand(2, 3)}`;
  }
}
class HierophantFloor extends IndestructibleOpenTurf {
  override type = "/turf/open/indestructible/hierophant";
  override getSmoothUnderlayIcon(_underlay: Overlay, _askingTurf: Turf, _adjacencyDir: number): boolean {
    return false;
  }
}

// ---- indestructible walls ----
/** Windows that are really walls: a grille and plating drawn under the glass */
class FakeGlass extends IndestructibleClosedTurf {
  override type = "/turf/closed/indestructible/fakeglass";
  override initialize() {
    super.initialize();
    // so our base state isn't visible
    this.iconState = "";
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [
      ...super.buildOverlays(),
      { icon: "icons/turf/floors", state: "plating", layer: -2 },
      { icon: "icons/obj/structures", state: "grille", layer: -1 },
    ];
  }
}
class NecropolisWall extends IndestructibleClosedTurf {
  override type = "/turf/closed/indestructible/necropolis";
  override getSmoothUnderlayIcon(underlay: Overlay, _askingTurf: Turf, _adjacencyDir: number): boolean {
    underlay.icon = "icons/turf/floors";
    underlay.state = "necro1";
    return true;
  }
}
class BossWall extends IndestructibleClosedTurf {
  override type = "/turf/closed/indestructible/riveted/boss";
  override getSmoothUnderlayIcon(underlay: Overlay, _askingTurf: Turf, _adjacencyDir: number): boolean {
    underlay.icon = "icons/turf/floors";
    underlay.state = "basalt";
    return true;
  }
}

registerType("/turf/open/floor/plating/abductor", AlienPodPlating);
registerType("/turf/open/floor/plating/abductor2", AlienPlating);
registerType("/turf/open/floor/plating/ashplanet", AshPlating);
registerType("/turf/open/floor/plating/ashplanet/wateryrock", WateryRock);
registerType("/turf/open/floor/plating/beach", BeachPlating);
registerType("/turf/open/floor/plating/ironsand", IronSand);
registerType("/turf/open/indestructible/sound", SoundFloor);
registerType("/turf/open/indestructible/necropolis", NecropolisFloor);
registerType("/turf/open/indestructible/hierophant", HierophantFloor);
registerType("/turf/closed/indestructible/fakeglass", FakeGlass);
registerType("/turf/closed/indestructible/opsglass", FakeGlass);
registerType("/turf/closed/indestructible/necropolis", NecropolisWall);
registerType("/turf/closed/indestructible/riveted/boss", BossWall);
