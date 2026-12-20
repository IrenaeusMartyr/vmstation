// The simple alien mobs (simple_animal/hostile/alien.dm): hunters, sentinels spitting neurotoxin, drones planting
// weeds and queens planting weeds and (if not sterile) laying eggs while idle, all hurt badly by heat and a little by
// cold, and the lusty xenomorph maid cleaning wherever it walks and whatever it "attacks"; and the hivebots
// (hivebot.dm), lighting up red and shouting when they spot an intruder and blowing apart when killed, with
// the beacon that brings them (structures/hivebot.dm)
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Intent } from "../../../engine/mob";
import { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { initial } from "../../../engine/typetree";
import { HostileAnimal, AIStatus } from "../simple";
import { cleaningElementClean } from "../../effects/cleaning";
import { CLEAN_STRENGTH_BLOOD } from "../../forensics";
import { doSparks } from "../../effects/effects";
import { doSmoke } from "../../effects/smoke";
import { Structure } from "../../objects/structures";
import { aIntentChange } from "../../keybindings";
import { pick, prob, rand } from "../../util";

/** COLOR_RED_LIGHT */
const COLOR_RED_LIGHT = "#FF3333";
const ALIEN = "/mob/living/simple_animal/hostile/alien";
const WEEDS_NODE = "/obj/structure/alien/weeds/node";
const EGG = "/obj/structure/alien/egg";

/** /mob/living/simple_animal/hostile/alien: the alien hunter, and the base of the others */
export class AlienMob extends HostileAnimal {
  override type = ALIEN;

  /** SpreadPlants(): a weed node where it stands, if there isn't one */
  spreadPlants() {
    const T = this.loc;
    if (!T?.isTurf() || T.isType("/turf/open/space")) return;
    if (T.contents.some((c) => c.isType(WEEDS_NODE))) return;
    this.visibleMessage(`<span class='alertalien'>${escapeHtml(this.name)} has planted some alien weeds!</span>`);
    world.spawn(WEEDS_NODE, T);
  }

  /** LayEggs(): an egg where it stands, if there isn't one */
  layEggs() {
    const T = this.loc;
    if (!T?.isTurf() || T.isType("/turf/open/space")) return;
    if (T.contents.some((c) => c.isType(EGG))) return;
    this.visibleMessage(`<span class='alertalien'>${escapeHtml(this.name)} has laid an egg!</span>`);
    world.spawn(EGG, T);
  }

  /** handle_temperature_damage(): the cold stings, the heat burns */
  override handleTemperatureDamage() {
    if (this.bodytemperature < this.minbodytemp) this.adjustBruteLoss(2);
    else if (this.bodytemperature > this.maxbodytemp) this.adjustBruteLoss(20);
  }
}

/** /mob/living/simple_animal/hostile/alien/drone: plants weeds now and then while idle */
export class AlienDrone extends AlienMob {
  override type = `${ALIEN}/drone`;
  /** initial(plant_cooldown) */
  static readonly PLANT_COOLDOWN = 3000;
  plantCooldown = AlienDrone.PLANT_COOLDOWN;
  plantsOff = 0;

  override handleAutomatedAction(): unknown {
    // AIStatus is off
    if (!super.handleAutomatedAction()) return 0;
    this.plantCooldown--;
    if (this.aiStatus === AIStatus.Idle && !this.plantsOff && prob(10) && this.plantCooldown <= 0) {
      this.plantCooldown = AlienDrone.PLANT_COOLDOWN;
      this.spreadPlants();
    }
    return 1;
  }
}

/** /mob/living/simple_animal/hostile/alien/queen: plants weeds and, unless sterile, lays eggs while idle */
export class AlienQueen extends AlienMob {
  override type = `${ALIEN}/queen`;
  /** initial(egg_cooldown) and initial(plant_cooldown) */
  static readonly EGG_COOLDOWN = 3000;
  static readonly PLANT_COOLDOWN = 3000;
  sterile = 1;
  plantsOff = 0;
  eggCooldown = AlienQueen.EGG_COOLDOWN;
  plantCooldown = AlienQueen.PLANT_COOLDOWN;

  override handleAutomatedAction(): unknown {
    // AIStatus is off
    if (!super.handleAutomatedAction()) return 0;
    this.eggCooldown--;
    this.plantCooldown--;
    if (this.aiStatus === AIStatus.Idle) {
      if (!this.plantsOff && prob(10) && this.plantCooldown <= 0) {
        this.plantCooldown = AlienQueen.PLANT_COOLDOWN;
        this.spreadPlants();
      }
      if (!this.sterile && prob(10) && this.eggCooldown <= 0) {
        this.eggCooldown = AlienQueen.EGG_COOLDOWN;
        this.layEggs();
      }
    }
    return 1;
  }
}

/** /mob/living/simple_animal/hostile/alien/maid: cleans every tile it walks onto, and cleans or polishes what it "attacks" */
export class AlienMaid extends AlienMob {
  override type = `${ALIEN}/maid`;

  /** The cleaning element */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    cleaningElementClean(this);
  }

  override attackTarget(t: Atom): boolean {
    if (!(t instanceof Movable)) return false;
    if (t.isType("/obj/effect/decal/cleanable")) {
      this.visibleMessage(`${escapeHtml(this.name)} cleans up ${escapeHtml(t.name)}.`);
      t.qdel();
      return true;
    }
    world.events.emit("cleanAct", t, CLEAN_STRENGTH_BLOOD);
    this.visibleMessage(`${escapeHtml(this.name)} polishes ${escapeHtml(t.name)}.`);
    return true;
  }
}

