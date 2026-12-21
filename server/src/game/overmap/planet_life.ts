// What lives and happens on the four planets (a departure, docs/2026-12-20-space.md): the weather that comes to
// each (rain that waters Verdance's fields, Isenmark's blizzards, Vesper's caustic squalls, Saffra's sandstorms that
// uncover fresh spice), the sandworm that comes to the sound of digging, the plasma crystals of Vesper that can be
// broken up for fuel, the holes the Isenmark settlers fish through, and the Heart the plasmamen keep.
import { dirTo } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { globalProc } from "../../engine/datum";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { SPACE_BIG, SPACE_OBJECTS } from "./sprites";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Soil } from "../botany/hydroponics";
import { Weather, SSweather, registerWeather } from "../weather";
import { SSticker } from "../ticker";
import { A, F } from "./planet_parts";
import { AsteroidMob } from "../mining/mobs";
import { Trait } from "../../engine/traits";
import { TempVisual } from "../effects/effects";
import { prob, rand, pick } from "../util";

// ================= weather =================
const indoors = (id: string) => [`${A(id)}/building`, `${A(id)}/ruin`, `${A(id)}/cave`];
const NEVER = { probability: 0, targetTrait: "planet", barometerPredictable: true };

/** Verdance: a shower that hurts nobody and waters every plot under the sky */
defineType("/datum/weather/rain", "/datum/weather", {
  ...NEVER,
  name: "spring rain",
  desc: "A soft rain off the hills. The colony's fields drink it.",
  telegraphMessage: "<span class='notice'>The light dims. Clouds are coming in over the hills, and the air smells of wet earth.</span>",
  telegraphDuration: 300,
  telegraphSound: "sound/ambience/acidrain_start.ogg",
  telegraphOverlay: "light_snow",
  weatherMessage: "<span class='notice'><i>Rain comes down over the woods, steady and warm.</i></span>",
  weatherSound: "sound/ambience/acidrain_mid.ogg",
  weatherOverlay: "acid_rain",
  weatherColor: "#7fa8ff",
  weatherDurationLower: 900,
  weatherDurationUpper: 1800,
  endMessage: "<span class='notice'>The rain thins to a drizzle and stops. Everything drips.</span>",
  endSound: "sound/ambience/acidrain_end.ogg",
  endDuration: 100,
  areaType: A("terran"),
  protectedAreas: indoors("terran"),
  immunityType: "rain",
  aesthetic: true,
});
class Rain extends Weather {
  override start() {
    super.start();
    for (const S of world.instancesOf(Soil)) {
      const T = S.getTurf();
      if (!T || !this.impactedZLevels.includes(T.z) || !this.impactedAreas.has(T.area)) continue;
      S.waterlevel = S.maxwater;
      S.updateIcon();
    }
  }
}
registerWeather("/datum/weather/rain", Rain);

/** Isenmark: the original's snow storm, over the tundra */
defineType("/datum/weather/snow_storm/isenmark", "/datum/weather/snow_storm", {
  ...NEVER,
  name: "blizzard",
  desc: "Wind off the ice sheet, carrying everything loose with it.",
  telegraphMessage: "<span class='warning'>The wind turns and the pines start to creak. Snow lifts off the drifts in long white ropes. Get to a fire.</span>",
  telegraphSound: "sound/effects/space_wind.ogg",
  weatherMessage: "<span class='userdanger'><i>The blizzard comes down like a wall! You can't see your own hands. Get inside!</i></span>",
  weatherSound: "sound/effects/space_wind.ogg",
  endMessage: "<span class='boldannounce'>The wind drops. The world is white and silent, and every track has been wiped away.</span>",
  areaType: A("tundra"),
  protectedAreas: indoors("tundra"),
});

/** Vesper IX: the original's acid rain, out of a plasma sky */
defineType("/datum/weather/acid_rain/vesper", "/datum/weather/acid_rain", {
  ...NEVER,
  name: "caustic squall",
  desc: "What condenses out of a plasma sky is not water.",
  telegraphMessage: "<span class='boldwarning'>The violet haze thickens overhead and starts to bead on every surface. It hisses where it lands. Get under cover.</span>",
  weatherMessage: "<span class='userdanger'><i>The sky opens: a caustic squall, eating at anything it touches! Get inside!</i></span>",
  weatherColor: "#c08cff",
  endMessage: "<span class='boldannounce'>The squall blows itself out. The dust steams where it fell.</span>",
  areaType: A("toxic"),
  protectedAreas: indoors("toxic"),
});

