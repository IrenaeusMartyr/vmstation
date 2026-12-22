// The Snuffers, on foot (a departure, docs/2026-12-21-frontier.md): what comes through the side of a ship (traffic.ts), down
// in a launch for a flag (raids.ts), and out of a black tent (camps.ts). A snuffer has the pole, a wick has the gun, and a
// beadle has the hat. Drawn by tools/scripts/art/make_frontier_camps_icons.py.
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { HostileAnimal } from "../mobs/simple";
import { pick, prob } from "../util";

export const SNUFFER = "/mob/living/simple_animal/hostile/snuffer";
export type SnufferRank = "snuffer" | "wick" | "beadle";
const AIRLESS = { min_oxy: 0, max_oxy: 0, min_tox: 0, max_tox: 0, min_co2: 0, max_co2: 0, min_n2: 0, max_n2: 0 };
defineType(SNUFFER, "/mob/living/simple_animal/hostile", {
  name: "Snuffer", desc: "A black coat, a beaked mask and a brass hat for putting out candles. The pole does for bigger ones.",
  icon: "icons/vm/space/snuffers", iconState: "snuffer", iconLiving: "snuffer", iconDead: "snuffer_dead",
  mobBiotypes: ["organic", "humanoid"], faction: ["pirate"], speakChance: 0, turnsPerMove: 6, speed: 1, responseHelp: "pokes", responseDisarm: "shoves", responseHarm: "hits",
  maxHealth: 90, health: 90, harmIntentDamage: 5, meleeDamageLower: 16, meleeDamageUpper: 24, armourPenetration: 15, attacktext: "snuffs", attackSound: "sound/weapons/smash.ogg", aIntent: "harm",
  atmosRequirements: AIRLESS, minbodytemp: 0, maxbodytemp: 5000, weatherImmunities: ["ash", "snow", "acid", "sand", "rad", "gale", "rain", "spores", "storm", "vigil"], spacewalk: true,
  tauntChance: 25, emoteTaunt: ["levels the pole", "taps the brim of a brass hat", "breathes out, slowly, through the beak"], delOnDeath: 0, loot: [],
});
defineType(`${SNUFFER}/wick`, SNUFFER, {
  name: "Snuffer wick", desc: "So called because a wick is what does the work. The gun has a candle carved in the stock, upside down.", iconState: "wick", iconLiving: "wick", iconDead: "wick_dead",
  maxHealth: 75, health: 75, meleeDamageLower: 8, meleeDamageUpper: 12, attacktext: "clubs", ranged: 1, retreatDistance: 3, minimumDistance: 4, rangedCooldownTime: 26,
  casingtype: { $type: "/obj/item/ammo_casing/shotgun/buckshot" }, projectilesound: "sound/weapons/gunshot.ogg", rangedMessage: "fires", emoteTaunt: ["breaks the gun, looks down it, and shuts it", "pinches the air, as if it were a flame"],
});
defineType(`${SNUFFER}/beadle`, SNUFFER, {
  name: "Snuffer beadle", desc: "Under the bell there is somebody who used to ring one. The coat has gold on the hem and a great many burns.", iconState: "beadle", iconLiving: "beadle", iconDead: "beadle_dead",
  maxHealth: 190, health: 190, meleeDamageLower: 24, meleeDamageUpper: 32, armourPenetration: 30, attacktext: "tolls", speed: 2, emoteTaunt: ["hums one note inside the bell", "lifts the mace in both hands"],
});
const LINES = ["Lights out.", "It's kinder in the dark.", "Who left that burning?", "One less.", "Shut your eyes. It's the same thing.", "Hush now."];
const BOSS = ["The Lamp was never for you!", "Put them out!", "All of it. Every window."];
const LAST = ["...is that the sun?", "Leave one lit. Leave one...", "Oh. It's warm."];

export class SnufferMob extends HostileAnimal {
  override type = SNUFFER;
  private saidAt = 0;
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat || !this.target || world.time < this.saidAt || !prob(12)) return;
    this.saidAt = world.time + 300;
    this.say(pick(this.type.endsWith("beadle") ? BOSS : LINES));
  }
  override death(gibbed = false) {
    if (!this.stat && !gibbed && prob(20)) this.say(pick(LAST));
    super.death(gibbed);
  }
}
registerType(SNUFFER, SnufferMob);
/** One of them. Left to chance, one in three has a gun */
export const snuffer = (T: Turf, rank: SnufferRank = prob(33) ? "wick" : "snuffer"): SnufferMob => world.spawn<SnufferMob>(rank === "snuffer" ? SNUFFER : `${SNUFFER}/${rank}`, T);
