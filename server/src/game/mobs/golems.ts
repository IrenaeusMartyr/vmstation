// Golems. Ported from modules/mob/living/carbon/human/species_types/golems.dm, the golem shells in
// modules/ruins/lavaland_ruin_code.dm and the golem spawners in game/objects/structures/ghost_role_spawners.dm.
// Animated beings of stone (and gold, glass, sand, wood, cloth, cardboard...): slow, armoured, no clothes, no
// breathing, and each mineral has a trick of its own.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Human, type SlotName } from "./human";
import { Living } from "./living";
import { speciesBase, addSpecies, type Species } from "./species";
import { MobSpawn, registerSpawner, unregisterSpawner } from "../mob_spawn";
import { notifyGhosts } from "./observer";
import { Structure } from "../objects/structures";
import { Stack } from "../items/items";
import type { Projectile } from "../combat/weapons";
import { explosion } from "../explosion";
import { addMoodEvent } from "../mood";
import { namesFile } from "../strings";
import { log, LogCategory } from "../../log";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { pick, prob, rand } from "../util";
import { registerUI } from "../ui";
import { createSpell, addSpell, removeSpell } from "../spells/spell";

const e = escapeHtml;
const GOLEM_TRAITS = [Trait.ResistHeat, Trait.NoBreath, Trait.ResistCold, Trait.ResistHighPressure, Trait.ResistLowPressure, Trait.NoFire, Trait.ChunkyFingers, Trait.RadImmune, Trait.ShockImmune];
/** Golems that can burn: no RESISTHEAT and no NOFIRE */
const FLAMMABLE_TRAITS = [Trait.NoBreath, Trait.ResistCold, Trait.ResistHighPressure, Trait.ResistLowPressure, Trait.ChunkyFingers, Trait.RadImmune, Trait.ShockImmune];
const NO_EQUIP: SlotName[] = ["wear_mask", "wear_suit", "gloves", "shoes", "w_uniform", "s_store"];

interface GolemInfo {
  prefix: string;
  infoText: string;
  specialNames: string[] | null;
  humanSurnameChance: number;
  specialNameChance: number;
  randomEligible: boolean;
  nameFn?: () => string;
}
/** Golem species ids, with their flavour */
export const GOLEMS = new Map<string, GolemInfo>();
export const isGolem = (m: Atom | null | undefined): m is Human => m instanceof Human && GOLEMS.has(m.speciesId);

function golem(id: string, info: Partial<GolemInfo> & { prefix: string; infoText: string }, over: Partial<Species> & { name: string }) {
  GOLEMS.set(id, { specialNames: null, humanSurnameChance: 3, specialNameChance: 5, randomEligible: true, ...info });
  const s = speciesBase({
    id,
    limbsId: "golem",
    greyscale: true,
    sexes: true,
    hasHair: false,
    speedMod: 2,
    armor: 55,
    punchDamageLow: 5,
    punchDamageHigh: 14,
    punchStunThreshold: 11,
    noUniformNeeded: true,
    traits: GOLEM_TRAITS,
    canWear: (slot) => !NO_EQUIP.includes(slot),
    randomName: () => golemName(id),
    ...over,
  });
  addSpecies(s);
  return s;
}
/** random_name(): Prefix + a golem surname, now and then a human or special one */
export function golemName(id: string) {
  const g = GOLEMS.get(id);
  if (!g) return "Golem";
  if (g.nameFn) return g.nameFn();
  let surname = pick(namesFile("golem"));
  if (prob(g.humanSurnameChance)) surname = pick(namesFile("last"));
  else if (g.specialNames?.length && prob(g.specialNameChance)) surname = pick(g.specialNames);
  return `${g.prefix} ${surname}`;
}

