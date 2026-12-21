// What lives and happens on Merrow (a departure, docs/2026-12-21-frontier.md): deep water, that can be swum but not
// for long; the tide, which uncovers the flats and what is on them, and the Low Bell, which turns it; clams with
// pearls in, kelp to cut, a skiff to row; the light, which wants its lens back and can be seen from Candlewick; the
// door that stands by itself; the squalls; and the animals: lamp crabs, herons and rays that mean no harm, drifting
// jellies that sting whoever hurts them, eels that never leave the water, reefbacks, and what lives in the tide cave.
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { MovementType, type Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Landmark } from "../effects/effects";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Crab } from "../mobs/animals/critters";
import { HostileAnimal, RetaliateAnimal, SimpleAnimal } from "../mobs/simple";
import { OpenTurf } from "../turfs/turfs";
import { LavaBoat } from "../vehicles/vehicles";
import { Weather, registerWeather } from "../weather";
import { FACTIONS, factionOfMob } from "../frontier/factions";
import { addCredits, addInfluence, tellReach } from "../frontier/influence";
import { isFrontier } from "../frontier/mode";
import { BIG, CAVE, DEEP, FLAT, HOUSE, HUGE, ICON, LIFE, OUT, RUIN, TALL, isWater, thing } from "./planet_merrow_parts";
import { pick, prob, rand } from "../util";

const cheb = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** Everyone awake on a level, for what the whole of an island would hear or see */
const everyoneOn = (z: number) => [...world.instancesOf(Living)].filter((M) => M.z === z && !!M.client && !M.stat);

// ================= the weather =================
defineType("/datum/weather/rain/merrow", "/datum/weather/rain", {
  aesthetic: false,
  name: "squall",
  desc: "Rain off the open ocean, sideways.",
  telegraphMessage: "<span class='notice'>The horizon goes the colour of slate, all along one side, and the birds come in off the water.</span>",
  telegraphDuration: 300,
  weatherMessage: "<span class='notice'><i>The squall comes over the reef with a noise like applause. The rain is as warm as the sea.</i></span>",
  weatherColor: "#6fb8c8",
  weatherDurationLower: 600,
  weatherDurationUpper: 1300,
  endMessage: "<span class='notice'>The squall goes by, all at once, and leaves everything shining.</span>",
  areaType: OUT,
  protectedAreas: [HOUSE, `${HOUSE}/cloister`, RUIN, `${RUIN}/liner`, CAVE],
});
/** Warm rain and a lot of it: whoever is out in it is put out, if they were alight */
class Squall extends Weather {
  override weatherAct(L: Living) {
    if (L.onFire) L.extinguish();
  }
}
registerWeather("/datum/weather/rain/merrow", Squall);

// ================= deep water =================
/** What swims: these go where nothing with legs does */
const SWIMMERS = ["/mob/living/simple_animal/merrow_ray", "/mob/living/simple_animal/hostile/merrow_eel", "/mob/living/simple_animal/hostile/retaliate/merrow_jelly"];
const swims = (M: Movable) => SWIMMERS.some((t) => M.isType(t));
/** How tired a length of open water leaves you, and how tired you can be before you go under */
const STROKE = 7;
const SPENT = 85;
class DeepWater extends OpenTurf {
  override type = DEEP;
  /** Beasts of the land won't go in */
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    if (mover instanceof SimpleAnimal && !mover.client && !(mover.movementType & MovementType.Flying) && !swims(mover)) return false;
    return super.canPass(mover, target, from);
  }
  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    if (!(thing instanceof Human) || thing.buckledTo || thing.movementType & MovementType.Flying || thing.throwing || thing.stat) return;
    if (!(oldLoc instanceof DeepWater)) {
      thing.toChat("<span class='notice'>The bottom goes away, and you start to swim. It is hard work in boots.</span>");
      this.playSound("sound/vm/space/ice_splash.ogg", 35, true);
    }
    thing.adjustStaminaLoss(STROKE);
    if (thing.getStaminaLoss() > SPENT) {
      thing.adjustOxyLoss(8);
      if (prob(50)) thing.toChat("<span class='userdanger'>You go under, and come up choking. You have to get out of this!</span>");
    }
  }
}
registerType(DEEP, DeepWater);

