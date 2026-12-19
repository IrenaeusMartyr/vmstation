// The DNA Vault, from code/modules/station_goals/dna_vault.dm. Cargo ships DNA samplers and the vault board; the
// crew probes animals, rare harvest-ready plants and people, then uploads the samples into the vault. Once it holds
// enough of each, everyone who opens it is offered two of seven genetic upgrades and can take one.
import { ON_FOOT } from "../mobs/living";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { Machinery } from "../machinery/machinery";
import { openUI } from "../ui";
import { Human } from "../mobs/human";
import { Monkey } from "../mobs/monkey";
import { SimpleAnimal } from "../mobs/simple";
import { HydroTray } from "../botany/hydroponics";
import { getDNA } from "../genetics/dna";
import { getOrgan } from "../medical/organs";
import { StationGoal, GOAL_TYPES, goalOf } from "./goals";
import { Filler } from "./bsa";
import { rand } from "../util";

const VAULT_TOXIN = "Toxin Adaptation";
const VAULT_NOBREATH = "Lung Enhancement";
const VAULT_FIREPROOF = "Thermal Regulation";
const VAULT_STUNTIME = "Neural Repathing";
const VAULT_ARMOUR = "Bone Reinforcement";
const VAULT_SPEED = "Leg Muscle Stimulus";
const VAULT_QUICK = "Arm Muscle Stimulus";
const POWERS = [VAULT_TOXIN, VAULT_NOBREATH, VAULT_FIREPROOF, VAULT_STUNTIME, VAULT_ARMOUR, VAULT_SPEED, VAULT_QUICK];

/** Seeds with rarity: the non-standard plants */
function nonStandardPlantsCount() {
  return subtypesOf("/obj/item/seeds").filter((t) => Number(resolvedVars(t).rarity ?? 0) > 0).length;
}

export class DnaVaultGoal extends StationGoal {
  override type = "/datum/station_goal/dna_vault";
  override name = "DNA Vault";
  override packs = ["/datum/supply_pack/engineering/dna_vault", "/datum/supply_pack/engineering/dna_probes"];
  // might be too few given ~15 roundstart stationside ones
  animalCount = rand(15, 20);
  humanCount: number;
  plantCount: number;
  constructor() {
    super();
    // 75%+ of the roundstart population
    const ready = Math.max(1, [...world.mobs].filter((m) => m instanceof Human && m.userkey).length);
    this.humanCount = rand(Math.round(0.75 * ready), ready);
    const rare = nonStandardPlantsCount();
    this.plantCount = rand(Math.round(0.5 * rare), Math.round(0.7 * rare));
  }
  override getReport() {
    return `Our long term prediction systems indicate a 99% chance of system-wide cataclysm in the near future.
We need you to construct a DNA Vault aboard your station.

The DNA Vault needs to contain samples of:
${this.animalCount} unique animal data
${this.plantCount} unique non-standard plant data
${this.humanCount} unique sapient humanoid DNA data

Base vault parts are available for shipping via cargo.`;
  }
  override checkCompletion() {
    if (super.checkCompletion()) return true;
    for (const v of world.instancesOf(DnaVault)) if (v.animals.size >= this.animalCount && v.plants.size >= this.plantCount && v.dna.size >= this.humanCount) return true;
    return false;
  }
}
GOAL_TYPES.push(DnaVaultGoal);

export class DnaProbe extends Item {
  override type = "/obj/item/dna_probe";
  animals = new Set<string>();
  plants = new Set<string>();
  dna = new Set<string>();
  override initialize() {
    super.initialize();
    // The typetree's list() defaults land on these; they're sets here
    this.clearData();
  }
  clearData() {
    this.animals = new Set();
    this.plants = new Set();
    this.dna = new Set();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    // tray plants
    if (target instanceof HydroTray) {
      const s = target.myseed;
      if (!s) return;
      // So it's a bit harder
      if (!target.harvest) return user.toChat("<span class='warning'>Plant needs to be ready to harvest to perform full data scan.</span>");
      if (this.plants.has(s.type)) return user.toChat("<span class='notice'>Plant data already present in local storage.</span>");
      this.plants.add(s.type);
      return user.toChat("<span class='notice'>Plant data added to local storage.</span>");
    }
    // animals
    if (target instanceof SimpleAnimal || target instanceof Monkey || target.isType("/mob/living/carbon/alien")) {
      // simple approximation of being an animal, not a robot or similar
      if (target instanceof SimpleAnimal && !resolvedVars(target.type).healable) return user.toChat("<span class='warning'>No compatible DNA detected</span>");
      if (this.animals.has(target.type)) return user.toChat("<span class='notice'>Animal data already present in local storage.</span>");
      this.animals.add(target.type);
      return user.toChat("<span class='notice'>Animal data added to local storage.</span>");
    }
    // humans
    if (target instanceof Human) {
      const ui = getDNA(target).uniIdentity;
      if (this.dna.has(ui)) return user.toChat("<span class='notice'>Humanoid data already present in local storage.</span>");
      this.dna.add(ui);
      user.toChat("<span class='notice'>Humanoid data added to local storage.</span>");
    }
  }
}

