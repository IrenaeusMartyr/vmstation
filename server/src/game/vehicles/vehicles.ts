// ridden vehicles: janicart, secway, atv, scooters, wheelchairs, the speedbike. ported (simplified) from
// modules/vehicles. buckle onto it (drag urself onto it), hold the key if it needs one, and steer
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Chair } from "../objects/structures";

export class Vehicle extends Chair {
  override type = "/obj/vehicle";
  override anchored = false;
  override density = true;
  /** deciseconds per tile */
  movedelay = 2;
  nextDrive = 0;

  keyType(): string | null {
    const k = initial<{ $type?: string } | string>(this.type, "keyType");
    return typeof k === "string" ? k : k?.$type ?? null;
  }

  /** the rider pressed a direction (Mob.relayMove calls this while buckled) */
  drive(rider: Mob, dir: number): boolean {
    if (Date.now() < this.nextDrive) return true;
    const key = this.keyType();
    if (key && !rider.held.some((h) => h?.isType(key))) {
      rider.toChat(`<span class='warning'>You'll need the keys in one of your hands to drive ${escapeHtml(this.name)}.</span>`);
      this.nextDrive = Date.now() + 1000;
      return true;
    }
    // wheelchairs need hands to push the wheels. no hands, no zoom
    if (this.isType("/obj/vehicle/ridden/wheelchair") && !rider.hasHands()) return true;
    this.nextDrive = Date.now() + this.movedelay * 100;
    this.glideMs = this.movedelay * 100;
    this.step(dir);
    this.dir = dir;
    for (const m of this.buckledMobs) m.dir = dir;
    return true;
  }
}

registerType("/obj/vehicle", Vehicle);
