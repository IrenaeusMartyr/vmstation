// The scanner gate, from game/machinery/scan_gate.dm: anyone living who walks under it is scanned for whatever the
// gate is set to look for (mindshields, nanites, disease, guns, warrants, species or nutrition), and it buzzes when
// the scan comes back positive (or negative, in reverse mode). An ID swipe locks the panel to that card's access.
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Machinery, BROKEN, NOPOWER } from "./machinery";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { securityRecordOf, CriminalStatus } from "../datacore";
import { naniteOf } from "../research/nanites";
import { diseasesOf } from "../disease/disease";
import { getOrgan } from "../medical/organs";
import { prompts } from "../input";
import { updateUIs, type UIHost } from "../ui";

const MODES = ["Off", "Mindshield", "Nanites", "Disease", "Guns", "Wanted", "Species", "Nutrition"];
const SEVERITIES = ["Positive", "Harmless", "Minor", "Medium", "Harmful", "Dangerous", "BIOHAZARD"];
/** get_disease_severity_value(): 1 to 7, or nothing for a severity it doesn't know */
const severityValue = (s: string | null | undefined) => (s && SEVERITIES.includes(s) ? SEVERITIES.indexOf(s) + 1 : 0);
/** Some species are not scannable, like abductors (too unknown), androids (too artificial) or skeletons (too magic) */
const SPECIES: Record<string, string> = { Human: "/datum/species/human", Lizardperson: "/datum/species/lizard", Flyperson: "/datum/species/fly", Plasmaman: "/datum/species/plasmaman", Jellyperson: "/datum/species/jelly", Podperson: "/datum/species/pod", Golem: "/datum/species/golem", Zombie: "/datum/species/zombie" };
const NUTRITION_LEVEL_FAT = 600;
const NUTRITION_LEVEL_STARVING = 150;

/** check_virus(): the most severe disease a scanner can see */
function checkVirus(m: Living): string | null {
  let threat = 0;
  let severity: string | null = null;
  for (const inf of diseasesOf(m)) {
    if (inf.def.hidden) continue;
    const v = severityValue(inf.def.severity);
    if (!threat || v > threat) {
      threat = v;
      severity = inf.def.severity;
    }
  }
  return severity;
}

/** is_species() is an istype check, so every golem counts as a golem and every slime person as a jellyperson */
function isSpecies(h: Human, want: string) {
  return h.species.isType(want);
}

function allContents(m: Movable): Movable[] {
  const out: Movable[] = [];
  const walk = (a: Movable) => {
    for (const c of a.contents as Movable[]) {
      out.push(c);
      walk(c);
    }
  };
  walk(m);
  return out;
}

export class ScannerGate extends Machinery implements UIHost {
  override type = "/obj/machinery/scanner_gate";
  nextBeep = 0;
  locked = false;
  scangateMode = "Off";
  diseaseThreshold = "Minor";
  naniteCloud = 0;
  detectSpecies = "/datum/species/human";
  /** If true, signals if the scan returns false */
  reverse = false;
  detectNutrition = NUTRITION_LEVEL_FAT;
  scanline = "passive";
  private scanlineTimer: TimerId | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [420, 320];