// ---- hivebots ----
/** /mob/living/simple_animal/hostile/hivebot: red-lit and attacking once it spots something, and back to help intent when it loses it */
export class Hivebot extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/hivebot";
  alertLight: Atom | null = null;

  override initialize() {
    super.initialize();
    this.deathmessage = `${this.name} blows apart!`;
  }

  override aggro() {
    super.aggro();
    aIntentChange(this, Intent.Harm);
    if (prob(5)) this.say(pick(["INTRUDER DETECTED!", "CODE 7-34.", "101010!!"]));
  }

  override loseAggro() {
    super.loseAggro();
    aIntentChange(this, Intent.Help);
  }

  /** a_intent_change() */
  override intentChanged() {
    this.updateIcons();
  }

  /** update_icons(): the attack sprite and a red light on anything but help intent */
  updateIcons() {
    this.alertLight?.qdel();
    this.alertLight = null;
    const base = String(initial(this.type, "iconState") ?? this.iconState);
    if (this.intent !== Intent.Help) {
      this.iconState = `${base}_attack`;
      this.alertLight = this.mobLight(COLOR_RED_LIGHT, 6, 0.4);
    } else this.iconState = base;
  }

  override death(_gibbed = false) {
    doSparks(3, true, this);
    super.death(true);
  }

  override destroy() {
    this.alertLight?.qdel();
    this.alertLight = null;
    super.destroy();
  }
}

const HIVEBOT = "/mob/living/simple_animal/hostile/hivebot";
const BEACON_BOTS: Record<string, string> = { norm: HIVEBOT, range: `${HIVEBOT}/range`, rapid: `${HIVEBOT}/rapid` };

/** /obj/structure/hivebot_beacon: warps in, and up to a minute later ten hivebots come out of it */
export class HivebotBeacon extends Structure {
  override type = "/obj/structure/hivebot_beacon";
  botType = "norm";
  botAmt = 10;

  override initialize() {
    super.initialize();
    doSmoke(2, this);
    this.visibleMessage(`<span class='boldannounce'>${escapeHtml(this.name)} warps in!</span>`);
    this.playSound("sound/effects/empulse.ogg", 25, true);
    this.addTimer(() => this.warpbots(), rand(10, 600) * 100);
  }

  private warpbots() {
    this.iconState = "def_radar";
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} turns on!</span>`);
    for (; this.botAmt > 0; this.botAmt--) world.spawn(BEACON_BOTS[this.botType] ?? HIVEBOT, this.getTurf());
    this.addTimer(() => {
      this.visibleMessage(`<span class='boldannounce'>${escapeHtml(this.name)} warps out!</span>`);
      this.playSound("sound/effects/empulse.ogg", 25, true);
      this.qdel();
    }, 10000);
  }
}

registerType("/obj/structure/hivebot_beacon", HivebotBeacon);
registerType(ALIEN, AlienMob);
registerType(`${ALIEN}/drone`, AlienDrone);
registerType(`${ALIEN}/queen`, AlienQueen);
registerType(`${ALIEN}/maid`, AlienMaid);
registerType(HIVEBOT, Hivebot);