// ================= the tide =================
export const TIDE = "/obj/effect/landmark/merrow_tide";
defineType(TIDE, "/obj/effect/landmark", { name: "the tide" });
const LEFT_BEHIND: [string, number][] = [["/obj/item/reagent_containers/food/snacks/merrow_oyster", 6], ["/obj/item/reagent_containers/food/snacks/merrow_fish", 3], ["/obj/item/stack/sheet/animalhide/merrow_pearl", 1]];
/** /obj/effect/landmark/merrow_tide: one to a level. Every ten minutes or so the flats are covered, or uncovered; and
 *  whenever the Low Bell is rung */
export class Tide extends Landmark {
  override type = TIDE;
  high = true;
  private flats: Turf[] = [];
  private clock = 0;
  override initialize() {
    super.initialize();
    this.wind();
  }
  private wind() {
    const mine = ++this.clock;
    this.addTimer(() => {
      if (mine === this.clock) this.change();
    }, rand(5000, 7500));
  }
  change(called = false) {
    if (this.destroyed) return;
    if (!this.flats.length) this.flats = (world.level(this.z)?.turfs ?? []).filter((T): T is Turf => !!T && T.type === FLAT);
    this.high = !this.high;
    const bare: Turf[] = [];
    for (const T of this.flats) {
      if (T.destroyed || T.type !== FLAT) continue;
      T.iconState = this.high ? "flat_high" : "flat_low";
      T.name = this.high ? "tidal flat" : "bare flat";
      T.desc = this.high ? "Ribbed sand under a hand of water. When the tide is out it will be only the sand." : "Ribbed sand, shining, with the sea gone out of it. It'll be back.";
      T.slowdown = this.high ? 0.5 : 0;
      T.footstep = this.high ? "water" : "sand";
      T.changed();
      if (!this.high && !T.contents.length) bare.push(T);
    }
    // What the sea forgot
    for (let i = 0; !this.high && i < 9 && bare.length; i++) {
      let n = rand(1, 10);
      const what = LEFT_BEHIND.find(([, w]) => (n -= w) <= 0)?.[0] ?? LEFT_BEHIND[0][0];
      world.spawn(what, bare.splice(rand(0, bare.length - 1), 1)[0]);
    }
    const say = called
      ? this.high ? "The sea hears it, and comes back up the sand like something that has been called in to supper." : "The sea hears it. All along the shore the water draws back off the flats, and doesn't break."
      : this.high ? "The tide is coming in over the flats." : "The tide has gone out. The flats are bare, and shining.";
    for (const M of everyoneOn(this.z)) M.toChat(`<span class='notice'><i>${say}</i></span>`);
    this.wind();
  }
}
registerType(TIDE, Tide);
const tideOf = (z: number) => [...world.instancesOf(Tide)].find((T) => T.z === z && !T.destroyed);