/** Saffra: sand on the wind. It scours whoever has no cover for the face, and what it leaves behind is spice */
defineType("/datum/weather/sandstorm", "/datum/weather", {
  ...NEVER,
  name: "sandstorm",
  desc: "The desert, in the air, going sideways.",
  telegraphMessage: "<span class='boldwarning'>A brown wall is climbing the horizon, and the wind is starting to carry grit. Cover your face and find shelter.</span>",
  telegraphDuration: 400,
  telegraphSound: "sound/effects/space_wind.ogg",
  telegraphOverlay: "light_ash",
  weatherMessage: "<span class='userdanger'><i>The sandstorm hits! The air is full of flying sand: it strips skin. Get out of the wind!</i></span>",
  weatherSound: "sound/effects/space_wind.ogg",
  weatherOverlay: "ash_storm",
  weatherColor: "#d9b36c",
  weatherDurationLower: 600,
  weatherDurationUpper: 1200,
  endMessage: "<span class='boldannounce'>The wind dies and the sand settles. The dunes have moved, and here and there the storm has left fresh orange in its wake.</span>",
  endDuration: 200,
  endOverlay: "light_ash",
  areaType: A("desert"),
  protectedAreas: indoors("desert"),
  immunityType: "sand",
});
/** How many new blooms a storm uncovers */
const STORM_BLOOMS = 30;
class Sandstorm extends Weather {
  override weatherAct(L: Living) {
    // A covered face and you only lose your temper
    if (L instanceof Human && (L.slots.wear_mask || L.slots.head?.isType("/obj/item/clothing/head/helmet") || L.slots.head?.isType("/obj/item/clothing/head/hooded"))) return;
    L.adjustBruteLoss(2);
    if (prob(15)) {
      L.eyeBlurry = Math.max(L.eyeBlurry, 6);
      L.toChat("<span class='warning'>Sand gets in your eyes!</span>");
    }
  }
  override end() {
    const ended = super.end();
    if (ended) return ended;
    const sand = F("sand");
    for (const z of this.impactedZLevels) {
      const level = world.level(z);
      if (!level) continue;
      const open = level.turfs.filter((T): T is Turf => !!T && T.type === sand && !T.contents.length);
      for (let i = 0; i < STORM_BLOOMS && open.length; i++) world.spawn("/obj/structure/spice_deposit", open.splice(rand(0, open.length - 1), 1)[0]);
    }
    return ended;
  }
}
registerWeather("/datum/weather/sandstorm", Sandstorm);

/** The planets' levels and what blows over them: a storm every quarter to half an hour of a round in play */
const skies = new Map<number, { type: string; next: number }>();
export function setSky(z: number, type: string) {
  skies.set(z, { type, next: world.time + rand(3000, 9000) });
}
export function tickSkies() {
  if (SSticker.phase !== "playing") return;
  for (const [z, sky] of skies) {
    if (world.time < sky.next) continue;
    sky.next = world.time + rand(9000, 18000);
    SSweather.runWeather(sky.type, [z]);
  }
}

// ================= Saffra: the worm =================
const WORM = "/mob/living/simple_animal/hostile/asteroid/sandworm";
defineType(WORM, "/mob/living/simple_animal/hostile/asteroid", {
  name: "sandworm",
  desc: "A ringed mouth the width of a doorway, and behind it more worm than you can see the end of. It felt you digging.",
  // Twice a tile wide, risen out of the sand: its own sprite, drawn centred on its tile
  icon: SPACE_BIG,
  iconState: "sandworm",
  iconLiving: "sandworm",
  iconAggro: "sandworm_alert",
  iconDead: "sandworm_dead",
  iconGib: "syndicate_gib",
  pixelX: -16,
  mobBiotypes: ["organic", "beast"],
  maxHealth: 380,
  health: 380,
  speed: 2,
  moveToDelay: 6,
  visionRange: 7,
  aggroVisionRange: 12,
  harmIntentDamage: 0,
  objDamage: 80,
  environmentSmash: 2,
  meleeDamageLower: 22,
  meleeDamageUpper: 32,
  attacktext: "bites",
  attackSound: "sound/vm/space/worm_bite.ogg",
  speakEmote: ["rumbles"],
  throwMessage: "bounces off the hide of",
  deathmessage: "thrashes, throwing sand a dozen yards, and is still. The desert is very quiet.",
  faction: ["sandworm"],
  weatherImmunities: ["lava", "ash", "sand"],
  moveForce: 2999,
  moveResist: 2999,
  pullForce: 2999,
  loot: [{ $type: "/obj/item/kitchen/knife/wormtooth" }, { $type: "/obj/item/reagent_containers/food/snacks/spice" }, { $type: "/obj/item/reagent_containers/food/snacks/spice" }, { $type: "/obj/item/reagent_containers/food/snacks/spice" }, { $type: "/obj/item/reagent_containers/food/snacks/spice" }],
  butcherResults: { "/obj/item/reagent_containers/food/snacks/meat/slab": 6, "/obj/item/stack/sheet/sinew": 3, "/obj/item/stack/sheet/bone": 4 },
});
defineType("/obj/item/kitchen/knife/wormtooth", "/obj/item/kitchen/knife", {
  name: "worm-tooth dagger",
  desc: "A tooth as long as a forearm, milk-white and curved, with a grip of wound sinew. It never seems to need sharpening.",
  icon: SPACE_OBJECTS,
  iconState: "wormtooth",
  hitsound: "sound/vm/space/tooth_stab.ogg",
  force: 18,
  throwforce: 15,
  armourPenetration: 20,
});

