// Who is left on Carrow (a departure, docs/2026-12-21-frontier.md): the sentinels the Builders left to mind the city.
// A tender trims lamps and sweeps, and wants nothing to do with anybody. A warden stands on its ward, a floor of dark
// glass with a green square in every slab, and has no quarrel with those who keep off it; step onto it, or strike a
// warden, and it comes. It never goes far from its post, and once nobody is on the ward it walks back to it.
// And two people of the Meridian Society's expedition, asleep, who can be woken (a ghost role).
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import type { Projectile } from "../combat/weapons";
import { HostileAnimal } from "../mobs/simple";
import { CARROW_MOBS, LAMP_CELL, WARD } from "./planet_carrow_parts";

const T = (path: string) => ({ $type: path });
/** Stone and bronze: no blood, no breath, and the cold is nothing to it */
const BUILT = {
  icon: CARROW_MOBS,
  pixelX: -16,
  gender: "neuter",
  mobBiotypes: ["robotic", "mineral"],
  atmosRequirements: { min_oxy: 0, max_oxy: 0, min_tox: 0, max_tox: 0, min_co2: 0, max_co2: 0, min_n2: 0, max_n2: 0 },
  minbodytemp: 0,
  maxbodytemp: 2000,
  unsuitableAtmosDamage: 0,
  healable: 0,
  faction: ["carrow"],
  weatherImmunities: ["lava", "ash", "sand", "snow", "acid"],
  damageCoeff: { brute: 1, fire: 0.5, tox: 0, clone: 0, stamina: 0, oxy: 0 },
  speakEmote: ["chimes"],
};

export const TENDER = "/mob/living/simple_animal/carrow_tender";
defineType(TENDER, "/mob/living/simple_animal", {
  ...BUILT,
  name: "tender",
  desc: "A bronze pot on four thin legs, with a brush, an oil can and one mild green eye. It has been polishing this city for three thousand years and has never been thanked.",
  iconState: "tender",
  iconLiving: "tender",
  iconDead: "tender_dead",
  maxHealth: 60,
  health: 60,
  speed: 1,
  turnsPerMove: 4,
  speakChance: 2,
  emoteSee: ["wipes a paving slab, looks at it, and wipes it again.", "holds its brush up to the light.", "trims a wick that isn't there.", "stands aside, politely, for nobody.", "picks up a grain of dust and puts it in its can."],
  emoteHear: ["ticks.", "hums a note, and waits, as if for an answer."],
  responseHelp: "pats",
  responseDisarm: "gently moves aside",
  responseHarm: "kicks",
  attackedSound: "sound/weapons/smash.ogg",
  deathmessage: "folds its legs, sets down its brush, and goes dark.",
  loot: [T("/obj/item/stack/tile/bronze")],
});

export const WARDEN = "/mob/living/simple_animal/hostile/carrow_warden";
defineType(WARDEN, "/mob/living/simple_animal/hostile", {
  ...BUILT,
  name: "warden",
  desc: "Stone plates on a bronze frame, half as tall again as you, with a blade on a pole and a light where a face would be. While the light is green it is only standing there. It is watching where you put your feet.",
  iconState: "warden",
  iconLiving: "warden",
  iconDead: "warden_dead",
  maxHealth: 220,
  health: 220,
  wander: 0,
  // Slower than somebody running: off the ward and away is always an answer
  speed: 2,
  moveToDelay: 5,
  visionRange: 8,
  aggroVisionRange: 9,
  harmIntentDamage: 0,
  objDamage: 40,
  environmentSmash: 0,
  meleeDamageLower: 18,
  meleeDamageUpper: 26,
  armourPenetration: 15,
  attacktext: "cleaves",
  attackSound: "sound/weapons/bladeslice.ogg",
  throwMessage: "rings off the plates of",
  attackedSound: "sound/weapons/smash.ogg",
  deathmessage: "stops, sways, and comes down in pieces. The light rolls out.",
  moveForce: 2999,
  moveResist: 2999,
  loot: [T(LAMP_CELL), T("/obj/item/stack/tile/bronze/thirty")],
});

/** How long it holds a blow against whoever struck it, and how far from its post it will go for one */
const GRUDGE = 300;
const LEASH = 13;
export class Warden extends HostileAnimal {
  override type = WARDEN;
  private post: Turf | null = null;
  private grudges = new Map<Atom, number>();