// ================= things to eat, sell and carry =================
export const PEARL = "/obj/item/stack/sheet/animalhide/merrow_pearl";
// It is a hide only so that a buyer knows a price for it: a pearl is what a clam has in place of one
defineType(PEARL, "/obj/item/stack/sheet/animalhide", { name: "pearls", desc: "Merrow pearls: white, with every other colour lying about in them. Candlewick will take as many as you can carry.", singularName: "pearl", icon: ICON, iconState: "pearl", itemState: "sheet-hide", novariants: false, maxAmount: 20, wClass: 1, mergeType: { $type: PEARL } });
export const KELP_ITEM = "/obj/item/reagent_containers/food/snacks/merrow_kelp";
defineType(KELP_ITEM, "/obj/item/reagent_containers/food/snacks", { name: "bundle of kelp", desc: "Ribbons of it, tied round with string. It tastes of salt, and a bit of iodine, and it is good for you.", icon: ICON, iconState: "kelp_item", listReagents: { "/datum/reagent/consumable/nutriment": 3, "/datum/reagent/consumable/nutriment/vitamin": 2, "/datum/reagent/consumable/sodiumchloride": 1 }, tastes: { salt: 2, "the sea": 1 }, foodtype: 2 });
export const OYSTER = "/obj/item/reagent_containers/food/snacks/merrow_oyster";
defineType(OYSTER, "/obj/item/reagent_containers/food/snacks", { name: "oyster", desc: "Shut. It can hear you.", icon: ICON, iconState: "oyster", listReagents: { "/datum/reagent/consumable/nutriment": 2, "/datum/reagent/consumable/nutriment/vitamin": 1 }, tastes: { "cold sea": 1 }, foodtype: 1 });
export const FISH = "/obj/item/reagent_containers/food/snacks/merrow_fish";
defineType(FISH, "/obj/item/reagent_containers/food/snacks/carpmeat/imitation", { name: "lanternfin", desc: "A blue reef fish as long as your hand. Slackwater ate them every day but one.", icon: ICON, iconState: "fish0", listReagents: { "/datum/reagent/consumable/nutriment": 4, "/datum/reagent/consumable/nutriment/vitamin": 1 }, tastes: { "clean fish": 1 } });
export const LENS = "/obj/item/merrow_lens";
defineType(LENS, "/obj/item", { name: "lighthouse lens", desc: "A lens of cut glass as wide as a dinner plate, in a brass ring, ground in steps. Hold a match behind it and there is a bar of light across the room.", icon: ICON, iconState: "lens", itemState: "eshield0", wClass: 3, force: 4, throwforce: 5 });
export const HORN = "/obj/item/merrow_horn";
defineType(HORN, "/obj/item/bikehorn/airhorn", { name: "conch horn", desc: "A conch with the point cut off and a brass lip let into it. Slackwater's boats talked with these in fog.", icon: ICON, iconState: "horn", itemState: "gun", wClass: 2 });

/** /obj/vehicle/ridden/lavaboat/merrow_skiff: a boat for water. It wants an oar in one hand */
export const SKIFF = "/obj/vehicle/ridden/lavaboat/merrow_skiff";
defineType(SKIFF, "/obj/vehicle/ridden/lavaboat", { name: "skiff", desc: "A village skiff, blue outside and bare inside, as light as a chair. It wants somebody in it with an oar.", icon: BIG, iconState: "skiff", pixelX: -16, pixelY: -16, layer: 2.8, density: false });
class Skiff extends LavaBoat {
  override type = SKIFF;
  override initialize() {
    super.initialize();
    this.allowedTurfs = ["/turf/open/water"];
    this.driveVerb = "row";
    this.dirOffsets = { 1: [-16, -16], 2: [-16, -16], 4: [-16, -16], 8: [-16, -16] };
    this.ridingOffsets.ALL = { north: [0, 2], south: [0, 4], east: [-4, 4], west: [4, 4] };
    this.dirLayers = { 1: 2.8, 2: 2.8, 4: 2.8, 8: 2.8 };
    this.handleOffsets();
  }
}
registerType(SKIFF, Skiff);