// ---- per-golem state that the species definitions need ----
const cooldown = (h: Human, key: string, ms: number) => {
  const k = `${key}`;
  const map = (cooldowns.get(h) ?? new Map<string, number>()) as Map<string, number>;
  cooldowns.set(h, map);
  if ((map.get(k) ?? 0) > Date.now()) return false;
  map.set(k, Date.now() + ms);
  return true;
};
const cooldowns = new WeakMap<Human, Map<string, number>>();
const randomTeleport = (h: Human, range: number) => {
  const t = h.getTurf();
  if (t) doTeleport(h, t, { precision: range, asoundin: "sound/weapons/emitter2.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
};
const golemAction = (h: Human, id: string, name: string, icon: string, state: string, use: () => void) => h.addAction({ id, name, icon, state, use });

// ---- the golems ----
golem("iron golem", { prefix: "Iron", specialNames: ["Tarkus"], infoText: "As an <span class='danger'>Iron Golem</span>, you don't have any special traits." }, { name: "Golem", fixedColor: "#aaaaaa" });

golem("random golem", { prefix: "Random", randomEligible: false, infoText: "" }, {
  name: "Random Golem",
  onGain: (h) => {
    const options = [...GOLEMS].filter(([id, g]) => g.randomEligible && id !== "random golem");
    const [id, g] = pick(options);
    h.setSpecies(id);
    h.toChat(g.infoText);
  },
});

golem("adamantine golem", { prefix: "Adamantine", infoText: "As an <span class='danger'>Adamantine Golem</span>, you possess special vocal cords allowing you to \"resonate\" messages to all golems. Your unique mineral makeup makes you immune to most types of magic." }, {
  name: "Adamantine Golem",
  fixedColor: "#44eedd",
  traits: [...GOLEM_TRAITS, Trait.AntiMagic],
  // Resonating is the adamantine vocal cords' (medical/internal_organs/vocal_cords.ts), an organ of the species
});

golem("plasma golem", { prefix: "Plasma", specialNames: ["Flood", "Fire", "Bar", "Man"], infoText: "As a <span class='danger'>Plasma Golem</span>, you burn easily. Be careful, if you get hot enough while burning, you'll blow up!" }, {
  name: "Plasma Golem",
  fixedColor: "#aa33dd",
  traits: FLAMMABLE_TRAITS,
  onGain: (h) => golemAction(h, "golem_ignite", "Ignite", "icons/mob/actions/actions_spells", "sacredflame", () => {
    h.toChat(h.fireStacks ? "<span class='notice'>You ignite yourself!</span>" : "<span class='warning'>You try to ignite yourself, but fail!</span>");
    h.igniteMob();
  }),
  onLose: (h) => h.removeAction("golem_ignite"),
  life: (h) => {
    const hot = h.bodytemperature > 750 && h.onFire;
    if (hot && !warned.has(h)) {
      warned.add(h);
      h.toChat("<span class='userdanger'>You feel like you could blow up at any moment!</span>");
    } else if (!hot && warned.has(h)) {
      warned.delete(h);
      h.toChat("<span class='notice'>You feel more stable.</span>");
    }
    if (h.bodytemperature > 850 && h.onFire && prob(25)) {
      const t = h.getTurf();
      if (t) explosion(t, 1, 2, 4, 5);
      if (!h.destroyed) h.gib();
      return;
    }
    if (h.fireStacks < 2) h.adjustFireStacks(1); // Flammable
  },
});
const warned = new WeakSet<Human>();

golem("diamond golem", { prefix: "Diamond", specialNames: ["Back", "Grill"], infoText: "As a <span class='danger'>Diamond Golem</span>, you are more resistant than the average golem." }, { name: "Diamond Golem", fixedColor: "#00ffff", armor: 70 });
golem("gold golem", { prefix: "Golden", specialNames: ["Boy"], infoText: "As a <span class='danger'>Gold Golem</span>, you are faster but less resistant than the average golem." }, { name: "Gold Golem", fixedColor: "#cccc00", speedMod: 1, armor: 25 });
golem("silver golem", { prefix: "Silver", specialNames: ["Surfer", "Chariot", "Lining"], infoText: "As a <span class='danger'>Silver Golem</span>, your attacks have a higher chance of stunning. Being made of silver, your body is immune to most types of magic." }, { name: "Silver Golem", fixedColor: "#dddddd", punchStunThreshold: 9, traits: [...GOLEM_TRAITS, Trait.Holy] });
golem("plasteel golem", { prefix: "Plasteel", infoText: "As a <span class='danger'>Plasteel Golem</span>, you are slower, but harder to stun, and hit very hard when punching. You also magnetically attach to surfaces and so don't float without gravity and cannot have positions swapped with other beings." }, {
  name: "Plasteel Golem",
  fixedColor: "#bbbbbb",
  punchDamageLow: 12,
  punchDamageHigh: 21,
  punchStunThreshold: 18,
  speedMod: 4, // Pretty slow
  attackVerb: "smash",
  attackSound: "sound/effects/meteorimpact.ogg",
  traits: [...GOLEM_TRAITS, Trait.NegatesGravity, Trait.NoMobSwap],
});
golem("titanium golem", { prefix: "Titanium", specialNames: ["Dioxide"], infoText: "As a <span class='danger'>Titanium Golem</span>, you are immune to ash storms, and slightly more resistant to burn damage." }, {
  name: "Titanium Golem",
  fixedColor: "#ffffff",
  burnMod: 0.9,
  onGain: (h) => addImmunities(h, ["ash"]),
  onLose: (h) => removeImmunities(h, ["ash"]),
});
golem("plastitanium golem", { prefix: "Plastitanium", infoText: "As a <span class='danger'>Plastitanium Golem</span>, you are immune to both ash storms and lava, and slightly more resistant to burn damage." }, {
  name: "Plastitanium Golem",
  fixedColor: "#888888",
  burnMod: 0.8,
  traits: [...GOLEM_TRAITS, Trait.Lavaproof],
  onGain: (h) => addImmunities(h, ["lava", "ash"]),
  onLose: (h) => removeImmunities(h, ["ash", "lava"]),
});
/** weather_immunities |= each */
function addImmunities(h: Human, list: string[]) {
  for (const x of list) if (!h.weatherImmunities.includes(x)) h.weatherImmunities.push(x);
}
/** weather_immunities -= each */
function removeImmunities(h: Human, list: string[]) {
  h.weatherImmunities = h.weatherImmunities.filter((x) => !list.includes(x));
}
golem("alloy golem", { prefix: "Alien", specialNames: ["Outsider", "Technology", "Watcher", "Stranger"], infoText: "As an <span class='danger'>Alloy Golem</span>, you are made of advanced alien materials: you are faster and regenerate over time. You are, however, only able to be heard by other alloy golems." }, {
  name: "Alien Alloy Golem",
  fixedColor: "#333333",
  speedMod: 1,
  life: (h) => {
    if (h.stat === Stat.Dead) return;
    h.adjustBruteLoss(-2, false);
    h.adjustFireLoss(-2, false);
    h.adjustToxLoss(-2, false);
    h.adjustOxyLoss(-2);
  },
});
golem("wood golem", { prefix: "Wooden", humanSurnameChance: 0, specialNameChance: 100, specialNames: ["Bark", "Willow", "Catalpa", "Woody", "Oak", "Sap", "Twig", "Branch", "Maple", "Birch", "Elm", "Basswood", "Cottonwood", "Larch", "Aspen", "Ash", "Beech", "Buckeye", "Cedar", "Chestnut", "Cypress", "Fir", "Hawthorn", "Hazel", "Hickory", "Ironwood", "Juniper", "Leaf", "Mangrove", "Palm", "Pawpaw", "Pine", "Poplar", "Redwood", "Redbud", "Sassafras", "Spruce", "Sumac", "Trunk", "Walnut", "Yew"], infoText: "As a <span class='danger'>Wooden Golem</span>, you have plant-like traits: you take damage from extreme temperatures, can be set on fire, and have lower armor than a normal golem. You regenerate when in the light and wither in the darkness." }, {
  name: "Wood Golem",
  fixedColor: "#9E704B",
  traits: FLAMMABLE_TRAITS,
  armor: 30,
  burnMod: 1.25,
  life: (h) => {
    if (h.stat === Stat.Dead) return;
    // Photosynthesis, like a podperson. Lighting is client side, so the area's lights stand in for it
    const t = h.loc?.isTurf() ? h.getTurf() : null;
    const light = t && t.area.lightswitch && t.area.powerLight ? 0.5 : -0.5;
    h.nutrition = Math.min(450, h.nutrition + light * 10);
    if (light > 0.2) {
      h.adjustBruteLoss(-1, false);
      h.adjustFireLoss(-1, false);
      h.adjustToxLoss(-1, false);
      h.adjustOxyLoss(-1);
    }
    if (h.nutrition < 100) h.adjustBruteLoss(2);
    if (((h as Human & { reagents?: { amount(p: string): number } }).reagents?.amount("/datum/reagent/toxin/plantbgone") ?? 0) > 0) h.adjustToxLoss(3);
  },
  onGain: (h) => addFaction(h, ["plants", "vines"]),
});
function addFaction(h: Human, f: string[]) {
  const m = h as Human & { faction?: string[] };
  m.faction = [...new Set([...(m.faction ?? []), ...f])];
}
golem("uranium golem", { prefix: "Uranium", specialNames: ["Oxide", "Rod", "Meltdown", "235"], infoText: "As an <span class='danger'>Uranium Golem</span>, you emit radiation pulses every once in a while. It won't harm fellow golems, but organic lifeforms will be affected." }, {
  name: "Uranium Golem",
  fixedColor: "#77ff00",
  life: (h) => {
    if (!cooldown(h, "uranium", 3000)) return;
    // radiation_pulse(H, 50)
    for (const m of world.mobsInView(h, 3)) if (m instanceof Living && !isGolem(m)) m.radiation += 50 / Math.max(1, Math.max(Math.abs(m.x - h.x), Math.abs(m.y - h.y)));
  },
});
golem("sand golem", { prefix: "Sand", specialNames: ["Castle", "Bag", "Dune", "Worm", "Storm"], infoText: "As a <span class='danger'>Sand Golem</span>, you are immune to physical bullets and take very little brute damage, but are extremely vulnerable to burn damage and energy weapons. You will also turn to sand when dying, preventing any form of recovery." }, {
  name: "Sand Golem",
  fixedColor: "#ffdc8f",
  armor: 0,
  burnMod: 3,
  bruteMod: 0.25,
  attackSound: "sound/effects/shovel_dig.ogg",
  onDeath: (h) => crumble(h, "<span class='danger'>%s turns into a pile of sand!</span>", "/obj/item/stack/ore/glass"),
});
golem("glass golem", { prefix: "Glass", specialNames: ["Lens", "Prism", "Fiber", "Bead"], infoText: "As a <span class='danger'>Glass Golem</span>, you reflect lasers and energy weapons, and are very resistant to burn damage. However, you are extremely vulnerable to brute damage. On death, you'll shatter beyond any hope of recovery." }, {
  name: "Glass Golem",
  fixedColor: "#5a96b4",
  armor: 0,
  bruteMod: 3,
  burnMod: 0.25,
  attackSound: "sound/effects/glassbr2.ogg",
  onDeath: (h) => {
    h.playSound("shatter", 70, true);
    return crumble(h, "<span class='danger'>%s shatters!</span>", "/obj/item/shard");
  },
});
/** Sand and glass golems: the body falls apart, the stuff they carried stays */
function crumble(h: Human, msg: string, debris: string) {
  const t = h.getTurf();
  h.visibleMessage(msg.replace("%s", e(h.name)));
  for (const i of [...h.contents]) if (i instanceof Item && !i.isType("/obj/item/organ")) {
    h.unequip(i, true);
    if (t) i.forceMove(t);
  }
  if (t) for (let i = 0; i < rand(3, 5); i++) world.spawn(debris, t);
  h.qdel();
  return true;
}
golem("bluespace golem", { prefix: "Bluespace", specialNames: ["Crystal", "Polycrystal"], infoText: "As a <span class='danger'>Bluespace Golem</span>, you are spatially unstable: You will teleport when hit, and you can teleport manually at a long distance." }, {
  name: "Bluespace Golem",
  fixedColor: "#3333ff",
  attackVerb: "bluespace punch",
  attackSound: "sound/effects/phasein.ogg",
  onGain: (h) => golemAction(h, "golem_unstable_teleport", "Unstable Teleport", "icons/mob/actions/actions_spells", "jaunt", () => {
    if (h.stat !== Stat.Conscious || !cooldown(h, "unstable_teleport", 15_000)) return;
    h.visibleMessage(`<span class='warning'>${e(h.name)} starts vibrating!</span>`, "<span class='danger'>You start charging your bluespace core...</span>");
    h.playSound("sound/weapons/flash.ogg", 25, true);
    h.addTimer(() => {
      if (h.destroyed) return;
      h.visibleMessage(`<span class='warning'>${e(h.name)} disappears in a shower of sparks!</span>`, "<span class='danger'>You teleport!</span>");
      for (let i = 0; i < 4; i++) world.spawn("/obj/effect/particle_effect/sparks", h.getTurf()!);
      randomTeleport(h, 12);
    }, 15);
  }),
  onLose: (h) => h.removeAction("golem_unstable_teleport"),
});
function reactiveTeleport(h: Human) {
  if (!cooldown(h, "reactive_teleport", 10_000)) return;
  h.visibleMessage(`<span class='warning'>${e(h.name)} teleports!</span>`, "<span class='danger'>You destabilize and teleport!</span>");
  world.spawn("/obj/effect/particle_effect/sparks", h.getTurf()!);
  h.playSound("sparks", 50, true);
  randomTeleport(h, 6);
}
golem("bananium golem", { prefix: "Bananium", infoText: "As a <span class='danger'>Bananium Golem</span>, you are made for pranking. Your body emits natural honks, and you can barely even hurt people when punching them. Your skin also bleeds banana peels when damaged.", nameFn: () => pick(namesFile("clown")).toUpperCase() }, {
  name: "Bananium Golem",
  fixedColor: "#ffff00",
  punchDamageLow: 0,
  punchDamageHigh: 1,
  punchStunThreshold: 2,
  attackVerb: "honk",
  attackSound: "sound/items/airhorn2.ogg",
  life: (h) => {
    if (cooldown(h, "honk", rand(2000, 8000))) h.playSound("sound/items/bikehorn.ogg", 50, true);
  },
  onDeath: (h) => void h.playSound("sound/misc/sadtrombone.ogg", 70),
});
const RUNIC_SPELLS = ["/obj/effect/proc_holder/spell/targeted/ethereal_jaunt/shift/golem", "/obj/effect/proc_holder/spell/targeted/abyssal_gaze", "/obj/effect/proc_holder/spell/targeted/dominate"];
golem("runic golem", { prefix: "Runic", infoText: "As a <span class='danger'>Runic Golem</span>, you possess eldritch powers granted by the Elder Goddess Nar'Sie.", nameFn: () => `${pick(["Razor", "Blood", "Dark", "Evil", "Cold", "Pale", "Black", "Silent", "Chaos", "Deadly", "Coldsteel"])} ${pick(["Edge", "Night", "Death", "Razor", "Blade", "Steel", "Calamity", "Twilight", "Shadow", "Nightmare"])}` }, {
  name: "Runic Golem",
  limbsId: "cultgolem",
  greyscale: false,
  sexes: false,
  // Nar'Sie's gifts, each starting uncharged
  onGain: (h) => {
    addFaction(h, ["cult"]);
    for (const path of RUNIC_SPELLS) {
      const S = createSpell(path);
      S.chargeCounter = 0;
      addSpell(h, S);
    }
  },
  onLose: (h) => {
    h.faction = h.faction.filter((f) => f !== "cult");
    for (const path of RUNIC_SPELLS) removeSpell(h, path);
  },
  life: (h) => {
    const r = (h as Human & { reagents?: { amount(p: string): number } }).reagents;
    if (!r) return;
    if (r.amount("/datum/reagent/water/holywater") > 0) h.adjustFireLoss(4);
    if (r.amount("/datum/reagent/fuel/unholywater") > 0) {
      h.adjustBruteLoss(-4, false);
      h.adjustFireLoss(-4);
    }
  },
});
golem("clockwork golem", { prefix: "Clockwork", infoText: "<span class='bold alloy'>As a </span><span class='bold brass'>Clockwork Golem</span><span class='bold alloy'>, you are faster than other types of golems. On death, you will break down into scrap.</span>" }, {
  name: "Clockwork Golem",
  limbsId: "clockgolem",
  greyscale: false,
  sexes: false,
  armor: 20,
  speedMod: 0,
  attackVerb: "smash",
  attackSound: "sound/magic/clockwork/anima_fragment_attack.ogg",
  onDeath: (h) => {
    h.playSound("sound/magic/clockwork/anima_fragment_death.ogg", 62, true);
    return crumble(h, "<span class='warning'>%s's exoskeleton shatters, collapsing into a heap of scrap!</span>", "/obj/item/clockwork/alloy_shards/small");
  },
});
golem("cloth golem", { prefix: "Cloth", infoText: "As a <span class='danger'>Cloth Golem</span>, you are able to reform yourself after death, provided your remains aren't burned or destroyed. You are, of course, very flammable. Being made of cloth, your body is magic resistant and faster than that of other golems, but weaker and less resilient.", nameFn: () => `${pick(["Neferkare", "Hudjefa", "Khufu", "Mentuhotep", "Ahmose", "Amenhotep", "Thutmose", "Hatshepsut", "Tutankhamun", "Ramses", "Seti", "Merenptah", "Djer", "Semerkhet", "Nynetjer", "Khafre", "Pepi", "Intef", "Ay"])} ${roman(rand(1, 99))}` }, {
  name: "Cloth Golem",
  limbsId: "clothgolem",
  greyscale: false,
  sexes: false,
  traits: [...FLAMMABLE_TRAITS, Trait.Holy],
  armor: 15,
  burnMod: 2,
  speedMod: 1,
  punchDamageLow: 4,
  punchDamageHigh: 8,
  punchStunThreshold: 7,
  life: (h) => {
    if (h.fireStacks < 1) h.adjustFireStacks(1); // Always prone to burning
  },
  onDeath: (h) => {
    const t = h.getTurf();
    if (!t) return;
    if (h.onFire) {
      h.visibleMessage(`<span class='danger'>${e(h.name)} burns into ash!</span>`);
      h.dust();
      return true;
    }
    h.visibleMessage(`<span class='danger'>${e(h.name)} falls apart into a pile of bandages!</span>`);
    const pile = world.spawn<ClothPile>("/obj/structure/cloth_pile", t);
    pile.take(h);
    return true;
  },
});
function roman(n: number) {
  const map: [number, string][] = [[90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of map) while (n >= v) {
    out += s;
    n -= v;
  }
  return out;
}
/** The pile a cloth golem falls into: it reforms ninety seconds later unless burned */
export class ClothPile extends Structure {
  override type = "/obj/structure/cloth_pile";
  override density = false;
  golem: Human | null = null;
  take(h: Human) {
    const t = this.getTurf();
    for (const i of [...h.contents]) if (i instanceof Item && !i.isType("/obj/item/organ")) {
      h.unequip(i, true);
      if (t) i.forceMove(t);
    }
    h.forceMove(this);
    this.golem = h;
    h.toChat("<span class='notice'>You start gathering your life energy, preparing to rise again...</span>");
    this.addTimer(() => this.revive(), 900);
  }
  revive() {
    const g = this.golem;
    if (this.destroyed || !g || g.destroyed) return;
    world.spawn("/obj/effect/temp_visual/mummy_animation", this.getTurf()!);
    g.revive(true);
    g.forceMove(this.getTurf());
    g.visibleMessage(`<span class='danger'>${e(this.name)} rises and reforms into ${e(g.name)}!</span>`, "<span class='userdanger'>You reform into yourself!</span>");
    this.golem = null;
    this.qdel();
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if ((item as Item & { lit?: boolean; welding?: boolean }).lit || (item as Item & { welding?: boolean }).welding) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} bursts into flames!</span>`);
      world.spawn("/obj/effect/decal/cleanable/ash", this.getTurf()!);
      this.golem?.qdel();
      this.qdel();
      return true;
    }
    return super.attackBy(item, user, params);
  }
}
golem("plastic golem", { prefix: "Plastic", infoText: "As a <span class='danger'>Plastic Golem</span>, you are capable of ventcrawling and passing through plastic flaps as long as you are naked." }, {
  name: "Plastic Golem",
  fixedColor: "#ffffff",
  onGain: (h) => void ((h as Human & { ventcrawler?: number }).ventcrawler = 1),
  onLose: (h) => void ((h as Human & { ventcrawler?: number }).ventcrawler = 0),
});
golem("bronze golem", { prefix: "Bronze", infoText: "As a <span class='danger'>Bronze Golem</span>, you are very resistant to loud noises, and make loud noises if something hard hits you, however this ability does hurt your hearing." }, {
  name: "Bronze Golem",
  fixedColor: "#cd7f32",
  stepSounds: ["sound/machines/clockcult/integration_cog_install.ogg", "sound/magic/clockwork/fellowship_armory.ogg"],
});
/** gong(): every hearer within seven tiles takes the ring; the original stops at the first dead one */
function gong(h: Human) {
  if (!cooldown(h, "gong", 15_000)) return;
  for (const M of world.mobsInView(h, 7)) {
    if (!(M instanceof Living)) continue;
    if (M.stat === Stat.Dead) return;
    if (M === h) {
      h.toChat("<span class='narsiesmall'>You cringe with pain as your body rings around you!</span>");
      h.client?.sendSound({ file: "sound/effects/gong.ogg", volume: 100 });
      h.soundbangAct(2, 0, 100, 1);
      h.jitteriness += 7;
    }
    const distance = Math.max(Math.abs(M.x - h.x), Math.abs(M.y - h.y));
    if (distance <= 1) {
      M.toChat("<span class='narsiesmall'>GONG!</span>");
      M.client?.sendSound({ file: "sound/effects/gong.ogg", volume: 100 });
      M.soundbangAct(1, 0, 30, 3);
      M.confused += 10;
      M.jitteriness += 4;
      addMoodEvent(M, "gonged", "/datum/mood_event/loud_gong");
    } else if (distance <= 3) {
      M.toChat("<span class='cult'>GONG!</span>");
      M.client?.sendSound({ file: "sound/effects/gong.ogg", volume: 75 });
      M.soundbangAct(1, 0, 15, 2);
      M.jitteriness += 3;
      addMoodEvent(M, "gonged", "/datum/mood_event/loud_gong");
    } else {
      M.toChat("<span class='warning'>GONG!</span>");
      M.client?.sendSound({ file: "sound/effects/gong.ogg", volume: 50 });
    }
  }
}
golem("cardboard golem", { prefix: "Cardboard", infoText: "As a <span class='danger'>Cardboard Golem</span>, you aren't very strong, but you are a bit quicker and can easily create more brethren by using cardboard on yourself." }, {
  name: "Cardboard Golem",
  limbsId: "c_golem",
  greyscale: false,
  traits: FLAMMABLE_TRAITS,
  attackVerb: "whips",
  attackSound: "sound/weapons/whip.ogg",
  missSound: "sound/weapons/etherealmiss.ogg",
  armor: 25,
  burnMod: 1.25,
  speedMod: 1.5,
  punchDamageLow: 4,
  punchDamageHigh: 8,
  punchStunThreshold: 7,
});
golem("leather golem", { prefix: "Leather", infoText: "As a <span class='danger'>Leather Golem</span>, you are flammable, but you can grab things with incredible ease, allowing all your grabs to start at a strong level." }, {
  name: "Leather Golem",
  fixedColor: "#624a2e",
  traits: [...FLAMMABLE_TRAITS, Trait.StrongGrabber],
  attackSound: "sound/weapons/whip.ogg",
  grabSound: "sound/weapons/whipgrab.ogg",
});
golem("durathread golem", { prefix: "Durathread", infoText: "As a <span class='danger'>Durathread Golem</span>, your strikes will cause those your targets to start choking, but your woven body won't withstand fire as well." }, {
  name: "Durathread Golem",
  limbsId: "d_golem",
  greyscale: false,
  traits: FLAMMABLE_TRAITS,
});
golem("bone golem", { prefix: "Bone", infoText: "As a <span class='danger'>Bone Golem</span>, You have a powerful spell that lets you chill your enemies with fear, and milk heals you! Just make sure to watch our for bone-hurting juice." }, {
  name: "Bone Golem",
  limbsId: "b_golem",
  greyscale: false,
  sexes: false,
  onGain: (h) => golemAction(h, "golem_bonechill", "Bone Chill", "icons/mob/actions/actions_spells", "bonechill", () => {
    if (h.stat !== Stat.Conscious) return;
    if (!cooldown(h, "bonechill", 60_000)) return h.toChat("<span class='notice'>You aren't ready yet to rattle your bones again</span>");
    h.visibleMessage(`<span class='warning'>${e(h.name)} rattles their bones harrowingly.</span>`, "<span class='notice'>You rattle your bones</span>");
    h.playSound(prob(3) ? "sound/magic/RATTLEMEBONES2.ogg" : "sound/magic/RATTLEMEBONES.ogg", 100);
    for (const m of world.mobsInView(h, 7)) {
      if (!(m instanceof Living) || m === h || isGolem(m) || m.hasTrait(Trait.ResistCold)) continue;
      m.toChat("<span class='cultlarge'>A spine-chilling sound chills you to the bone!</span>");
      m.bodytemperature -= 20;
      addMoodEvent(m, "spooked", "spooked");
    }
  }),
  onLose: (h) => h.removeAction("golem_bonechill"),
  life: (h) => {
    const r = (h as Human & { reagents?: { amount(p: string): number; remove(p: string, n: number): number } }).reagents;
    if (!r) return;
    if (r.amount("/datum/reagent/consumable/milk") > 0) h.adjustBruteLoss(-1.5);
    if (r.amount("/datum/reagent/toxin/bonehurtingjuice") > 0) h.adjustBruteLoss(0.5);
  },
});
golem("capitalist golem", { prefix: "Capitalist", randomEligible: false, infoText: "As a <span class='danger'>Capitalist Golem</span>, your fist spreads the powerful industrializing light of capitalism." }, {
  name: "Capitalist Golem",
  limbsId: "ca_golem",
  greyscale: false,
  attackVerb: "monopoliz",
  onGain: (h) => {
    h.equipToSlot(world.spawn<Item>("/obj/item/clothing/head/that", h.getTurf()), "head", true);
    h.equipToSlot(world.spawn<Item>("/obj/item/clothing/glasses/monocle", h.getTurf()), "glasses", true);
    h.revive(true);
    h.client?.sendSound({ file: "sound/misc/capitialism.ogg", volume: 100 });
    // Kept even if the species changes again, as in the original
    addSpell(h, createSpell("/obj/effect/proc_holder/spell/aoe_turf/knock"));
  },
});
golem("soviet golem", { prefix: "Soviet", randomEligible: false, infoText: "As a <span class='danger'>Soviet Golem</span>, your fist spreads the bright soviet light of communism." }, {
  name: "Soviet Golem",
  limbsId: "s_golem",
  greyscale: false,
  attackVerb: "nationaliz",
  onGain: (h) => {
    h.equipToSlot(world.spawn<Item>("/obj/item/clothing/head/ushanka", h.getTurf()), "head", true);
    h.revive(true);
    h.client?.sendSound({ file: "sound/misc/Russian_Anthem_chorus.ogg", volume: 100 });
    addSpell(h, createSpell("/obj/effect/proc_holder/spell/aoe_turf/knock"));
  },
});

// ---- reactions to being hit: bluespace teleports, bananium drops peels, bronze gongs ----
function struck(h: Human, by: Mob | null) {
  if (by === h) return;
  switch (h.speciesId) {
    case "bluespace golem":
      return reactiveTeleport(h);
    case "bananium golem":
      if (cooldown(h, "banana", 10_000) && h.getTurf()) world.spawn("/obj/item/grown/bananapeel/specialpeel", h.getTurf()!);
      return;
    case "bronze golem":
      return gong(h);
  }
}
// spec_hitby(): the bluespace and bananium golems only react to items someone else threw; bronze gongs for anything
world.events.on("speciesHitby", (H: Human, AM: Movable) => {
  if (!isGolem(H)) return;
  if (H.speciesId === "bronze golem") return gong(H);
  if (!(AM instanceof Item) || AM.thrownBy === H) return;
  if (H.speciesId === "bluespace golem") return reactiveTeleport(H);
  if (H.speciesId === "bananium golem") {
    world.spawn("/obj/item/grown/bananapeel/specialpeel", H.getTurf());
    // last_banana = world.time, whether or not the cooldown had run out
    cooldowns.get(H)?.set("banana", Date.now() + 10_000) ?? cooldowns.set(H, new Map([["banana", Date.now() + 10_000]]));
  }
});
world.events.on("meleeHit", (target: Atom, _item: Item, user: Mob) => {
  if (isGolem(target)) struck(target, user);
});
world.events.on("projectileHitMob", (_p: Atom, target: Atom) => {
  if (isGolem(target)) struck(target, null);
});
world.events.on("mobProjectileHit", (target: Living, p: Projectile, out: { deflect: boolean; blocked: boolean }) => {
  if (!isGolem(target) || (p.firer === target && p.original === target)) return;
  const flag = (p as Projectile & { flag?: string }).flag;
  // Sand: bullets sink harmlessly in
  if (target.speciesId === "sand golem" && (flag === "bullet" || flag === "bomb")) {
    target.playSound("sound/effects/shovel_dig.ogg", 70, true);
    target.visibleMessage(`<span class='danger'>The ${e(p.name)} sinks harmlessly in ${e(target.name)}'s sandy body!</span>`);
    out.blocked = true;
  }
  // Glass: lasers bounce off
  if (target.speciesId === "glass golem" && (flag === "laser" || flag === "energy")) {
    target.visibleMessage(`<span class='danger'>The ${e(p.name)} gets reflected by ${e(target.name)}'s glass skin!</span>`);
    out.deflect = true;
  }
});
// Punches from the meme golems, and durathread's choking strands
world.events.on("humanPunched", (attacker: Human, target: Human) => {
  if (attacker.speciesId === "durathread golem") world.events.emit("applyStatus", target, "strandling");
  if (GOLEMS.has(target.speciesId)) {
    struck(target, attacker);
    return;
  }
  if (attacker.speciesId === "capitalist golem") {
    if (target.nutrition >= 450) target.setSpecies("capitalist golem");
    else target.nutrition += 40;
  } else if (attacker.speciesId === "soviet golem") {
    if (target.nutrition <= 50) target.setSpecies("soviet golem");
    else target.nutrition = Math.max(0, target.nutrition - 40);
  }
});
// The meme golems only ever say one thing
world.events.on("modifySpeech", (m: Mob, out: { text: string }) => {
  if (!(m instanceof Human)) return;
  if (m.speciesId === "capitalist golem") {
    m.playSound("sound/misc/mymoney.ogg", 25);
    out.text = "Hello, I like money!";
  } else if (m.speciesId === "soviet golem") {
    m.playSound("sound/misc/Cyka Blyat.ogg", 25);
    out.text = "Cyka Blyat";
  }
});
// Species with something to say about dying
world.events.on("mobDeath", (m: Mob) => {
  if (m instanceof Human && !m.destroyed) m.species.onDeath?.(m);
});
// Cardboard golems make brothers out of cardboard
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (target !== user || !(user instanceof Human) || user.speciesId !== "cardboard golem" || !(item instanceof Stack) || !item.isType("/obj/item/stack/sheet/cardboard")) return;
  out.handled = true;
  if (item.amount < 10) return user.toChat("<span class='warning'>You do not have enough cardboard!</span>");
  if (!cooldown(user, "brother", 0)) return;
  user.toChat("<span class='notice'>You attempt to create a new cardboard brother.</span>");
  void user.doAfter(30, user).then((ok) => {
    if (!ok || !cooldown(user, "brother", 30_000)) return;
    if (!item.use(10)) return user.toChat("<span class='warning'>You do not have enough cardboard!</span>");
    user.toChat("<span class='notice'>You create a new cardboard golem shell.</span>");
    const shell = world.spawn<GolemShellSpawn>("/obj/effect/mob_spawn/human/golem/servant", user.getTurf()!);
    shell.setup("cardboard golem", owners.get(user) ?? null);
  });
});
/** Servant golems obey whoever made the shell */
const owners = new WeakMap<Human, Living>();