  override buildOverlays(): Overlay[] {
    return [{ icon: this.icon, state: this.scanline }];
  }
  /** set_scanline(): swap the scanline overlay, and go back to passive after `duration` */
  setScanline(type: string, duration = 0) {
    deltimer(this.scanlineTimer);
    this.scanline = type;
    this.updateIcon();
    if (duration) this.scanlineTimer = this.addTimer(() => this.setScanline("passive"), duration, TimerFlag.Stoppable);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.locked ? "<span class='notice'>The control panel is ID-locked. Swipe a valid ID to unlock it.</span>" : "<span class='notice'>The control panel is unlocked. Swipe an ID to lock it.</span>");
    return l;
  }
  override crossed(thing: Movable, old: Atom | null) {
    super.crossed(thing, old);
    if (!(this.stat & (BROKEN | NOPOWER)) && thing instanceof Living) this.performScan(thing);
  }
  override attackBy(item: Item, user: Mob) {
    const card = (item as Item & { getId?(): (Item & { access: number[] }) | null }).getId?.();
    if (card) {
      if (this.locked) {
        if (this.allowed(user)) {
          this.locked = false;
          this.reqAccess = [];
          user.toChat(`<span class='notice'>You unlock ${e(this.name)}.</span>`);
        }
      } else if (!this.emagged) {
        user.toChat(`<span class='notice'>You lock ${e(this.name)} with ${e(item.name)}.</span>`);
        this.reqAccess = [...card.access];
        this.locked = true;
      } else user.toChat(`<span class='warning'>You try to lock ${e(this.name)} with ${e(item.name)}, but nothing happens.</span>`);
      updateUIs(this);
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.locked = false;
    this.reqAccess = [];
    this.emagged = true;
    user?.toChat("<span class='notice'>You fry the ID checking system.</span>");
    return true;
  }
  /** perform_scan() */
  performScan(m: Living) {
    let beep = false;
    switch (this.scangateMode) {
      case "Off":
        return;
      case "Wanted":
        if (m instanceof Human) {
          const name = m.visibleName();
          const r = securityRecordOf(name);
          if (!r || r.fields.criminal === CriminalStatus.Arrest) beep = true;
        }
        break;
      case "Mindshield":
        if (m.hasTrait(Trait.Mindshield)) beep = true;
        break;
      case "Nanites": {
        const n = naniteOf(m);
        if (n && (!this.naniteCloud || n.cloudId === this.naniteCloud)) beep = true;
        break;
      }
      case "Disease":
        if (severityValue(checkVirus(m)) >= severityValue(this.diseaseThreshold)) beep = true;
        break;
      case "Species":
        if (m instanceof Human) {
          if (isSpecies(m, this.detectSpecies)) beep = true;
          // can detect dormant zombies
          if (this.detectSpecies === "/datum/species/zombie" && getOrgan(m, "zombie_infection")) beep = true;
        }
        break;
      case "Guns":
        beep = allContents(m).some((i) => i.isType("/obj/item/gun"));
        break;
      case "Nutrition":
        if (m instanceof Human) {
          if (m.nutrition <= this.detectNutrition && this.detectNutrition === NUTRITION_LEVEL_STARVING) beep = true;
          if (m.nutrition >= this.detectNutrition && this.detectNutrition === NUTRITION_LEVEL_FAT) beep = true;
        }
        break;
    }
    if (this.reverse) beep = !beep;
    if (beep) this.alarmBeep();
    else this.setScanline("scanning", 10);
    return beep;
  }
  /** alarm_beep() */
  alarmBeep() {
    if (this.nextBeep <= world.time) {
      this.nextBeep = world.time + 20;
      world.playSound(this, "sound/machines/scanbuzz.ogg", 100, false);
    }
    this.flickOverlay({ icon: this.icon, state: "alarm_light", layer: 1 }, 20);
    this.setScanline("alarm", 20);
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    const opts = (act: string, list: string[], current: string) => list.map((o) => (o === current ? `<span class='linkOn'>${e(o)}</span>` : `<a href='#' data-act='${act}' data-p='${e(JSON.stringify({ v: o }))}'>${e(o)}</a>`)).join(" ");
    const speciesName = Object.keys(SPECIES).find((k) => SPECIES[k] === this.detectSpecies) ?? this.detectSpecies;
    let html = `<div class='statusDisplay'><b>Scanning mode:</b> ${opts("set_mode", MODES, this.scangateMode)}<br>`;
    html += `<b>Scan for:</b> <a href='#' data-act='toggle_reverse'>${this.reverse ? "No match" : "Match"}</a></div><div class='statusDisplay'>`;
    if (this.scangateMode === "Nanites") html += `<b>Nanite cloud:</b> ${this.naniteCloud || "Any"} <a href='#' data-act='set_nanite_cloud'>Set</a>`;
    else if (this.scangateMode === "Disease") html += `<b>Disease threshold:</b> ${opts("set_disease_threshold", SEVERITIES, this.diseaseThreshold)}`;
    else if (this.scangateMode === "Species") html += `<b>Target species:</b> ${opts("set_target_species", Object.keys(SPECIES), speciesName)}`;
    else if (this.scangateMode === "Nutrition") html += `<b>Target nutrition:</b> ${opts("set_target_nutrition", ["Starving", "Obese"], this.detectNutrition === NUTRITION_LEVEL_STARVING ? "Starving" : "Obese")}`;
    else html += "No further settings.";
    return { html: html + "</div>" };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | Promise<boolean> {
    // can_interact(): a locked panel won't take input
    if (this.locked) return user.toChat("<span class='warning'>The control panel is ID-locked.</span>"), false;
    const v = String(params.v ?? "");
    if (action === "set_mode" && MODES.includes(v)) this.scangateMode = v;
    else if (action === "toggle_reverse") this.reverse = !this.reverse;
    else if (action === "set_disease_threshold" && SEVERITIES.includes(v)) this.diseaseThreshold = v;
    else if (action === "set_nanite_cloud") return this.setNaniteCloud(user);
    else if (action === "set_target_species" && SPECIES[v]) this.detectSpecies = SPECIES[v];
    else if (action === "set_target_nutrition" && (v === "Starving" || v === "Obese")) this.detectNutrition = v === "Starving" ? NUTRITION_LEVEL_STARVING : NUTRITION_LEVEL_FAT;
    else return false;
    return true;
  }
  private async setNaniteCloud(user: Mob): Promise<boolean> {
    const cloud = await prompts.num(user, "Scan Mode", "Set target nanite cloud", this.naniteCloud);
    if (cloud === null || this.destroyed || this.locked || !(user.adjacent(this) || user.isType("/mob/living/silicon"))) return false;
    this.naniteCloud = Math.min(100, Math.max(1, Math.round(cloud)));
    updateUIs(this);
    return true;
  }
}
registerType("/obj/machinery/scanner_gate", ScannerGate);