/** /obj/structure/merrow/clam: put a hand in while it is open. It gives up a pearl, or keeps hold */
export const CLAM = thing("clam", "giant clam", "A clam as big as a washtub, a little open, with a mantle like spilled ink. There is something round and white at the back of it.", "clam_open", { density: true, maxIntegrity: 250 });
class Clam extends Structure {
  override type = CLAM;
  private opens = 0;
  private busy = false;
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    void this.reach(user);
    return true;
  }
  private async reach(user: Living) {
    if (this.busy) return;
    if (world.time < this.opens) return void user.toChat("<span class='notice'>It is shut, as tight as a safe. Leave it be for a while.</span>");
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} slides a hand into the clam, very slowly.</span>`, "<span class='notice'>You slide a hand in past the lip, slowly, so as not to let your shadow fall on it...</span>");
    const ok = await user.doAfter(45, this);
    this.busy = false;
    if (!ok || this.destroyed) return;
    this.opens = world.time + rand(3000, 5000);
    this.iconState = "clam";
    this.changed();
    this.playSound("sound/effects/stonedoor_openclose.ogg", 40, true);
    this.addTimer(() => {
      this.iconState = "clam_open";
      this.changed();
    }, this.opens - world.time);
    if (prob(30)) {
      user.toChat("<span class='userdanger'>It shuts on your wrist!</span>");
      user.applyDamage(12, "brute", pick(["l_arm", "r_arm"]));
      return;
    }
    user.putInHands(world.spawn(PEARL, this.getTurf(), { amount: rand(1, 3) }) as never);
    user.toChat("<span class='nicegreen'>You have it out and in the light before the clam has made up its mind.</span>");
  }
}
registerType(CLAM, Clam);

/** /obj/structure/merrow/kelp: what the farm grew, and still does. It can be cut again when it has grown */
export const KELP = ["kelp", "kelp2"].map((s) => thing(s, "kelp", "A rope of it as thick as your wrist, up from the bottom, with floats like grapes and leaves like belts. It can be cut.", s, { icon: TALL, layer: 4.2 }));
class Kelp extends Structure {
  override type = KELP[0];
  private grown = true;
  private full = "kelp";
  override initialize() {
    super.initialize();
    this.full = this.iconState;
  }
  override attackHand(user: Mob): boolean {
    void this.cut(user, 40);
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!item.sharpness) return super.attackBy(item, user, params);
    void this.cut(user, 12);
    return true;
  }
  private async cut(user: Mob, time: number) {
    if (!this.grown) return void user.toChat("<span class='notice'>It has been cut. It grows a foot a day here, so give it a while.</span>");
    if (!(await user.doAfter(time, this)) || !this.grown || this.destroyed) return;
    this.grown = false;
    this.iconState = "kelp3";
    this.changed();
    this.playSound("sound/effects/slosh.ogg", 35, true);
    for (let i = rand(1, 3); i > 0; i--) world.spawn(KELP_ITEM, user.getTurf());
    user.toChat("<span class='notice'>You cut an armful of kelp.</span>");
    this.addTimer(() => {
      this.grown = true;
      this.iconState = this.full;
      this.changed();
    }, rand(4000, 6000));
  }
}
for (const t of KELP) registerType(t, Kelp);

// ================= the light =================
/** What Candlewick's harbourmaster pays whoever gets the light going */
const LIGHT_FEE = 600;
export const GREAT_LAMP = thing("great_lamp", "the light", "The lamp of Merrow light, on its turntable, and the clockwork is wound. There is a round hole in the front of it where the lens should be.", "great_lamp", { icon: BIG, pixelX: -16, density: true, resistanceFlags: 64, layer: 4.2 });
class GreatLamp extends Structure {
  override type = GREAT_LAMP;
  burning = false;
  override attackHand(user: Mob): boolean {
    user.toChat(this.burning ? "<span class='notice'>It goes round with a tick like a clock in another room.</span>" : "<span class='notice'>The turntable moves under your hand. Everything works. There is only no lens.</span>");
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!item.isType(LENS) || this.burning) return super.attackBy(item, user, params);
    void this.fit(item, user);
    return true;
  }
  private async fit(lens: Item, user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} sets the lens in its ring and starts turning the screws.</span>`, "<span class='notice'>It goes into the ring as if it had never been out. You do up the screws, one after the other...</span>");
    if (!(await user.doAfter(60, this)) || this.burning || lens.destroyed) return;
    lens.qdel();
    this.burning = true;
    this.iconState = "great_lamp_lit";
    this.desc = "The lamp of Merrow light, going round. Three long and one short. On Candlewick, somebody has just stopped halfway through a sentence.";
    this.lightRange = 9;
    this.lightPower = 1.2;
    this.lightColor = "#ffe2a0";
    this.changed();
    this.playSound("sound/machines/chime.ogg", 60);
    user.visibleMessage("<span class='boldnotice'>The lamp catches, and the beam goes out over the water and starts to turn.</span>");
    const f = factionOfMob(user);
    if (!isFrontier() || !f) return;
    addCredits(f, LIGHT_FEE);
    addInfluence(f, 5, "surveys", "Merrow light is burning again, and it was we who lit it.");
    tellReach("A light on Merrow", `Three long and one short, for the first time in nine years. Candlewick's harbourmaster has paid the lamplighter's fee, long owing, to <b style='color:${FACTIONS[f].color}'>${e(FACTIONS[f].theName)}</b>.`);
  }
}
registerType(GREAT_LAMP, GreatLamp);