  override initialize() {
    super.initialize();
    this.post = this.getTurf();
  }
  private onWard(A: Atom) {
    return !!A.getTurf()?.area.isType(WARD);
  }
  private astray() {
    const T = this.getTurf();
    return !!T && !!this.post && Math.max(Math.abs(T.x - this.post.x), Math.abs(T.y - this.post.y)) > LEASH;
  }
  override canAttack(A: Atom | null): boolean {
    if (!super.canAttack(A) || this.astray()) return false;
    return this.onWard(A!) || (this.grudges.get(A!) ?? 0) > world.time;
  }

  /** Green to amber when it finds somebody, and back */
  private light(angry: boolean) {
    const state = angry ? "warden_angry" : "warden";
    if (this.stat || this.iconState === state) return;
    this.iconState = this.iconLiving = state;
    this.updateIcon();
    this.playSound(angry ? "sound/machines/synth_no.ogg" : "sound/machines/synth_yes.ogg", 45, false);
    if (angry) this.visibleMessage("<span class='danger'>The light in the warden's hood turns from green to amber.</span>");
  }
  override giveTarget(target: Atom | null) {
    const r = super.giveTarget(target);
    if (target) this.light(true);
    return r;
  }
  override loseTarget() {
    super.loseTarget();
    this.light(false);
    if (!this.stat && this.post && this.getTurf() !== this.post) this.walkTo(this.post, 0, this.moveToDelay + 2);
  }

  // A blow is remembered before anything is made of it: that is when it looks for who to go after
  private wronged(by: Atom | null | undefined) {
    if (by) this.grudges.set(by, world.time + GRUDGE);
  }
  override attackedBy(item: Item, user: Mob) {
    this.wronged(user);
    super.attackedBy(item, user);
  }
  override attackHand(user: Mob) {
    if (user.intent === "harm") this.wronged(user);
    return super.attackHand(user);
  }
  override bulletAct(P: Projectile, zone: string | null = null) {
    this.wronged(P.firer);
    return super.bulletAct(P, zone);
  }
}
registerType(WARDEN, Warden);

// ---- the expedition ----
export const EXPEDITION = "carrow_expedition";
defineType("/datum/outfit/meridian", "/datum/outfit", {
  name: "Meridian Society Surveyor",
  uniform: T("/obj/item/clothing/under/color/orange"),
  suit: T("/obj/item/clothing/suit/space/eva"),
  head: T("/obj/item/clothing/head/helmet/space/eva"),
  mask: T("/obj/item/clothing/mask/breath"),
  shoes: T("/obj/item/clothing/shoes/workboots"),
  gloves: T("/obj/item/clothing/gloves/color/black"),
  back: T("/obj/item/storage/backpack/explorer"),
  suitStore: T("/obj/item/tank/internals/oxygen"),
  id: T("/obj/item/card/id"),
  lPocket: T("/obj/item/radio"),
  rPocket: T("/obj/item/gps"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/pickaxe/mini": 1, "/obj/item/flashlight/lantern": 1, "/obj/item/camera": 1, "/obj/item/tank/internals/oxygen": 1 },
});
export const SURVEYOR = "/obj/effect/mob_spawn/human/meridian";
defineType(SURVEYOR, "/obj/effect/mob_spawn/human", {
  icon: "icons/obj/lavaland/spawners.dmi",
  iconState: "cryostasis_sleeper",
  roundstart: false,
  death: false,
  random: true,
  name: "expedition cold-berth",
  desc: "A freight-class cold-berth with a card in the window: WAKE FOR SHIP. NOT FOR ANYTHING ELSE.",
  mobName: "a surveyor of the Meridian Society",
  outfit: T("/datum/outfit/meridian"),
  idJob: "Surveyor",
  assignedrole: "Meridian Surveyor",
  flavourText: "<span class='big bold'>You are a surveyor of the Meridian Society's Carrow expedition.</span><b> Six of you came to draw a dead city. The relief ship never did. When the air ran short two of you went into the cold-berths so that the others could breathe a little longer, and somebody was to wake you when a ship came down. There are ships now, and four of them are at war. You belong to none of them. You know the city: where the wards are, what the sentinels will and won't forgive, which way the signs go. Trade on it, sell your story, find out what became of Doctor Wren. Outside the dome there is no air at all: mind your tank.</b>",
});