// The maw opening in the sand, a moment before the worm comes up through it
const MAW = "/obj/effect/temp_visual/worm_maw";
defineType(MAW, "/obj/effect/temp_visual", {
  name: "sinking sand",
  desc: "The sand is running down into a ring of teeth. Move.",
  icon: SPACE_BIG,
  iconState: "worm_maw",
  pixelX: -16,
  pixelY: -16,
  layer: 2.4,
  duration: 14,
  randomdir: false,
});
registerType(MAW, TempVisual);

/** How long after the dig the furrow shows, out among the dunes */
const WORMSIGN = 30;
/** Digs within this long of each other on a level count as rhythm: each makes the worm likelier */
const RHYTHM = 600;
/** Under the sand it covers a tile in this long: faster than anyone runs */
const SWIM = 3;
/** How far it feels footsteps on sand */
const SENSE = 14;
/** From the sand sinking to the worm coming up through it: the time there is to get off the tile */
const STRIKE = 12;
/** How long it stays up before it goes under again, and the longest it will stay for prey beside it */
const SURFACE = 80;
const SURFACE_MAX = 200;
/** With nothing on the sand to feel for this long, it goes deep and is gone */
const GIVE_UP = 900;
const digs = new Map<number, number[]>();
const isSand = (T: Turf | null | undefined): T is Turf => !!T && T.type === F("sand");

/**
 * /mob/living/simple_animal/hostile/asteroid/sandworm: it lives under the sand and hunts by what it feels through
 * it. Burrowed, it is a furrow that crosses the dunes faster than a man runs, and nothing can hurt it; it feels only
 * those who stand on sand, and where the sand ends it must stop. Under its prey it opens its mouth, the sand runs
 * down into it, and it comes up through the place they stood. Then it is a worm, and can be fought, until it dives
 */
export class Sandworm extends AsteroidMob {
  override type = WORM;
  burrowed = false;
  /** Rising, diving or about to strike: it does nothing else meanwhile */
  private busy = false;
  private surfacedAt = 0;
  private lastPrey = 0;
  private last: Turf | null = null;
  /** The digging it came for: where it goes when it feels nobody */
  heard: Turf | null = null;

  override initialize() {
    super.initialize();
    this.lastPrey = world.time;
    this.surfacedAt = world.time;
    this.addTimer(() => this.considerDive(), SURFACE);
  }

  /** Who it can feel: the nearest living thing standing on sand. Rock, floors and decks carry nothing to it */
  sense(): Living | null {
    const here = this.getTurf();
    if (!here) return null;
    let best: Living | null = null;
    let bestD = SENSE + 1;
    for (const M of world.instancesOf(Living)) {
      if (M === this || M.z !== here.z || M.stat || M.destroyed || M.isType(WORM) || M.hasTrait(Trait.Godmode)) continue;
      const T = M.loc;
      if (!T?.isTurf() || !isSand(T)) continue;
      const d = Math.max(Math.abs(T.x - here.x), Math.abs(T.y - here.y));
      if (d < bestD) [best, bestD] = [M, d];
    }
    return best;
  }