// ================= the Low Bell, and the door =================
const BELL_REST = 2400;
export const BELL = thing("bell", "the Low Bell", "A bell of green bronze, taller than you, hung from a beam of stone. There is no rope and no clapper-pull and nowhere to stand and swing it. It is a little warm. It is a little louder than silence.", "bell", { icon: HUGE, pixelX: -32, density: true, layer: 4.2, resistanceFlags: 64, lightRange: 4, lightPower: 0.8, lightColor: "#8ff5e2" });
class LowBell extends Structure {
  override type = BELL;
  private quiet = 0;
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if (world.time < this.quiet) {
      user.toChat("<span class='notice'>It is still ringing. You can't hear it any more, but your hand can.</span>");
      return true;
    }
    this.quiet = world.time + BELL_REST;
    this.flick("bell_ring", 6400);
    this.playSound("sound/effects/gong.ogg", 100, false, 12);
    user.visibleMessage(`<span class='boldnotice'>${e(user.name)} lays a hand on the bell, and it rings.</span>`, "<span class='boldnotice'>You lay a hand on it. You don't push. It rings.</span>");
    for (const M of everyoneOn(this.z)) {
      if (cheb(M, this) > 14) M.toChat("<span class='notice'><i>Somewhere under the sea a bell is rung, once. You feel it in the soles of your feet.</i></span>");
    }
    this.addTimer(() => tideOf(this.z)?.change(true), 40);
    return true;
  }
}
registerType(BELL, LowBell);

