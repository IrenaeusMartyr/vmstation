// Ported from game/machinery/doppler_array.dm (the tachyon-doppler array, the research array that sells bomb data,
// and the bomb radar built into the research director's hardsuit helmet) and
// modules/reagents/chemistry/machinery/smoke_machine.dm (the smoke machine).
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { dirTo, dirName, turnDir } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { openUI, type UIHost } from "../ui";
import { SSresearch, TECHWEB_BOMB_POINTCAP, TECHWEB_POINT_TYPE_DEFAULT, type Techweb } from "../research/techweb";
import { departmentBudgets } from "../economy";
import { HardsuitHelmet } from "../items/clothing_toggles";
import { Reagents, REAGENTS } from "../reagents/holder";
import { GlassContainer } from "../reagents/containers";
import { SmokeMachineSpread } from "../effects/smoke";
import { partRating } from "./construction";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;

// ---- the tachyon-doppler array ----
export class DopplerArray extends Machinery implements UIHost {
  override type = "/obj/machinery/doppler_array";
  /** Deciseconds between reports */
  cooldown = 10;
  nextAnnounce = 0;
  maxDist = 150;
  messageLog: string[] = [];
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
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
  /** Alt-click turns the dish clockwise */
  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    this.dir = turnDir(this.dir, 90);
    user.toChat(`<span class='notice'>You adjust ${e(this.name)}'s dish to face to the ${dirName(this.dir)}.</span>`);
    this.playSound("sound/items/screwdriver2.ogg", 50, true);
    return true;
  }
  senseExplosion(epicenter: Turf, dev: number, heavy: number, light: number, took: number, origDev: number, origHeavy: number, origLight: number) {
    if (this.stat & NOPOWER) return false;
    const zone = this.getTurf();
    if (!zone || zone.z !== epicenter.z) return false;
    if (this.nextAnnounce > Date.now()) return false;
    this.nextAnnounce = Date.now() + this.cooldown * 100;
    const distance = Math.max(Math.abs(epicenter.x - zone.x), Math.abs(epicenter.y - zone.y));
    if (distance > this.maxDist) return false;
    if (!(dirTo(zone.x, zone.y, epicenter.x, epicenter.y) & this.dir)) return false;
    const messages = [
      "Explosive disturbance detected.",
      `Epicenter at: grid (${epicenter.x},${epicenter.y}). Temporal displacement of tachyons: ${took.toFixed(3)} seconds.`,
      `Factual: Epicenter radius: ${dev}. Outer radius: ${heavy}. Shockwave radius: ${light}.`,
    ];
    // A capped bomb reports its theoretical size
    if (dev < origDev || heavy < origHeavy || light < origLight) messages.push(`Theoretical: Epicenter radius: ${origDev}. Outer radius: ${origHeavy}. Shockwave radius: ${origLight}.`);
    for (const m of messages) this.say(m);
    this.messageLog.push(messages.join(" "));
    return true;
  }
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
  // The research director's hardsuit helmet has an integrated array with no facing and a short range
  for (const a of world.instancesOf(HardsuitHelmet)) {
    if (!a.isType("/obj/item/clothing/head/helmet/space/hardsuit/rd")) continue;
    const t = a.getTurf();
    if (!t || t.z !== epicenter.z || Math.max(Math.abs(t.x - epicenter.x), Math.abs(t.y - epicenter.y)) > 21) continue;
    a.displayVisorMessage(`Explosion detected! Epicenter: ${dev}, Outer: ${heavy}, Shock: ${light}`);
  }
});

// ---- the smoke machine ----
const REAGENTS_BASE_VOLUME = 100;