  /** Under the sand: the furrow, which nothing can strike and which strikes nothing until it comes up */
  burrow() {
    if (this.stat || this.destroyed) return;
    this.burrowed = true;
    this.busy = false;
    this.target = null;
    this.walk(0);
    this.name = "wormsign";
    this.desc = "A furrow running through the sand, faster than anyone could run, with nothing on the surface to make it. It is coming this way.";
    this.iconLiving = this.iconAggro = this.iconState = "wormsign";
    this.density = false;
    this.layer = 2.3;
    this.traits.add(Trait.Godmode, "burrowed");
    this.addTimer(() => this.swim(), SWIM);
  }

  /** Up through the sand, mouth first */
  surface() {
    this.burrowed = false;
    this.busy = false;
    this.name = "sandworm";
    this.desc = "A ringed mouth the width of a doorway, and behind it more worm than you can see the end of. It felt you on the sand.";
    this.iconLiving = this.iconState = "sandworm";
    this.iconAggro = "sandworm_alert";
    this.density = true;
    this.layer = 4;
    this.traits.delete(Trait.Godmode, "burrowed");
    this.surfacedAt = world.time;
    this.flick("sandworm_rise");
    this.addTimer(() => this.considerDive(), SURFACE);
  }

  /** Back under: when there is nothing beside it to bite, or it has been up too long */
  private considerDive() {
    if (this.stat || this.destroyed || this.burrowed || this.busy) return;
    const here = this.getTurf();
    if (!isSand(here)) return;
    const beside = [...world.instancesOf(Living)].some((M) => M !== this && !M.stat && M.z === here.z && M.loc?.isTurf() && Math.max(Math.abs(M.loc.x - here.x), Math.abs(M.loc.y - here.y)) <= 1);
    if (beside && world.time - this.surfacedAt < SURFACE_MAX) return void this.addTimer(() => this.considerDive(), 20);
    this.dive();
  }
  dive() {
    if (this.stat || this.destroyed || this.burrowed || this.busy) return;
    this.busy = true;
    this.walk(0);
    this.flick("sandworm_dive");
    this.playSound("sound/vm/space/worm_dive.ogg", 70, true, 6);
    this.visibleMessage("<span class='danger'>The sandworm folds back into the dune. The sand closes over it, and a furrow runs out from where it was.</span>");
    this.addTimer(() => this.burrow(), 6);
  }

  /** One length of the furrow: toward whoever it feels, over sand only */
  private swim() {
    if (this.destroyed || this.stat || !this.burrowed) return;
    this.addTimer(() => this.swim(), SWIM);
    if (this.busy) return;
    const here = this.getTurf();
    if (!here) return;
    const prey = this.sense();
    if (prey) this.lastPrey = world.time;
    else if (world.time - this.lastPrey > GIVE_UP) {
      here.visibleMessage("<span class='notice'>The furrow slows, sinks, and smooths over. Whatever made it has gone deep.</span>");
      return void this.qdel();
    }
    const goal = prey?.getTurf() ?? this.heard;
    if (!goal) return;
    if (prey && Math.max(Math.abs(goal.x - here.x), Math.abs(goal.y - here.y)) <= 1) return this.strike(goal);
    // The sand next to it that is nearest the goal, never the length it has just left: where the sand ends, it follows the edge
    let next: Turf | null = null;
    let nextD = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        const N = world.turfAt(here.x + dx, here.y + dy, here.z);
        if (!isSand(N) || N === this.last) continue;
        const d = Math.hypot(goal.x - N.x, goal.y - N.y);
        if (d < nextD) [next, nextD] = [N, d];
      }
    }
    if (!next || (!prey && nextD >= Math.hypot(goal.x - here.x, goal.y - here.y))) return;
    this.dir = dirTo(here.x, here.y, next.x, next.y);
    this.last = here;
    this.forceMove(next);
    if (prob(12)) next.playSound("sound/vm/space/worm_rumble.ogg", 45, true, 9);
  }

  /** The mouth opens under them: the sand runs down, and then the worm comes up where they stood */
  private strike(T: Turf) {
    this.busy = true;
    world.spawn(MAW, T);
    T.playSound("sound/vm/space/worm_rumble.ogg", 80, true, 9);
    T.visibleMessage("<span class='userdanger'>The sand sinks, running down into a ring of teeth that opens under it!</span>");
    this.addTimer(() => {
      if (this.destroyed || this.stat) return;
      this.forceMove(T);
      this.surface();
      T.playSound("sound/vm/space/worm_breach.ogg", 100, true, 12);
      T.visibleMessage("<span class='userdanger'>The sandworm comes up through the dune, mouth first, higher than a house!</span>");
      for (const M of world.instancesOf(Living)) {
        if (M === this || M.z !== T.z || M.destroyed || !M.loc?.isTurf()) continue;
        const d = Math.max(Math.abs(M.loc.x - T.x), Math.abs(M.loc.y - T.y));
        if (d === 0) {
          // Caught in the mouth: bitten, and thrown clear when it closes
          M.toChat("<span class='userdanger'>The mouth closes on you!</span>");
          M.applyDamage(rand(35, 50), "brute");
          M.paralyze(40);
          const away = world.turfAt(T.x + pick([-3, -2, 2, 3]), T.y + pick([-3, -2, 2, 3]), T.z);
          if (away) M.throwAt(away, 4, 2, this);
        } else if (d === 1 && !M.stat) {
          M.toChat("<span class='danger'>The sand heaves and throws you off your feet!</span>");
          M.knockdown(20);
        }
      }
    }, STRIKE);
  }

  // Under the sand it has no will of its own but the swim; above it, it bites what comes near and does not chase
  override handleAutomatedAction(): unknown {
    if (this.burrowed || this.busy) return 1;
    return super.handleAutomatedAction();
  }
  override handleAutomatedMovement(): unknown {
    return 0;
  }
  override step(dir: number, ignoreAnchored = false): boolean {
    void dir, ignoreAnchored;
    return false;
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.burrowed) out.push("<span class='warning'>It feels footsteps through sand, and only through sand. Rock would stop it.</span>");
    return out;
  }
}
registerType(WORM, Sandworm);

