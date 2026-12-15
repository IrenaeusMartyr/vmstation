// t-ray scanners (see the pipes and cables under the floor) and mining scanners (ping the rock for ore).
// Ported from devices/scanners.dm and mining/equipment/mineral_scanner.dm
import { world } from "../../engine/world";
import { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Mineral } from "../turfs/turfs";

/** t_ray_scan(): the hidden underfloor objects within `distance` (and anything T_RAY_VISIBLE) flicked to the viewer,
 *  half see-through, for `flickTime` deciseconds */
export function tRayScan(viewer: Mob, flickTime = 8, distance = 3) {
  if (!viewer.client) return;
  viewer.trayUntil = Date.now() + flickTime * 100;
  viewer.trayRange = distance;
}

export class TRayScanner extends Item {
  override type = "/obj/item/t_scanner";
  on = false;
  override attackSelf(user: Mob) {
    void user;
    this.toggle();
  }
  toggle() {
    this.on = !this.on;
    this.iconState = this.iconState.slice(0, -1) + (this.on ? "1" : "0");
    if (this.on) SSobj.processing.add(this);
    else SSobj.processing.delete(this);
  }
  override cyborgUnequip(_user: Mob) {
    if (!this.on) return;
    this.toggle();
  }
  process() {
    if (!this.on) return PROCESS_KILL;
    this.scan();
  }
  scan() {
    // t_ray_scan(loc): only when worn or held directly, never from inside a bag
    if (this.loc instanceof Mob) tRayScan(this.loc);
  }
}

/** Ping every ore-bearing rock in range so it lights up for a few seconds */
export function mineralScanPulse(t: Turf, range = 7) {
  if (!typeExists("/obj/effect/temp_visual/mining_overlay")) return;
  for (const n of world.turfsInRange(t, range)) {
    if (!(n instanceof Mineral) || !n.scanState) continue;
    for (const old of n.contents.filter((c) => c.isType("/obj/effect/temp_visual/mining_overlay"))) old.qdel();
    const fx = world.spawn("/obj/effect/temp_visual/mining_overlay", n);
    fx.iconState = n.scanState;
    if (n.scanIcon) fx.icon = n.scanIcon;
    fx.pixelX = -224;
    fx.pixelY = -224;
  }
}

/** The automatic ones: switch it on and it pings by itself */
export class AdvMiningScanner extends TRayScanner {
  override type = "/obj/item/t_scanner/adv_mining_scanner";
  cooldown = 35;
  range = 7;
  private nextPing = 0;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/t_scanner/adv_mining_scanner/cyborg")) this.toggle();
  }
  override scan() {
    const t = this.getTurf();
    if (!t || Date.now() < this.nextPing) return;
    this.nextPing = Date.now() + this.cooldown * 100;
    mineralScanPulse(t, this.range);
  }
}

/** The manual one: click it */
export class MiningScanner extends Item {
  override type = "/obj/item/mining_scanner";
  cooldown = 35;
  private nextPing = 0;
  override attackSelf(user: Mob) {
    if (!user.client || Date.now() < this.nextPing) return;
    this.nextPing = Date.now() + this.cooldown * 100;
    const t = user.getTurf();
    if (t) mineralScanPulse(t, 7);
  }
}

registerType("/obj/item/t_scanner", TRayScanner);
registerType("/obj/item/t_scanner/adv_mining_scanner", AdvMiningScanner);
/** /obj/item/mining_scanner/admin: shows every ore there is, for good */
export class AdminMiningScanner extends MiningScanner {
  override type = "/obj/item/mining_scanner/admin";
  override attackSelf() {
    for (const lvl of world.levels) for (const M of lvl?.turfs ?? []) if (M instanceof Mineral && M.scanState) M.iconState = M.scanState;
    this.qdel();
  }
}

registerType("/obj/item/mining_scanner", MiningScanner);
registerType("/obj/item/mining_scanner/admin", AdminMiningScanner);