// ---- shells and spawners ----
/** Mineral to golem, for finishing a shell with ten sheets */
export const SHELL_MATERIALS: [string, string][] = [
  ["/obj/item/stack/sheet/metal", "iron golem"],
  ["/obj/item/stack/sheet/glass", "glass golem"],
  ["/obj/item/stack/sheet/plasteel", "plasteel golem"],
  ["/obj/item/stack/sheet/mineral/sandstone", "sand golem"],
  ["/obj/item/stack/sheet/mineral/plasma", "plasma golem"],
  ["/obj/item/stack/sheet/mineral/diamond", "diamond golem"],
  ["/obj/item/stack/sheet/mineral/gold", "gold golem"],
  ["/obj/item/stack/sheet/mineral/silver", "silver golem"],
  ["/obj/item/stack/sheet/mineral/uranium", "uranium golem"],
  ["/obj/item/stack/sheet/mineral/bananium", "bananium golem"],
  ["/obj/item/stack/sheet/mineral/titanium", "titanium golem"],
  ["/obj/item/stack/sheet/mineral/plastitanium", "plastitanium golem"],
  ["/obj/item/stack/sheet/mineral/abductor", "alloy golem"],
  ["/obj/item/stack/sheet/mineral/wood", "wood golem"],
  ["/obj/item/stack/sheet/bluespace_crystal", "bluespace golem"],
  ["/obj/item/stack/sheet/runed_metal", "runic golem"],
  ["/obj/item/stack/medical/gauze", "cloth golem"],
  ["/obj/item/stack/sheet/cloth", "cloth golem"],
  ["/obj/item/stack/sheet/mineral/adamantine", "adamantine golem"],
  ["/obj/item/stack/sheet/plastic", "plastic golem"],
  ["/obj/item/stack/tile/brass", "clockwork golem"],
  ["/obj/item/stack/tile/bronze", "bronze golem"],
  ["/obj/item/stack/sheet/cardboard", "cardboard golem"],
  ["/obj/item/stack/sheet/leather", "leather golem"],
  ["/obj/item/stack/sheet/bone", "bone golem"],
  ["/obj/item/stack/sheet/durathread", "durathread golem"],
  ["/obj/item/stack/sheet/cotton/durathread", "durathread golem"],
  ["/obj/item/stack/sheet/capitalisium", "capitalist golem"],
  ["/obj/item/stack/sheet/stalinium", "soviet golem"],
];
export class GolemShell extends Item {
  override type = "/obj/item/golem_shell";
  shellType = "/obj/effect/mob_spawn/human/golem";
  override attackBy(item: Item, user: Mob) {
    if (!(item instanceof Stack)) return super.attackBy(item, user);
    const match = SHELL_MATERIALS.find(([p]) => item.isType(p));
    if (!match) return user.toChat("<span class='warning'>You can't build a golem out of this kind of material!</span>"), true;
    if (!item.use(10)) return user.toChat("<span class='warning'>You need at least ten sheets to finish a golem!</span>"), true;
    user.toChat(`You finish up the golem shell with ten sheets of ${e(item.name)}.`);
    const t = this.getTurf()!;
    const spawn = world.spawn<GolemShellSpawn>(this.shellType, t);
    spawn.setup(match[1], user instanceof Living ? user : null);
    this.qdel();
    return true;
  }
}
export class ServantGolemShell extends GolemShell {
  override type = "/obj/item/golem_shell/servant";
  override shellType = "/obj/effect/mob_spawn/human/golem/servant";
}
/** The finished shell, waiting for a ghost (or a golem who wants a new body) */
export class GolemShellSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/golem";
  golemSpecies = "iron golem";
  hasOwner = false;
  canTransfer = true;
  owner: Living | null = null;
  override initialize() {
    super.initialize();
    this.hasOwner = this.isType("/obj/effect/mob_spawn/human/golem/servant");
    const v = resolvedVars(this.type) as { mobSpecies?: unknown };
    const path = typeof v.mobSpecies === "string" ? v.mobSpecies : (v.mobSpecies as { $type?: string } | null)?.$type;
    const id = path ? (resolvedVars(path) as { id?: string }).id : null;
    if (id && GOLEMS.has(id)) this.golemSpecies = id;
  }
  setup(species: string, creator: Living | null) {
    this.golemSpecies = species;
    const g = GOLEMS.get(species);
    if (g) this.name = `${this.name} (${g.prefix})`;
    if (this.hasOwner && creator) {
      this.owner = creator;
      this.flavourText = `<span class='big bold'>You are a Golem.</span><b> You move slowly, but are highly resistant to heat and cold as well as blunt trauma. You are unable to wear clothes, but can still use most tools. Serve ${e(creator.name)}, and assist them in completing their goals at any cost.</b>`;
    }
    // The spawners list goes by name, so the shell re-registers under its new one
    unregisterSpawner(this);
    registerSpawner(this);
    const area = this.getTurf()?.area;
    if (area) notifyGhosts(`A ${e(g?.prefix ?? "")} golem shell has been completed in the ${e(area.name)}.`, { source: this, action: "attack", ignoreKey: "golem" });
  }
  override equip(m: Living) {
    super.equip(m);
    if (!(m instanceof Human)) return;
    m.setSpecies(this.golemSpecies);
    const name = this.hasOwner ? `${GOLEMS.get(this.golemSpecies)?.prefix ?? "Iron"} Golem (${rand(1, 999)})` : golemName(this.golemSpecies);
    m.realName = m.name = name;
    if (this.owner) owners.set(m, this.owner);
  }
  override create(player: import("../../net/player").Player | null) {
    super.create(player);
    const m = player?.mob;
    if (!(m instanceof Human)) return;
    const g = GOLEMS.get(this.golemSpecies);
    if (g?.infoText) m.toChat(g.infoText);
    if (!this.owner) m.toChat("Build golem shells in the autolathe, and feed refined mineral sheets to the shells to bring them to life! You are generally a peaceful group unless provoked.");
    else {
      m.toChat(`<b>Serve ${e(this.owner.realName)}, your creator.</b>`);
      log(LogCategory.Game, `${m.ckey} possessed a golem shell enslaved to ${this.owner.ckey}`);
    }
    m.job = this.hasOwner ? "Servant Golem" : "Free Golem";
  }
  /** A golem can move into a new shell; the old body dies */
  override attackHand(user: Mob) {
    if (!isGolem(user) || !this.canTransfer || !this.uses) return super.attackHand(user);
    const p = [...world.players].find((x) => x.mob === user);
    if (!p) return true;
    p.openWindow({ id: `alert:golemswap${this.id}`, kind: "alert", title: "", width: 360, height: 150, data: { message: `Transfer your soul to ${this.name}? (Warning, your old body will die!)`, buttons: ["Yes", "No"], ui: "golemswap", action: "swap", arg: "answer", extra: { shell: this.id } } });
    return true;
  }
  transferInto(user: Mob) {
    const p = [...world.players].find((x) => x.mob === user);
    if (!p || this.destroyed || this.uses <= 0) return true;
    log(LogCategory.Game, `${user.ckey} golem-swapped into ${this.name}`);
    user.visibleMessage(`<span class='notice'>A faint light leaves ${e(user.name)}, moving to ${e(this.name)} and animating it!</span>`, `<span class='notice'>You leave your old body behind, and transfer into ${e(this.name)}!</span>`);
    this.showFlavour = false;
    const name = user.realName;
    this.create(p);
    if (p.mob instanceof Human) p.mob.realName = p.mob.name = name;
    (user as Living).death();
    return true;
  }
}


registerType("/obj/item/golem_shell", GolemShell);
registerType("/obj/item/golem_shell/servant", ServantGolemShell);
registerType("/obj/effect/mob_spawn/human/golem", GolemShellSpawn);
registerType("/obj/structure/cloth_pile", ClothPile);

registerUI("golemswap", (p, action, params) => {
  const s = world.get(Number(params.shell));
  if (action === "swap" && params.answer === "Yes" && s instanceof GolemShellSpawn && p.mob && isGolem(p.mob)) s.transferInto(p.mob);
});