/**
 * A spice bloom was dug at this turf. Digging carries through the sand: the more of it lately on this world, the
 * likelier a worm heard. One at a time on a level. It comes as a furrow from out among the dunes
 */
export function spiceDug(T: Turf, digger: Mob | null) {
  const recent = (digs.get(T.z) ?? []).filter((t) => world.time - t < RHYTHM);
  recent.push(world.time);
  digs.set(T.z, recent);
  if ([...world.instancesOf(Living)].some((M) => M.isType(WORM) && M.z === T.z && !M.stat && !M.destroyed)) return;
  if (pending.has(T.z) || !prob(Math.min(40, 4 * recent.length))) return;
  pending.add(T.z);
  T.playSound("sound/vm/space/worm_rumble.ogg", 60, true, 8);
  T.visibleMessage("<span class='userdanger'>The sand hums under your feet. Far off, a dune sags and slides, as if something passed beneath it. Something is coming.</span>");
  digger?.toChat("<span class='boldwarning'>Wormsign! It heard the digging, and it feels every step you take on sand. Get to rock, or get to the ship.</span>");
  globalProc.addTimer(() => {
    pending.delete(T.z);
    // It starts well off, where the dunes are open, and comes in under the sand
    const far: Turf[] = [];
    for (let dx = -13; dx <= 13; dx++) {
      for (let dy = -13; dy <= 13; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) continue;
        const N = world.turfAt(T.x + dx, T.y + dy, T.z);
        if (isSand(N)) far.push(N);
      }
    }
    if (!far.length) return;
    const worm = world.spawn<Sandworm>(WORM, pick(far));
    worm.heard = T;
    worm.burrow();
  }, WORMSIGN);
}
const pending = new Set<number>();