export class DnaVault extends Machinery {
  override type = "/obj/machinery/dna_vault";
  override density = true;
  override anchored = true;
  // High defaults so it's not completed automatically if there's no station goal
  animalsMax = 100;
  plantsMax = 100;
  dnaMax = 100;
  animals = new Set<string>();
  plants = new Set<string>();
  dna = new Set<string>();
  completed = false;
  /** power_lottery: each person's two choices, emptied once they pick */
  powerLottery = new Map<Mob, string[]>();
  fillers: Filler[] = [];
  uiKind = "browse";
  uiSize: [number, number] = [350, 400];

  override initialize() {
    super.initialize();
    // The typetree's list() defaults land on these; they're sets and a map here
    this.animals = new Set();
    this.plants = new Set();
    this.dna = new Set();
    this.powerLottery = new Map();
    this.fillers = [];
    this.pixelX = -32;
    this.pixelY = -64;
    for (const [dx, dy] of [[1, 0], [-1, 0], [1, -1], [-1, -1], [1, -2], [-1, -2]]) {
      const t = world.turfAt(this.x + dx, this.y + dy, this.z);
      if (!t) continue;
      const f = world.spawn<Filler>("/obj/structure/filler", t);
      f.parent = this;
      this.fillers.push(f);
    }
    const g = goalOf(DnaVaultGoal);
    if (g) {
      this.animalsMax = g.animalCount;
      this.plantsMax = g.plantCount;
      this.dnaMax = g.humanCount;
    }
  }
  override destroy() {
    for (const f of this.fillers) f.qdel();
    this.fillers = [];
    super.destroy();
  }
  override attackHand(user: Mob) {
    this.rollPowers(user);
    openUI(user, this);
    return true;
  }
  rollPowers(user: Mob) {
    if (this.powerLottery.has(user)) return;
    const pool = [...POWERS];
    const pickOne = () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    this.powerLottery.set(user, [pickOne(), pickOne()]);
  }
  uiData(user: Mob) {
    const bar = (label: string, n: number, max: number) => `${label}: ${n} / ${max}<br>`;
    let html = "<h3>DNA Vault Database</h3>";
    html += bar("Human DNA", this.dna.size, this.dnaMax) + bar("Plant DNA", this.plants.size, this.plantsMax) + bar("Animal DNA", this.animals.size, this.animalsMax);
    const choices = this.powerLottery.get(user) ?? [];
    if (this.completed && choices.length) {
      html += "<hr><b>Personal Gene Therapy:</b><br>";
      for (const c of choices) html += `<a href='#' data-act='gene' data-p='${e(JSON.stringify({ choice: c }))}'>${e(c)}</a><br>`;
    }
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "gene" || !(user instanceof Human)) return false;
    this.upgrade(user, String(params.choice));
    return true;
  }
  checkGoal() {
    if (this.plants.size >= this.plantsMax && this.animals.size >= this.animalsMax && this.dna.size >= this.dnaMax) this.completed = true;
  }
  override attackBy(item: Item, user: Mob) {
    if (!(item instanceof DnaProbe)) return super.attackBy(item, user);
    let uploaded = 0;
    for (const [mine, theirs] of [[this.plants, item.plants], [this.animals, item.animals], [this.dna, item.dna]] as const) {
      for (const x of theirs) if (!mine.has(x)) {
        uploaded++;
        mine.add(x);
      }
    }
    this.checkGoal();
    user.toChat(`<span class='notice'>${uploaded} new datapoints uploaded.</span>`);
    return true;
  }
  upgrade(h: Human, kind: string) {
    if (!this.powerLottery.get(h)?.includes(kind)) return;
    switch (kind) {
      case VAULT_TOXIN: {
        h.toChat("<span class='notice'>You feel resistant to airborne toxins.</span>");
        const lungs = getOrgan(h, "lungs") as { toxBreathDamMin?: number; toxBreathDamMax?: number } | null;
        if (lungs) lungs.toxBreathDamMin = lungs.toxBreathDamMax = 0;
        h.traits.add(Trait.VirusImmune);
        break;
      }
      case VAULT_NOBREATH:
        h.toChat("<span class='notice'>Your lungs feel great.</span>");
        h.traits.add(Trait.NoBreath);
        break;
      case VAULT_FIREPROOF:
        h.toChat("<span class='notice'>You feel fireproof.</span>");
        h.species.burnmod = 0.5;
        h.traits.add(Trait.ResistHeat);
        h.traits.add(Trait.NoFire);
        break;
      case VAULT_STUNTIME:
        h.toChat("<span class='notice'>Nothing can keep you down for long.</span>");
        h.species.stunmod = 0.5;
        break;
      case VAULT_ARMOUR:
        h.toChat("<span class='notice'>You feel tough.</span>");
        h.species.armor = 30;
        h.traits.add(Trait.PiercImmune);
        break;
      case VAULT_SPEED:
        h.toChat("<span class='notice'>Your legs feel faster.</span>");
        h.addMovespeedModifier("dna_vault", -1, ON_FOOT);
        break;
      case VAULT_QUICK:
        h.toChat("<span class='notice'>Your arms move as fast as lightning.</span>");
        h.nextMoveModifier = 0.5;
        break;
    }
    this.powerLottery.set(h, []);
  }
}

registerType("/obj/item/dna_probe", DnaProbe);
registerType("/obj/machinery/dna_vault", DnaVault);
