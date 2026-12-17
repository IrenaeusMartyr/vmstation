// Ported from game/machinery/doppler_array.dm (the tachyon-doppler array, the research array that sells bomb data,
// and the bomb radar built into the research director's hardsuit helmet).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { dirTo, dirName } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { openUI, type UIHost } from "../ui";
import { SSresearch, TECHWEB_BOMB_POINTCAP, TECHWEB_POINT_TYPE_DEFAULT, type Techweb } from "../research/techweb";
import { departmentBudgets } from "../economy";
import { addSimpleRotation } from "../components/simple_rotation";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;

// ---- the tachyon-doppler array ----
export class DopplerArray extends Machinery implements UIHost {
  override type = "/obj/machinery/doppler_array";
  /** Deciseconds between reports */
  cooldown = 10;
  nextAnnounce = 0;
  maxDist = 150;
  /** Built into a hardsuit helmet: it senses in every direction, and reports on the visor */
  integrated = false;
  messageLog: string[] = [];
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  override initialize() {
    super.initialize();
    addSimpleRotation(this, { afterRotation: (user) => this.rotMessage(user) });
  }
  override powerChange() {
    super.powerChange();
    if (this.stat & BROKEN) this.iconState = "tdoppler-broken";
    else if (this.powered() && this.anchored) {
      this.iconState = "tdoppler";
      this.stat &= ~NOPOWER;
    } else {
      this.iconState = "tdoppler-off";
      this.stat |= NOPOWER;
    }
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const html = this.messageLog.map((m, i) => `Log recording #${i + 1}: ${e(m)}<br/><br>`).join("") + `${link("delete_log", "Delete logs")}<br><hr>`;
    return { html };
  }
  uiAct(_user: Mob, action: string) {
    if (action !== "delete_log") return false;
    this.messageLog = [];
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      const t = this.getTurf();
      if (!this.anchored && t && !t.isType("/turf/open/space")) {
        this.anchored = true;
        user.toChat(`<span class='notice'>You fasten ${e(this.name)}.</span>`);
      } else if (this.anchored) {
        this.anchored = false;
        user.toChat(`<span class='notice'>You unfasten ${e(this.name)}.</span>`);
      }
      this.powerChange();
      item.playSound("sound/items/ratchet.ogg", 50, true);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** rot_message() */
  private rotMessage(user: Mob | null) {
    user?.toChat(`<span class='notice'>You adjust ${e(this.name)}'s dish to face to the ${dirName(this.dir)}.</span>`);
    this.playSound("sound/items/screwdriver2.ogg", 50, true);
  }
  senseExplosion(epicenter: Turf, dev: number, heavy: number, light: number, took: number, origDev: number, origHeavy: number, origLight: number) {
    if (this.stat & NOPOWER) return false;
    const zone = this.getTurf();
    if (!zone || zone.z !== epicenter.z) return false;
    if (this.nextAnnounce > Date.now()) return false;
    this.nextAnnounce = Date.now() + this.cooldown * 100;
    const distance = Math.max(Math.abs(epicenter.x - zone.x), Math.abs(epicenter.y - zone.y));
    if (distance > this.maxDist) return false;
    if (!(dirTo(zone.x, zone.y, epicenter.x, epicenter.y) & this.dir) && !this.integrated) return false;
    const messages = [
      "Explosive disturbance detected.",
      `Epicenter at: grid (${epicenter.x},${epicenter.y}). Temporal displacement of tachyons: ${took.toFixed(3)} seconds.`,
      `Factual: Epicenter radius: ${dev}. Outer radius: ${heavy}. Shockwave radius: ${light}.`,
    ];
    // A capped bomb reports its theoretical size
    if (dev < origDev || heavy < origHeavy || light < origLight) messages.push(`Theoretical: Epicenter radius: ${origDev}. Outer radius: ${origHeavy}. Shockwave radius: ${origLight}.`);
    if (this.integrated) {
      const helm = this.loc as (Atom & { displayVisorMessage?(msg: string): void }) | null;
      if (!helm?.isType("/obj/item/clothing/head/helmet/space/hardsuit")) return false;
      helm.displayVisorMessage?.(`Explosion detected! Epicenter: ${dev}, Outer: ${heavy}, Shock: ${light}`);
    } else for (const m of messages) this.say(m);
    this.messageLog.push(messages.join(" "));
    return true;
  }
}

/** Portable version, built into EOD equipment. It simply provides an explosion's three damage levels */
export class IntegratedDopplerArray extends DopplerArray {
  override type = "/obj/machinery/doppler_array/integrated";
  override integrated = true;
  override maxDist = 21; // Should detect most explosions in hearing range.
}

/** The research array: bomb data is worth points and money, but only the biggest bomb so far counts */
export class ResearchDopplerArray extends DopplerArray {
  override type = "/obj/machinery/doppler_array/research";
  linkedTechweb: Techweb | null = null;
  // probably needs a way to ignore admin explosives later on
  override senseExplosion(epicenter: Turf, dev: number, heavy: number, light: number, took: number, origDev: number, origHeavy: number, origLight: number) {
    if (!super.senseExplosion(epicenter, dev, heavy, light, took, origDev, origHeavy, origLight)) return false;
    const T = this.linkedTechweb;
    if (!T) {
      this.say("Warning: No linked research system!");
      return true;
    }
    let pointGain = 0;
    // The Point Calculator
    if (origLight < 10) {
      this.say("Explosion not large enough for research calculations.");
      return true;
    } else if (origLight < 4500) pointGain = (83300 * origLight) / (origLight + 3000);
    else pointGain = TECHWEB_BOMB_POINTCAP;
    // The Point Capper
    if (pointGain > T.largestBombValue) {
      if (pointGain <= TECHWEB_BOMB_POINTCAP || T.largestBombValue < TECHWEB_BOMB_POINTCAP) {
        const oldTechLargestBombValue = T.largestBombValue; // held so we can pull old before we do math
        T.largestBombValue = pointGain;
        pointGain -= oldTechLargestBombValue;
        pointGain = Math.min(pointGain, TECHWEB_BOMB_POINTCAP);
      } else {
        T.largestBombValue = TECHWEB_BOMB_POINTCAP;
        pointGain = 1000;
      }
      departmentBudgets.SCI += pointGain;
      T.addPointType(TECHWEB_POINT_TYPE_DEFAULT, pointGain);
      this.say(`Explosion details and mixture analyzed and sold to the highest bidder for $${pointGain}, with a reward of ${pointGain} points.`);
    } else {
      // you've made smaller bombs
      this.say("Data already captured. Aborting.");
    }
    return true;
  }
}

/** /obj/machinery/doppler_array/research/science: linked to the science techweb */
export class ScienceDopplerArray extends ResearchDopplerArray {
  override type = "/obj/machinery/doppler_array/research/science";
  override initialize() {
    super.initialize();
    this.linkedTechweb = SSresearch.scienceTech;
  }
}

world.events.on("explosionSensed", (epicenter: Turf, dev: number, heavy: number, light: number, took: number, oDev: number, oHeavy: number, oLight: number) => {
  for (const a of [...world.instancesOf(DopplerArray)]) a.senseExplosion(epicenter, dev, heavy, light, took, oDev, oHeavy, oLight);
});

registerType("/obj/machinery/doppler_array", DopplerArray);
registerType("/obj/machinery/doppler_array/integrated", IntegratedDopplerArray);
registerType("/obj/machinery/doppler_array/research", ResearchDopplerArray);
registerType("/obj/machinery/doppler_array/research/science", ScienceDopplerArray);