export class SmokeMachine extends Machinery implements UIHost {
  override type = "/obj/machinery/smoke_machine";
  reagents!: Reagents;
  efficiency = 10;
  on = false;
  /** Displayed range is 3 * setting */
  setting = 1;
  maxRange = 3;
  uiKind = "tgui_page";
  uiSize: [number, number] = [450, 350];
  override initialize() {
    this.reagents = new Reagents(REAGENTS_BASE_VOLUME, this);
    super.initialize();
  }
  refreshParts() {
    const volume = REAGENTS_BASE_VOLUME + REAGENTS_BASE_VOLUME * partRating(this, "/obj/item/stock_parts/matter_bin");
    this.reagents.maxVolume = volume;
    if (volume < this.reagents.total) {
      this.reagents.reaction(this.getTurf()!, 1);
      this.reagents.clear();
    }
    this.efficiency = 9 + partRating(this, "/obj/item/stock_parts/capacitor");
    this.maxRange = Math.max(3, 1 + partRating(this, "/obj/item/stock_parts/manipulator"));
  }
  override updateIcon() {
    this.iconState = !this.isOperational() || !this.on || !this.reagents?.total ? (this.panelOpen ? "smoke0-o" : "smoke0") : "smoke1";
  }
  override process() {
    if (!this.isOperational()) return;
    if (!this.reagents.total) {
      if (this.on) {
        this.on = false;
        this.updateIcon();
      }
      return;
    }
    const t = this.getTurf();
    if (!this.on || !t || t.contents.some((c) => c.isType("/obj/effect/particle_effect/smoke"))) return;
    this.updateIcon();
    this.puff(t);
  }
  /** One cloud: up to 20 units ride along, and the machine uses up a little more the less efficient it is */
  puff(t: Turf) {
    new SmokeMachineSpread().setUpMachine(this.reagents, this.setting * 3, this.efficiency, t).start();
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof GlassContainer && item.reagents.total) {
      const n = item.reagents.transferTo(this.reagents, item.amountPerTransferFromThis);
      if (n) {
        user.toChat(`<span class='notice'>You transfer ${Math.round(n)} units of the solution to ${e(this.name)}.</span>`);
        this.updateIcon();
        return true;
      }
    }
    if (item.isTool("wrench") && !this.panelOpen) {
      this.anchored = !this.anchored;
      this.on = false;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      item.playSound("sound/items/ratchet.ogg", 50, true);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    let html = `<div class='statusDisplay'><b>Power:</b> ${link("power", this.on ? "On" : "Off")}<br>`;
    html += `<b>Range:</b> ${Array.from({ length: this.maxRange }, (_, i) => (i + 1 === this.setting ? `<b>${(i + 1) * 3}</b>` : link("setting", String((i + 1) * 3), { amount: i + 1 }))).join(" ")}</div>`;
    html += `<h3>Tank (${Math.round(this.reagents.total)}/${this.reagents.maxVolume})</h3>`;
    html += this.reagents.list.length ? this.reagents.list.map((r) => `${e(REAGENTS.get(r.type)?.name ?? r.type)}: ${Math.round(r.volume * 10) / 10}u`).join("<br>") : "Empty.";
    html += `<br><br>${link("purge", "Purge")}`;
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.anchored) return false;
    switch (action) {
      case "purge":
        this.reagents.clear();
        this.updateIcon();
        return true;
      case "setting": {
        const n = Number(params.amount);
        if (Number.isInteger(n) && n >= 1 && n <= this.maxRange) this.setting = n;
        return true;
      }
      case "power": {
        this.on = !this.on;
        this.updateIcon();
        if (this.on) {
          const what = this.reagents.list.map((r) => REAGENTS.get(r.type)?.name ?? r.type).join(", ") || "nothing";
          log(LogCategory.Attack, `${user.ckey} activated a smoke machine that contains ${what} at ${this.x},${this.y},${this.z}`);
          for (const a of world.players) if (a.isAdmin()) a.toChat(`<span class='adminnotice'>${e(user.ckey ?? user.name)} activated a smoke machine that contains ${e(what)} at ${e(this.getTurf()?.area.name ?? "")}.</span>`);
        }
        return true;
      }
    }
    return false;
  }
  override destroy() {
    const t = this.getTurf();
    if (t && this.reagents?.total) this.reagents.reaction(t, 1);
    super.destroy();
  }
}

registerType("/obj/machinery/doppler_array", DopplerArray);
registerType("/obj/machinery/doppler_array/research", ResearchDopplerArray);
registerType("/obj/machinery/doppler_array/research/science", ScienceDopplerArray);
registerType("/obj/machinery/smoke_machine", SmokeMachine);