// ================= Vesper IX: crystal, and the Heart =================
defineType("/obj/structure/plasma_crystal", "/obj/structure", {
  name: "plasma crystal",
  desc: "Plasma grown out of the dust into a violet spar taller than a man, humming faintly. A pickaxe would break it up into something a ship can burn.",
  icon: SPACE_OBJECTS,
  iconState: "plasma_crystal",
  density: true,
  anchored: true,
  lightRange: 2,
  lightPower: 0.6,
  lightColor: "#952CF4",
  maxIntegrity: 150,
});
export class PlasmaCrystal extends Structure {
  override type = "/obj/structure/plasma_crystal";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.isType("/obj/item/pickaxe")) {
      void this.mine(item, user);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  async mine(item: Item, user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts breaking up ${e(this.name)}.</span>`, "<span class='notice'>You start breaking up the crystal...</span>");
    this.playSound("sound/vm/space/crystal_chime.ogg", 55, true);
    if (!(await item.useTool(this, user, 40)) || this.destroyed) return;
    this.playSound("sound/vm/space/crystal_break.ogg", 60, true);
    world.spawn("/obj/item/stack/sheet/mineral/plasma", this.getTurf(), { amount: rand(3, 6) });
    user.toChat("<span class='notice'>The crystal comes apart into sheets of solid plasma.</span>");
    this.qdel();
  }
}
registerType("/obj/structure/plasma_crystal", PlasmaCrystal);

defineType("/obj/structure/vesper_heart", "/obj/structure", {
  name: "the Heart of Vesper",
  desc: "A plasma crystal the size of a shuttle engine, set in the floor of the hall and lit from somewhere inside. It beats, slowly. The plasmamen built this place around it, or it grew them around itself.",
  // Twice a tile wide and tall, and it beats
  icon: SPACE_BIG,
  iconState: "vesper_heart",
  pixelX: -16,
  density: true,
  anchored: true,
  lightRange: 5,
  lightPower: 1,
  lightColor: "#b05cff",
  resistanceFlags: 64,
});
const HEART_SAYS = [
  "You see the halls full: a thousand lamps of bone, working in a light that was not sunlight. Then you see them leave.",
  "You see four worlds turning round one star, and a thread drawn from each to each: the green one for bread, the white one for rest, this one for breath, the orange one for sight.",
  "You see miners in orange suits breaking a wall that was meant to stay whole. You see what came back up the tunnel.",
  "You see a desert. Something moves under it, long as a river. On the sand above, a figure with blue eyes is not afraid.",
  "You see nothing. But you are sure, for a moment, that something saw you.",
];
/** The Heart shows whoever lays a hand on it something it remembers */
export class VesperHeart extends Structure {
  override type = "/obj/structure/vesper_heart";
  private nextVision = new WeakMap<Mob, number>();
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if ((this.nextVision.get(user) ?? 0) > world.time) {
      user.toChat("<span class='notice'>The Heart is warm under your hand, and tells you nothing more for now.</span>");
      return true;
    }
    this.nextVision.set(user, world.time + 600);
    this.playSound("sound/vm/space/heart_beat.ogg", 70);
    user.visibleMessage(`<span class='notice'>${e(user.name)} lays a hand on the Heart, and goes very still.</span>`, `<span class='notice'>You lay a hand on the Heart.</span> <span class='purple'><i>${pick(HEART_SAYS)}</i></span>`);
    return true;
  }
}
registerType("/obj/structure/vesper_heart", VesperHeart);

// ================= Isenmark: fishing through the ice =================
defineType("/obj/structure/ice_hole", "/obj/structure", {
  name: "fishing hole",
  desc: "A hole cut through the lake ice, kept open with a hatchet every morning. Black water moves under it. With patience, and bare hands or a spear, there are fish to be had.",
  icon: SPACE_OBJECTS,
  iconState: "ice_hole",
  density: false,
  anchored: true,
  layer: 2.1,
});
const FISH = "/obj/item/reagent_containers/food/snacks/icefish";
defineType(FISH, "/obj/item/reagent_containers/food/snacks/carpmeat/imitation", {
  name: "ice-lake char",
  desc: "A fat silver fish from under the ice of Isenmark. Good raw if you're a settler, better over a fire if you're not.",
  icon: SPACE_OBJECTS,
  iconState: "icefish",
  listReagents: { "/datum/reagent/consumable/nutriment": 4, "/datum/reagent/consumable/nutriment/vitamin": 2 },
  tastes: { "cold clean fish": 1 },
});
export class IceHole extends Structure {
  override type = "/obj/structure/ice_hole";
  /** world.time the fish are back */
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    void this.fish(user, 80);
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.isType("/obj/item/twohanded/spear") || item.isType("/obj/item/twohanded/bonespear")) {
      void this.fish(user, 40);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  async fish(user: Mob, time: number) {
    if (world.time < this.rested) return void user.toChat("<span class='notice'>Nothing is moving down there. Give the fish a while to come back.</span>");
    user.visibleMessage(`<span class='notice'>${e(user.name)} crouches over the fishing hole, very still.</span>`, "<span class='notice'>You crouch over the hole and wait for something to move...</span>");
    if (!(await user.doAfter(time, this)) || this.destroyed || world.time < this.rested) return;
    this.playSound("sound/vm/space/ice_splash.ogg", 55, true);
    if (prob(30)) return void user.toChat("<span class='notice'>A flash of silver, and it's gone. Missed.</span>");
    this.rested = world.time + 300;
    const fish = world.spawn(FISH, this.getTurf());
    user.putInHands?.(fish as never);
    user.visibleMessage(`<span class='notice'>${e(user.name)} hauls a fish out through the ice!</span>`, "<span class='notice'>You haul a fat silver char out through the ice.</span>");
  }
}
registerType("/obj/structure/ice_hole", IceHole);