const DOOR_SAYS = [
  "It is dry on the other side. Your hand comes back smelling of cut grass.",
  "Somebody on the other side takes your hand, holds it a moment as you would a child's, and gives it back.",
  "There is a floor on the other side, a step down, and it has been swept.",
  "You hear a village: crockery, a dog, forty people talking at once. It stops, the way talk stops when a door opens.",
  "It is a long way to the other side. You can feel how far, the way you can feel a drop in the dark.",
  "It isn't your turn. Nobody says so. You just know it, the way you know your name.",
];
export const DOOR = thing("door", "the door that stands by itself", "A doorway, in the middle of a floor, with nothing behind it. You can walk all the way round. What is in the frame isn't water, but it moves like the top of deep water does, seen from underneath.", "door", { icon: HUGE, pixelX: -32, density: true, layer: 4.2, resistanceFlags: 64, lightRange: 3, lightPower: 0.7, lightColor: "#5fd0e0" });
class StandingDoor extends Structure {
  override type = DOOR;
  private last = new WeakMap<Mob, number>();
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if ((this.last.get(user) ?? 0) > world.time) return user.toChat("<span class='notice'>It is only cold stone, for now, all the way across.</span>"), true;
    this.last.set(user, world.time + 600);
    this.playSound("sound/vm/space/crystal_chime.ogg", 45, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} puts a hand into the doorway, up to the wrist.</span>`, `<span class='notice'>You put your hand in, up to the wrist.</span> <span class='purple'><i>${pick(DOOR_SAYS)}</i></span>`);
    return true;
  }
}
registerType(DOOR, StandingDoor);

// ================= what lives here =================
const WARM = { minbodytemp: 250, maxbodytemp: 360, weatherImmunities: ["rain"] };
const DOCILE = { ...WARM, responseHelp: "strokes", responseDisarm: "nudges", responseHarm: "kicks", speak: [], emoteHear: [], faction: ["neutral", "merrow"] };
export const LAMPCRAB = "/mob/living/simple_animal/crab/merrow_lampcrab";
defineType(LAMPCRAB, "/mob/living/simple_animal/crab", { ...DOCILE, name: "lamp crab", desc: "A red crab with a light in its shell, like a coal somebody is still blowing on. They gather under the village lamps in the evenings, as if to a relation.", icon: LIFE, iconState: "lampcrab", iconLiving: "lampcrab", iconDead: "lampcrab_dead", emoteSee: ["dims.", "brightens.", "waves a claw at nothing."], butcherResults: { [FISH]: 1 }, lightRange: 2, lightPower: 0.5, lightColor: "#ffc060" });
registerType(LAMPCRAB, Crab);
export const HERON = "/mob/living/simple_animal/merrow_heron";
defineType(HERON, "/mob/living/simple_animal", { ...DOCILE, name: "stilt heron", desc: "Grey, narrow and very dignified until it catches something.", icon: LIFE, iconState: "heron", iconLiving: "heron", iconDead: "heron_dead", health: 15, maxHealth: 15, density: false, mobSize: 1, passFlags: 1, turnsPerMove: 12, speakChance: 1, emoteSee: ["stands on one leg.", "looks at the water as if it owed it money.", "stabs at something, and misses."], butcherResults: { "/obj/item/reagent_containers/food/snacks/meat/slab": 1 } });
registerType(HERON, SimpleAnimal);

/** Whatever never leaves the water: a step that would take it out isn't taken */
const wetStep = (M: Movable, dir: number) => {
  const T = M.getTurf()?.getStep(dir);
  return !!T && isWater(T.type) && T.type !== FLAT;
};
export const RAY = "/mob/living/simple_animal/merrow_ray";
defineType(RAY, "/mob/living/simple_animal", { ...DOCILE, name: "star ray", desc: "A blue shadow with a handful of stars on its back. It goes round you once, to see, and away.", icon: LIFE, iconState: "ray", iconLiving: "ray", iconDead: "ray_dead", health: 25, maxHealth: 25, density: false, layer: 2.3, passFlags: 1, turnsPerMove: 3, speakChance: 1, emoteSee: ["goes round in a slow circle.", "lifts one wing out of the water, and puts it back."], butcherResults: { [FISH]: 2 } });
class Ray extends SimpleAnimal {
  override type = RAY;
  override step(dir: number, ignoreAnchored = false): boolean {
    return (this.client || wetStep(this, dir)) && super.step(dir, ignoreAnchored);
  }
}
registerType(RAY, Ray);

export const JELLY = "/mob/living/simple_animal/hostile/retaliate/merrow_jelly";
defineType(JELLY, "/mob/living/simple_animal/hostile/retaliate", { ...WARM, name: "drift lantern", desc: "A jelly as big as a hat, with a light in it. It is going where the water is going and has no quarrel with anyone. Don't start one.", icon: LIFE, iconState: "jelly", iconLiving: "jelly", iconDead: "jelly_dead", health: 30, maxHealth: 30, speed: 3, moveToDelay: 9, turnsPerMove: 6, density: false, passFlags: 1, layer: 4.05, responseHelp: "touches", responseDisarm: "waves away", responseHarm: "slaps", meleeDamageLower: 6, meleeDamageUpper: 10, meleeDamageType: "burn", attacktext: "stings", attackSound: "sound/weapons/pierce.ogg", objDamage: 0, environmentSmash: 0, faction: ["merrow"], lightRange: 2, lightPower: 0.6, lightColor: "#c9a0ff" });
class Jelly extends RetaliateAnimal {
  override type = JELLY;
  override step(dir: number, ignoreAnchored = false): boolean {
    return (this.client || wetStep(this, dir)) && super.step(dir, ignoreAnchored);
  }
}
registerType(JELLY, Jelly);

export const EEL = "/mob/living/simple_animal/hostile/merrow_eel";
defineType(EEL, "/mob/living/simple_animal/hostile", { ...WARM, name: "ribbon eel", desc: "Two yards of green muscle with a hinge at one end. It can't follow you out of the water, and it knows exactly how far that is.", icon: LIFE, iconState: "eel", iconLiving: "eel", iconDead: "eel_dead", health: 45, maxHealth: 45, speed: 0, moveToDelay: 3, visionRange: 5, aggroVisionRange: 7, density: false, passFlags: 1, layer: 2.4, meleeDamageLower: 10, meleeDamageUpper: 16, attacktext: "bites", attackSound: "sound/weapons/bite.ogg", objDamage: 5, environmentSmash: 0, turnsPerMove: 4, faction: ["merrow"], butcherResults: { "/obj/item/reagent_containers/food/snacks/carpmeat/imitation": 2, "/obj/item/stack/sheet/sinew": 1 } });
class Eel extends HostileAnimal {
  override type = EEL;
  override step(dir: number, ignoreAnchored = false): boolean {
    return (this.client || wetStep(this, dir)) && super.step(dir, ignoreAnchored);
  }
}
registerType(EEL, Eel);

export const REEFBACK = "/mob/living/simple_animal/hostile/merrow_reefback";
defineType(REEFBACK, "/mob/living/simple_animal/hostile", { ...WARM, name: "reefback", desc: "A crab the size of a cow that has been standing still so long there is coral on it. It has stopped standing still.", icon: BIG, iconState: "snapper", iconLiving: "snapper", iconDead: "snapper_dead", pixelX: -16, health: 140, maxHealth: 140, speed: 3, moveToDelay: 7, visionRange: 4, aggroVisionRange: 7, mobSize: 3, meleeDamageLower: 16, meleeDamageUpper: 24, armourPenetration: 10, attacktext: "crushes", attackSound: "sound/weapons/genhit3.ogg", objDamage: 40, environmentSmash: 1, turnsPerMove: 14, moveResist: 2000, faction: ["merrow"], deathmessage: "folds its legs under itself, one at a time, and is a rock again.", loot: [{ $type: PEARL }], butcherResults: { "/obj/item/reagent_containers/food/snacks/meat/slab": 4, "/obj/item/stack/sheet/bone": 2 } });
registerType(REEFBACK, HostileAnimal);

/** What lives in the tide cave. It has a lamp, and the lamp looks like a lamp */
export const LAMPMAW = "/mob/living/simple_animal/hostile/merrow_lampmaw";
defineType(LAMPMAW, "/mob/living/simple_animal/hostile", { ...WARM, name: "lampmaw", desc: "It is nearly all mouth. The rest of it is a lamp, held up on a stalk, exactly as high and as bright as the lamps in the village.", icon: BIG, iconState: "angler", iconLiving: "angler", iconDead: "angler_dead", pixelX: -16, health: 320, maxHealth: 320, speed: 2, moveToDelay: 6, visionRange: 5, aggroVisionRange: 9, mobSize: 3, meleeDamageLower: 22, meleeDamageUpper: 32, attacktext: "bites", attackSound: "sound/vm/space/worm_bite.ogg", objDamage: 60, environmentSmash: 1, turnsPerMove: 20, moveForce: 2999, moveResist: 2999, pullForce: 2999, faction: ["merrow"], deathmessage: "shuts its mouth for the last time. Its lamp goes on burning a while.", loot: [{ $type: PEARL }, { $type: PEARL }, { $type: PEARL }], butcherResults: { "/obj/item/reagent_containers/food/snacks/meat/slab": 6, "/obj/item/stack/sheet/sinew": 3, "/obj/item/stack/sheet/bone": 3 }, lightRange: 4, lightPower: 0.9, lightColor: "#ffcf7a" });
/** It won't come out of its cave */
class Lampmaw extends HostileAnimal {
  override type = LAMPMAW;
  override step(dir: number, ignoreAnchored = false): boolean {
    const T = this.getTurf()?.getStep(dir);
    if (!this.client && !T?.area.isType(CAVE)) return false;
    return super.step(dir, ignoreAnchored);
  }
}
registerType(LAMPMAW, Lampmaw);
